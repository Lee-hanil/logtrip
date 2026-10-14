import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import request from "supertest";
import { concat, encodeAbiParameters, keccak256, toBytes, type Hex } from "viem";

import { createApp } from "../src/app.js";
import { createAnchorForDay, latestDueDay, processAnchorQueue } from "../src/services/anchor.js";
import type { AnchorChain } from "../src/services/anchorChain.js";
import type { ReceiptState, SendResult } from "../src/services/couponChain.js";
import { LEAF_TYPES, ZERO_BYTES32, buildTree, dayIdOf, loadDayLeaves, photoCidHash, type LeafValue } from "../src/services/stampLeaf.js";
import { makeUser } from "./helpers/coupons.js";
import { addPlace, resetPlaces, resetUsers, testDb } from "./helpers/testDb.js";

after(() => testDb.$disconnect());

// 2026-10-15 00:30 KST (전날 10-14는 고정할 때가 됨)
const AFTER_MIDNIGHT = Date.parse("2026-10-14T15:30:00Z");
const OPTS = { delayMs: 10 * 60 * 1000, maxAttempts: 3, receiptTimeoutMs: 1, staleSubmittedMs: 60_000 };

/** 컨트랙트 MerkleProof.processProof와 같은 계산 (정렬한 두 값을 붙여 keccak256) */
function processProof(leaf: Hex, proof: Hex[]): Hex {
  return proof.reduce<Hex>((acc, p) => (BigInt(acc) < BigInt(p) ? keccak256(concat([acc, p])) : keccak256(concat([p, acc]))), leaf);
}

/** 가짜 StampAnchor: 하루 한 번, verify는 컨트랙트 규칙 그대로 (네트워크 없음) */
function fakeAnchorChain() {
  const state = {
    roots: new Map<number, { root: Hex; leafCount: number }>(),
    sent: [] as number[],
    sendResult: null as SendResult | null,
    receipt: "success" as ReceiptState,
    // 보내기만 하고 루트는 기록하지 않음 (영수증 없이 사라진 전송)
    dropOnSend: false,
    dropped: new Set<string>(),
  };
  let tx = 0;
  const chain: AnchorChain = {
    anchorerAddress: "0x00000000000000000000000000000000000000aa",
    async anchor(dayId, root, leafCount) {
      if (state.sendResult) return state.sendResult;
      if (state.roots.has(dayId)) return { ok: false, kind: "revert", error: "AlreadyAnchored" };
      state.sent.push(dayId);
      tx += 1;
      const txHash = `0x${tx.toString(16).padStart(64, "0")}` as Hex;
      if (state.dropOnSend) state.dropped.add(txHash);
      else state.roots.set(dayId, { root, leafCount });
      return { ok: true, txHash };
    },
    async receipt(txHash) {
      // 사라진 전송은 영수증이 끝내 없음
      return state.dropped.has(txHash) ? "pending" : state.receipt;
    },
    async anchoredRoot(dayId) {
      return state.roots.get(dayId) ?? null;
    },
    async verify(dayId, leaf, proof) {
      const anchored = state.roots.get(dayId);
      return !!anchored && processProof(leaf, proof).toLowerCase() === anchored.root.toLowerCase();
    },
  };
  return { chain, state };
}

async function stamp(userId: number, placeId: number, day: string, fields: { photoCid?: string | null; at?: string } = {}) {
  return testDb.stamp.create({
    data: {
      userId,
      placeId,
      kstDate: new Date(`${day}T00:00:00Z`),
      createdAt: new Date(fields.at ?? `${day}T03:00:00Z`),
      distanceMeter: 5,
      memo: "",
      photoCid: fields.photoCid ?? null,
    },
  });
}

const anchorRow = (day: string) => testDb.anchor.findUnique({ where: { date: new Date(`${day}T00:00:00Z`) } });

describe("도장 잎과 트리 (stampLeaf)", () => {
  beforeEach(async () => {
    await resetUsers();
    await resetPlaces();
    await testDb.$executeRawUnsafe("TRUNCATE anchors RESTART IDENTITY");
  });

  it("잎 = StandardMerkleTree 이중 해시이고 컨트랙트 abi.encode와 같음, 사진은 keccak256(utf8(CID)), 없으면 0", () => {
    const value: LeafValue = ["7", "42", "0x00000000000000000000000000000000000000a1", "1760400000", photoCidHash("bafkreiabc")];
    const tree = buildTree([value]);
    const encoded = encodeAbiParameters(
      LEAF_TYPES.map((type) => ({ type })),
      [7n, 42n, "0x00000000000000000000000000000000000000a1", 1760400000n, keccak256(toBytes("bafkreiabc"))]
    );
    assert.equal(tree.leafHash(value), keccak256(keccak256(encoded)));
    assert.equal(photoCidHash(null), ZERO_BYTES32);
    assert.equal(dayIdOf("2026-10-14"), 20261014);
  });

  it("같은 날 같은 데이터 → 같은 루트, 도장 순서가 달라도 같은 루트, 하나라도 다르면 다른 루트", async () => {
    const user = await makeUser();
    const p1 = await addPlace({ name: "a", lat: 37.5, lng: 127 });
    const p2 = await addPlace({ name: "b", lat: 37.5, lng: 127 });
    await stamp(user.id, p1.id, "2026-10-14", { photoCid: "bafkreiaaa" });
    await stamp(user.id, p2.id, "2026-10-14");
    const leaves = await loadDayLeaves(testDb, "2026-10-14");
    assert.equal(leaves.length, 2);
    const root = buildTree(leaves).root;
    assert.equal(buildTree(await loadDayLeaves(testDb, "2026-10-14")).root, root);
    assert.equal(buildTree([...leaves].reverse()).root, root);
    const changed: LeafValue = [...leaves[1]];
    changed[3] = String(Number(changed[3]) + 1);
    assert.notEqual(buildTree([leaves[0], changed]).root, root);
  });

  it("인증 상태·발자국·메모·공유가 바뀌어도 잎이 그대로, 닉네임·좌표는 잎에 없음", async () => {
    const user = await makeUser("traveler", "비밀닉네임");
    const place = await addPlace({ name: "c", lat: 37.123456, lng: 127.654321 });
    const s = await stamp(user.id, place.id, "2026-10-14", { photoCid: "bafkreiccc" });
    const before = await loadDayLeaves(testDb, "2026-10-14");
    await testDb.stamp.update({
      where: { id: s.id },
      data: { verifyStatus: "verified", footprintStatus: "granted", memo: "바뀐 메모", shared: true },
    });
    const afterChange = await loadDayLeaves(testDb, "2026-10-14");
    assert.deepEqual(afterChange, before);
    const text = JSON.stringify(before);
    for (const secret of ["비밀닉네임", "37.123456", "127.654321", "바뀐 메모"]) assert.ok(!text.includes(secret), secret);
    assert.deepEqual(before[0].slice(0, 3), [String(s.id), String(place.id), user.wallet.toLowerCase()]);
  });

  it("JS 증명을 컨트랙트 규칙(정렬 쌍 keccak256)으로 처리하면 루트가 나옴 (모든 잎)", async () => {
    const leaves: LeafValue[] = Array.from({ length: 9 }, (_, i) => [String(i + 1), "3", "0x00000000000000000000000000000000000000b2", String(1760400000 + i), photoCidHash(i % 2 ? `cid${i}` : null)]);
    const tree = buildTree(leaves);
    for (const [i, value] of tree.entries()) {
      assert.equal(processProof(tree.leafHash(value) as Hex, tree.getProof(i) as Hex[]), tree.root);
      assert.ok(StandardMerkleTree.verify(tree.root, [...LEAF_TYPES], value, tree.getProof(i)));
    }
  });
});

describe("매일 고정 (processAnchorQueue, 가짜 체인)", () => {
  let userId: number;
  let placeId: number;

  beforeEach(async () => {
    await resetUsers();
    await resetPlaces();
    await testDb.$executeRawUnsafe("TRUNCATE anchors RESTART IDENTITY");
    userId = (await makeUser()).id;
    placeId = (await addPlace({ name: "p", lat: 37.5, lng: 127 })).id;
  });

  it("KST 00:10 전에는 전날을 고정하지 않고, 지나면 고정 (도장 없는 날은 건너뜀)", async () => {
    await stamp(userId, placeId, "2026-10-14");
    await stamp(userId, placeId, "2026-10-12");
    const { chain, state } = fakeAnchorChain();
    const before = Date.parse("2026-10-14T15:05:00Z"); // 10-15 00:05 KST
    assert.equal(latestDueDay(before, OPTS.delayMs), "2026-10-13");
    await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: before });
    assert.deepEqual(state.sent, [20261012], "10-13은 도장이 없어 건너뛰고, 10-14는 아직");
    assert.equal(await anchorRow("2026-10-13"), null);

    const s = await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: AFTER_MIDNIGHT });
    assert.deepEqual(state.sent, [20261012, 20261014]);
    assert.deepEqual([s.created, s.confirmed], [1, 1]);
    const row = await anchorRow("2026-10-14");
    assert.deepEqual([row!.status, row!.leafCount, row!.dayId, row!.attempts], ["confirmed", 1, 20261014, 1]);
    assert.equal(state.roots.get(20261014)!.root, row!.merkleRoot);
  });

  it("멱등: 다시 돌려도 이미 고정한 날은 보내지 않음, 같은 날 행은 하나", async () => {
    await stamp(userId, placeId, "2026-10-14");
    const { chain, state } = fakeAnchorChain();
    await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: AFTER_MIDNIGHT });
    const again = await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: AFTER_MIDNIGHT + 60_000 });
    assert.deepEqual(state.sent, [20261014]);
    assert.deepEqual(again, { created: 0, confirmed: 0, failed: 0, retried: 0 });
    assert.deepEqual(await createAnchorForDay(testDb, "2026-10-14"), { created: false, leafCount: 1 });
    assert.equal(await testDb.anchor.count(), 1);
  });

  it("놓친 날은 날짜 순서대로 따라잡음 (서버가 며칠 꺼져 있었던 경우)", async () => {
    for (const day of ["2026-10-11", "2026-10-09", "2026-10-14", "2026-10-10"]) await stamp(userId, placeId, day);
    const { chain, state } = fakeAnchorChain();
    const s = await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: AFTER_MIDNIGHT });
    assert.deepEqual(state.sent, [20261009, 20261010, 20261011, 20261014]);
    assert.equal(s.confirmed, 4);
  });

  it("AlreadyAnchored: 온체인 루트가 DB와 같으면 confirmed, 다르면 failed(root_mismatch)", async () => {
    await stamp(userId, placeId, "2026-10-13");
    await stamp(userId, placeId, "2026-10-14");
    await createAnchorForDay(testDb, "2026-10-13");
    await createAnchorForDay(testDb, "2026-10-14");
    const same = (await anchorRow("2026-10-13"))!.merkleRoot as Hex;
    const { chain, state } = fakeAnchorChain();
    state.roots.set(20261013, { root: same, leafCount: 1 }); // 예전 전송이 이미 들어감
    state.roots.set(20261014, { root: keccak256(toBytes("다른 루트")), leafCount: 1 });

    const s = await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: AFTER_MIDNIGHT });
    assert.deepEqual([s.confirmed, s.failed], [1, 1]);
    assert.equal((await anchorRow("2026-10-13"))!.status, "confirmed");
    const bad = (await anchorRow("2026-10-14"))!;
    assert.equal(bad.status, "failed");
    assert.match(bad.lastError!, /^root_mismatch/);
    assert.deepEqual(state.sent, [], "새로 보내지 않음");
  });

  it("다른 revert는 바로 failed, 네트워크 오류는 3번째에 failed", async () => {
    await stamp(userId, placeId, "2026-10-14");
    const { chain, state } = fakeAnchorChain();
    state.sendResult = { ok: false, kind: "network", message: "timeout" };
    for (let i = 0; i < 2; i++) {
      const s = await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: AFTER_MIDNIGHT });
      assert.equal(s.retried, 1);
      assert.equal((await anchorRow("2026-10-14"))!.status, "pending");
    }
    const third = await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: AFTER_MIDNIGHT });
    assert.equal(third.failed, 1);
    const row = (await anchorRow("2026-10-14"))!;
    assert.deepEqual([row.status, row.attempts], ["failed", 3]);

    await stamp(userId, placeId, "2026-10-13");
    state.sendResult = { ok: false, kind: "revert", error: "AccessControlUnauthorizedAccount" };
    await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: AFTER_MIDNIGHT });
    const denied = (await anchorRow("2026-10-13"))!;
    assert.deepEqual([denied.status, denied.lastError], ["failed", "AccessControlUnauthorizedAccount"]);
  });

  it("재조정: 영수증 없는 submitted는 기다렸다가, 온체인에 있으면 confirmed, 없으면 다시 보냄", async () => {
    await stamp(userId, placeId, "2026-10-13");
    await stamp(userId, placeId, "2026-10-14");
    const { chain, state } = fakeAnchorChain();
    state.receipt = "pending";
    state.dropOnSend = true; // 10-13 전송은 사라짐
    await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: Date.parse("2026-10-13T15:30:00Z") });
    assert.equal((await anchorRow("2026-10-13"))!.status, "submitted");

    state.dropOnSend = false;
    // 아직 오래되지 않음: 그대로 기다림
    await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: Date.parse("2026-10-13T15:30:30Z") });
    assert.equal((await anchorRow("2026-10-13"))!.status, "submitted");
    assert.deepEqual(state.sent, [20261013]);

    // 서버 재시작 뒤(오래됨): 영수증도 온체인 기록도 없으니 다시 보내고, 10-14도 보냄
    state.receipt = "success";
    await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: AFTER_MIDNIGHT });
    assert.deepEqual(state.sent, [20261013, 20261013, 20261014]);
    assert.equal((await anchorRow("2026-10-13"))!.status, "confirmed");

    // 온체인에는 들어갔는데 영수증을 못 받은 경우: 다시 보내지 않고 confirmed
    await stamp(userId, placeId, "2026-10-15");
    state.receipt = "pending";
    await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: Date.parse("2026-10-15T15:30:00Z") });
    await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: Date.parse("2026-10-15T16:30:00Z") });
    assert.equal((await anchorRow("2026-10-15"))!.status, "confirmed");
    assert.equal(state.sent.filter((d) => d === 20261015).length, 1);
  });
});

describe("증명 API", () => {
  beforeEach(async () => {
    await resetUsers();
    await resetPlaces();
    await testDb.$executeRawUnsafe("TRUNCATE anchors RESTART IDENTITY");
  });

  function app(chain?: AnchorChain) {
    return createApp(
      { anchor: { delayMs: 600_000, maxAttempts: 3, verifyRateLimitWindowMs: 60_000, verifyRateLimitMax: 100 } },
      { db: testDb, now: () => AFTER_MIDNIGHT, anchorChain: chain }
    );
  }

  it("고정 전 not_yet → 고정 후 잎·증명·Basescan, 검증하기는 온체인 verify 통과", async () => {
    const user = await makeUser();
    const place = await addPlace({ name: "p", lat: 37.5, lng: 127 });
    const mine = await stamp(user.id, place.id, "2026-10-14", { photoCid: "bafkreimine" });
    await stamp(user.id, place.id, "2026-10-13");
    const { chain } = fakeAnchorChain();
    const a = app(chain);

    const before = await request(a).get(`/me/stamps/${mine.id}/proof`).set("Cookie", user.cookie);
    assert.equal(before.status, 200);
    assert.deepEqual([before.body.status, before.body.dayId, before.body.leaf], ["not_yet", 20261014, null]);
    const early = await request(a).post(`/me/stamps/${mine.id}/verify`).set("Cookie", user.cookie).send({});
    assert.deepEqual([early.status, early.body.code], [409, "NOT_ANCHORED"]);

    await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: AFTER_MIDNIGHT });
    const proof = await request(a).get(`/me/stamps/${mine.id}/proof`).set("Cookie", user.cookie);
    assert.equal(proof.body.status, "confirmed");
    assert.equal(proof.body.leaf.fields.stampId, String(mine.id));
    assert.equal(proof.body.leaf.fields.photoCidHash, keccak256(toBytes("bafkreimine")));
    assert.deepEqual(proof.body.leaf.types, [...LEAF_TYPES]);
    assert.ok(proof.body.txUrl.startsWith("https://sepolia.basescan.org/tx/0x"));
    assert.equal(processProof(proof.body.leaf.hash, proof.body.proof), proof.body.root);

    const verified = await request(a).post(`/me/stamps/${mine.id}/verify`).set("Cookie", user.cookie).send({});
    assert.equal(verified.status, 200);
    assert.deepEqual([verified.body.verified, verified.body.onchainRoot], [true, proof.body.root]);
  });

  it("남의 도장은 404, 로그인 없으면 401, JSON이 아니면 415, 체인이 없으면 503", async () => {
    const owner = await makeUser();
    const other = await makeUser();
    const place = await addPlace({ name: "p", lat: 37.5, lng: 127 });
    const s = await stamp(owner.id, place.id, "2026-10-14");
    const { chain } = fakeAnchorChain();
    await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: AFTER_MIDNIGHT });

    assert.equal((await request(app(chain)).get(`/me/stamps/${s.id}/proof`).set("Cookie", other.cookie)).status, 404);
    assert.equal((await request(app(chain)).post(`/me/stamps/${s.id}/verify`).set("Cookie", other.cookie).send({})).status, 404);
    assert.equal((await request(app(chain)).get(`/me/stamps/${s.id}/proof`)).status, 401);
    assert.equal((await request(app(chain)).post(`/me/stamps/${s.id}/verify`).set("Cookie", owner.cookie).type("form").send("a=1")).status, 415);
    const noChain = await request(app()).post(`/me/stamps/${s.id}/verify`).set("Cookie", owner.cookie).send({});
    assert.deepEqual([noChain.status, noChain.body.code], [503, "ANCHOR_UNAVAILABLE"]);
  });

  it("미리 고정한 날 뒤에 찍은 도장은 not_included", async () => {
    const user = await makeUser();
    const place = await addPlace({ name: "p", lat: 37.5, lng: 127 });
    const place2 = await addPlace({ name: "p2", lat: 37.5, lng: 127 });
    await stamp(user.id, place.id, "2026-10-14");
    await createAnchorForDay(testDb, "2026-10-14");
    const late = await stamp(user.id, place2.id, "2026-10-14", { at: "2026-10-14T10:00:00Z" });
    const res = await request(app()).get(`/me/stamps/${late.id}/proof`).set("Cookie", user.cookie);
    assert.deepEqual([res.body.status, res.body.proof], ["not_included", null]);
  });

  it("운영자 목록: admin만, 최근 날짜부터, 상태·도장 수·트랜잭션 링크", async () => {
    const admin = await makeUser("admin");
    const traveler = await makeUser();
    const place = await addPlace({ name: "p", lat: 37.5, lng: 127 });
    const place2 = await addPlace({ name: "p2", lat: 37.5, lng: 127 });
    for (const day of ["2026-10-12", "2026-10-14", "2026-10-13"]) await stamp(traveler.id, place.id, day);
    await stamp(traveler.id, place2.id, "2026-10-14", { at: "2026-10-14T05:00:00Z" });
    const { chain } = fakeAnchorChain();
    await processAnchorQueue(testDb, chain, { ...OPTS, nowMs: AFTER_MIDNIGHT });

    assert.equal((await request(app()).get("/admin/anchors").set("Cookie", traveler.cookie)).status, 403);
    const res = await request(app()).get("/admin/anchors?limit=2").set("Cookie", admin.cookie);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.items.map((i: any) => [i.date, i.leafCount, i.status]), [["2026-10-14", 2, "confirmed"], ["2026-10-13", 1, "confirmed"]]);
    assert.ok(res.body.items[0].txUrl);
    const next = await request(app()).get(`/admin/anchors?limit=2&cursor=${res.body.nextCursor}`).set("Cookie", admin.cookie);
    assert.deepEqual(next.body.items.map((i: any) => i.date), ["2026-10-12"]);
  });
});
