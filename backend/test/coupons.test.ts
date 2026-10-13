import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import request from "supertest";
import type { Hex } from "viem";

import { createApp } from "../src/app.js";
import { createSession } from "../src/services/auth.js";
import { footprintBalance, footprintHeld } from "../src/services/checkin.js";
import {
  merchantIdOf,
  type CouponChain,
  type CreateCampaignArgs,
  type ReceiptState,
  type SendResult,
} from "../src/services/couponChain.js";
import { confirmClaim, processCouponQueue, refundClaim } from "../src/services/coupons.js";
import { DevGrantError, findUserByEmailOrId, grantDevFootprints } from "../src/services/devGrant.js";
import type { Role } from "../src/generated/prisma/client.js";
import { addPlace, resetPlaces, resetUsers, testDb } from "./helpers/testDb.js";

after(() => testDb.$disconnect());

const NOW = Date.parse("2026-10-14T03:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

// ── 가짜 체인 (실제 네트워크 호출 없음) ──
function fakeChain() {
  const state = {
    used: new Set<string>(),
    created: new Set<string>(),
    receipts: new Map<string, ReceiptState>(),
    // 다음 호출 결과를 강제로 정함 (없으면 정상 동작)
    nextIssue: [] as SendResult[],
    nextCreate: [] as SendResult[],
    receiptMode: "success" as ReceiptState,
    issueCalls: [] as { to: string; tokenId: bigint; opId: Hex }[],
    createCalls: [] as CreateCampaignArgs[],
    seq: 0,
  };
  const hash = () => `0x${(++state.seq).toString(16).padStart(64, "0")}` as Hex;
  const chain: CouponChain = {
    minterAddress: "0x000000000000000000000000000000000000beef",
    async createCampaign(args) {
      state.createCalls.push(args);
      const forced = state.nextCreate.shift();
      if (forced) return forced;
      if (state.created.has(String(args.tokenId))) return { ok: false, kind: "revert", error: "CampaignExists" };
      state.created.add(String(args.tokenId));
      const h = hash();
      state.receipts.set(h, "success");
      return { ok: true, txHash: h };
    },
    async issue(to, tokenId, opId) {
      state.issueCalls.push({ to, tokenId, opId });
      const forced = state.nextIssue.shift();
      if (forced) return forced;
      if (state.used.has(opId)) return { ok: false, kind: "revert", error: "OperationAlreadyUsed" };
      state.used.add(opId);
      const h = hash();
      state.receipts.set(h, state.receiptMode);
      return { ok: true, txHash: h };
    },
    async receipt(txHash) {
      return state.receipts.get(txHash) ?? "pending";
    },
    async isOperationUsed(opId) {
      return state.used.has(opId);
    },
    async campaignExists(tokenId) {
      return state.created.has(String(tokenId));
    },
    async minterBalance() {
      return 10n ** 17n;
    },
  };
  return { chain, state };
}

function setup(options: { couponEnabled?: boolean; masterCount?: number } = {}) {
  const kicks = { count: 0 };
  const app = createApp(
    { regionMasterCount: options.masterCount ?? 10, claimRateLimit: { windowMs: 60_000, limit: 1000 } },
    { db: testDb, now: () => NOW, couponQueue: options.couponEnabled === false ? undefined : { kick: () => void kicks.count++ } }
  );
  return { app, kicks };
}

let seq = 0;
async function makeUser(role: Role = "traveler", nickname = "여행자") {
  seq += 1;
  const user = await testDb.user.create({
    data: {
      provider: role === "admin" ? "google" : "kakao",
      providerUserId: `c${seq}`,
      nickname,
      role,
      walletAddress: `0x${seq.toString(16).padStart(40, "0")}`,
      encryptedKey: "v1:secret",
    },
  });
  const { token } = await createSession(testDb, user.id, NOW);
  return { id: user.id, cookie: `lt_session=${token}`, wallet: user.walletAddress! };
}

async function earn(userId: number, amount: number) {
  for (let i = 0; i < amount; i++) await testDb.footprintLedger.create({ data: { userId, kind: "earn", amount: 1 } });
}

async function makeMerchant(status: "pending" | "approved" = "approved") {
  const owner = await makeUser(status === "approved" ? "merchant" : "traveler", "사장님");
  const merchant = await testDb.merchant.create({
    data: { ownerId: owner.id, name: "바다카페", category: "cafe", address: "부산 해운대구 해변로 1", phone: "051-123-4567", status },
  });
  return { owner, merchant };
}

// 온체인 생성까지 끝난(created) 캠페인
async function liveCampaign(fields: { tier?: "LIGHT" | "MEAL" | "STAY" | "SPECIAL"; cost?: number; supply?: number; condition?: object } = {}) {
  const { merchant } = await makeMerchant();
  const created = await testDb.campaign.create({
    data: {
      merchantId: merchant.id,
      title: "아메리카노 한 잔",
      benefit: "아메리카노 무료",
      tier: fields.tier ?? "MEAL",
      footprintCost: fields.cost ?? 6,
      condition: fields.condition,
      totalSupply: fields.supply ?? 10,
      remaining: fields.supply ?? 10,
      startsAt: new Date(NOW - DAY),
      endsAt: new Date(NOW + 10 * DAY),
      redeemEndsAt: new Date(NOW + 30 * DAY),
      status: "approved",
      chainStatus: "created",
    },
  });
  return testDb.campaign.update({ where: { id: created.id }, data: { tokenId: created.id } });
}

function claim(app: ReturnType<typeof setup>["app"], cookie: string, campaignId: number, key: string) {
  return request(app).post("/coupons/claim").set("Cookie", cookie).set("Idempotency-Key", key).send({ campaignId });
}

const run = (chain: CouponChain, nowMs = NOW) =>
  processCouponQueue(testDb, chain, { nowMs, retryDelayMs: 0, receiptTimeoutMs: 1, staleSubmittedMs: 60_000 });

beforeEach(async () => {
  await resetUsers();
  await resetPlaces();
});

describe("가게 승인", () => {
  it("로그인 안 하면 401, 운영자가 아니면 403", async () => {
    const { app } = setup();
    const { merchant } = await makeMerchant("pending");
    const traveler = await makeUser();
    assert.equal((await request(app).post(`/admin/merchants/${merchant.id}/approve`).send({})).status, 401);
    assert.equal((await request(app).post(`/admin/merchants/${merchant.id}/approve`).set("Cookie", traveler.cookie).send({})).status, 403);
    assert.equal((await request(app).get("/admin/campaigns").set("Cookie", traveler.cookie)).status, 403);
  });

  it("승인하면 신청자에게 merchant 역할, 다시 처리하면 409, 거절은 사유 필요", async () => {
    const { app } = setup();
    const admin = await makeUser("admin");
    const { owner, merchant } = await makeMerchant("pending");
    const ok = await request(app).post(`/admin/merchants/${merchant.id}/approve`).set("Cookie", admin.cookie).send({});
    assert.equal(ok.status, 200);
    assert.equal(ok.body.merchant.status, "approved");
    assert.equal((await testDb.user.findUniqueOrThrow({ where: { id: owner.id } })).role, "merchant");
    const me = await request(app).get("/auth/me").set("Cookie", owner.cookie);
    assert.equal(me.body.user.role, "merchant");
    assert.equal((await request(app).post(`/admin/merchants/${merchant.id}/reject`).set("Cookie", admin.cookie).send({ note: "x" })).status, 409);

    const other = await makeMerchant("pending");
    assert.equal((await request(app).post(`/admin/merchants/${other.merchant.id}/reject`).set("Cookie", admin.cookie).send({})).status, 400);
    const rejected = await request(app).post(`/admin/merchants/${other.merchant.id}/reject`).set("Cookie", admin.cookie).send({ note: "주소 확인 필요" });
    assert.equal(rejected.body.merchant.reviewNote, "주소 확인 필요");
    assert.equal((await testDb.user.findUniqueOrThrow({ where: { id: other.owner.id } })).role, "traveler");
  });
});

describe("운영자 한 계정으로 가게 흐름 전체", () => {
  it("admin이 가게 신청 → 자기 승인 → 캠페인 신청 → 승인까지, 역할은 admin 그대로", async () => {
    const { app } = setup();
    const admin = await makeUser("admin");
    const applied = await request(app)
      .post("/merchants/apply")
      .set("Cookie", admin.cookie)
      .send({ name: "운영자 카페", address: "서울 종로구 세종대로 1", category: "cafe", phone: "02-123-4567" });
    assert.equal(applied.status, 201);
    const approved = await request(app).post(`/admin/merchants/${applied.body.merchant.id}/approve`).set("Cookie", admin.cookie).send({});
    assert.equal(approved.status, 200);
    const me = await request(app).get("/auth/me").set("Cookie", admin.cookie);
    assert.equal(me.body.user.role, "admin");
    assert.equal(me.body.user.merchant.status, "approved");

    const campaign = await request(app)
      .post("/merchant/campaigns")
      .set("Cookie", admin.cookie)
      .send({
        title: "아메리카노", benefit: "1잔 무료", tier: "LIGHT", totalSupply: 5,
        startsAt: new Date(NOW).toISOString(), endsAt: new Date(NOW + DAY).toISOString(), redeemEndsAt: new Date(NOW + 2 * DAY).toISOString(),
      });
    assert.equal(campaign.status, 201);
    const ok = await request(app).post(`/admin/campaigns/${campaign.body.campaign.id}/approve`).set("Cookie", admin.cookie).send({});
    assert.equal(ok.body.campaign.chainStatus, "queued");
  });
});

describe("캠페인 신청·승인·온체인 생성", () => {
  const body = {
    title: "아메리카노 한 잔",
    benefit: "아메리카노 무료",
    tier: "MEAL",
    totalSupply: 50,
    startsAt: new Date(NOW).toISOString(),
    endsAt: new Date(NOW + 10 * DAY).toISOString(),
    redeemEndsAt: new Date(NOW + 30 * DAY).toISOString(),
  };

  it("승인된 가게만 신청, 등급 발자국은 설정값으로 고정, SPECIAL은 발자국·조건 필요", async () => {
    const { app } = setup();
    const traveler = await makeUser();
    assert.equal((await request(app).post("/merchant/campaigns").set("Cookie", traveler.cookie).send(body)).status, 403);
    const { owner } = await makeMerchant();
    const res = await request(app).post("/merchant/campaigns").set("Cookie", owner.cookie).send(body);
    assert.equal(res.status, 201);
    assert.equal(res.body.campaign.footprintCost, 6);
    assert.equal(res.body.campaign.status, "pending");
    assert.equal(res.body.campaign.chainStatus, "none");

    const special = { ...body, tier: "SPECIAL" };
    assert.equal((await request(app).post("/merchant/campaigns").set("Cookie", owner.cookie).send(special)).status, 400);
    const ok = await request(app)
      .post("/merchant/campaigns")
      .set("Cookie", owner.cookie)
      .send({ ...special, footprintCost: 9, condition: { type: "region_master", regionCode: "50" } });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.campaign.footprintCost, 9);
    assert.equal((await request(app).post("/merchant/campaigns").set("Cookie", owner.cookie).send({ ...body, redeemEndsAt: body.startsAt })).status, 400);
  });

  it("운영자 승인 → tokenId = id, 큐가 MINTER로 createCampaign → created", async () => {
    const { app, kicks } = setup();
    const admin = await makeUser("admin");
    const { owner, merchant } = await makeMerchant();
    const created = await request(app).post("/merchant/campaigns").set("Cookie", owner.cookie).send(body);
    const id = created.body.campaign.id;
    const approved = await request(app).post(`/admin/campaigns/${id}/approve`).set("Cookie", admin.cookie).send({});
    assert.equal(approved.status, 200);
    assert.equal(approved.body.campaign.tokenId, String(id));
    assert.equal(approved.body.campaign.chainStatus, "queued");
    assert.equal(kicks.count, 1);
    assert.equal((await request(app).post(`/admin/campaigns/${id}/approve`).set("Cookie", admin.cookie).send({})).status, 409);

    const { chain, state } = fakeChain();
    const summary = await run(chain);
    assert.equal(summary.campaignsCreated, 1);
    assert.deepEqual(state.createCalls[0], {
      tokenId: BigInt(id),
      merchantId: merchantIdOf(merchant.id),
      tier: 1,
      maxSupply: 50,
      startsAt: Math.floor(NOW / 1000),
      endsAt: Math.floor((NOW + 10 * DAY) / 1000),
      redeemEndsAt: Math.floor((NOW + 30 * DAY) / 1000),
    });
    const row = await testDb.campaign.findUniqueOrThrow({ where: { id } });
    assert.equal(row.chainStatus, "created");
    assert.ok(row.createTxHash);
  });

  it("재시도 때 CampaignExists면 이미 처리됨(created), 네트워크 3번 실패면 failed 후 다시 승인하면 재시도", async () => {
    const admin = await makeUser("admin");
    const { merchant } = await makeMerchant();
    const make = () =>
      testDb.campaign.create({
        data: {
          merchantId: merchant.id, title: "t", benefit: "b", tier: "LIGHT", footprintCost: 3, totalSupply: 5, remaining: 5,
          startsAt: new Date(NOW), endsAt: new Date(NOW + DAY), redeemEndsAt: new Date(NOW + DAY),
        },
      });
    const { app } = setup();
    const a = await make();
    const b = await make();
    for (const c of [a, b]) await request(app).post(`/admin/campaigns/${c.id}/approve`).set("Cookie", admin.cookie).send({});

    const { chain, state } = fakeChain();
    state.created.add(String(a.id)); // 앞선 시도가 이미 만들어 둠
    state.nextCreate.push({ ok: false, kind: "revert", error: "CampaignExists" });
    for (let i = 0; i < 3; i++) state.nextCreate.push({ ok: false, kind: "network", message: "timeout" });
    await run(chain);
    await run(chain);
    await run(chain);
    assert.equal((await testDb.campaign.findUniqueOrThrow({ where: { id: a.id } })).chainStatus, "created");
    const failed = await testDb.campaign.findUniqueOrThrow({ where: { id: b.id } });
    assert.equal(failed.chainStatus, "failed");
    assert.equal(failed.chainError, "timeout");

    await request(app).post(`/admin/campaigns/${b.id}/approve`).set("Cookie", admin.cookie).send({});
    await run(chain);
    assert.equal((await testDb.campaign.findUniqueOrThrow({ where: { id: b.id } })).chainStatus, "created");
  });
});

describe("쿠폰 받기", () => {
  it("정상: held(홀드만, 원장 그대로) → 큐 발급 → confirmed(원장 spend 1행 + 쿠폰 + 이벤트)", async () => {
    const { app } = setup();
    const user = await makeUser();
    await earn(user.id, 10);
    const campaign = await liveCampaign();
    const res = await claim(app, user.cookie, campaign.id, "key-00000001");
    assert.equal(res.status, 202);
    assert.equal(res.body.op.status, "held");
    assert.equal(await footprintBalance(testDb, user.id), 4);
    assert.equal(await footprintHeld(testDb, user.id), 6);
    assert.equal(await testDb.footprintLedger.count({ where: { kind: "spend" } }), 0);
    assert.equal((await testDb.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).remaining, 9);
    const passport = await request(app).get("/me/passport").set("Cookie", user.cookie);
    assert.equal(passport.body.footprints.held, 6);
    assert.equal(passport.body.footprints.balance, 4);

    const { chain, state } = fakeChain();
    assert.equal((await run(chain)).confirmed, 1);
    assert.equal(state.issueCalls[0].to, user.wallet);
    assert.equal(state.issueCalls[0].tokenId, BigInt(campaign.id));

    const op = (await request(app).get(`/coupons/ops/${res.body.op.id}`).set("Cookie", user.cookie)).body.op;
    assert.equal(op.status, "confirmed");
    const spend = await testDb.footprintLedger.findMany({ where: { kind: "spend" } });
    assert.deepEqual(spend.map((s) => [s.amount, s.couponOpId]), [[-6, res.body.op.id]]);
    assert.equal(await footprintBalance(testDb, user.id), 4);
    assert.equal(await footprintHeld(testDb, user.id), 0);

    const mine = await request(app).get("/me/coupons").set("Cookie", user.cookie);
    assert.equal(mine.body.coupons.length, 1);
    assert.equal(mine.body.coupons[0].status, "active");
    assert.equal(mine.body.coupons[0].txHash, op.txHash);
    assert.equal(mine.body.processing.length, 0);
    assert.equal(await testDb.couponEvent.count(), 1);
    const history = await request(app).get("/me/footprints").set("Cookie", user.cookie);
    assert.equal(history.body.items[0].campaignTitle, "아메리카노 한 잔");
  });

  it("거부: 로그인 필요, 잔액 부족, 키 없음, 큐 없음(503), 없는 캠페인", async () => {
    const { app } = setup();
    const user = await makeUser();
    await earn(user.id, 5);
    const campaign = await liveCampaign();
    assert.equal((await request(app).post("/coupons/claim").set("Idempotency-Key", "key-00000001").send({ campaignId: campaign.id })).status, 401);
    const poor = await claim(app, user.cookie, campaign.id, "key-00000002");
    assert.equal(poor.status, 409);
    assert.equal(poor.body.code, "INSUFFICIENT_FOOTPRINTS");
    assert.deepEqual([poor.body.need, poor.body.available], [6, 5]);
    assert.equal((await request(app).post("/coupons/claim").set("Cookie", user.cookie).send({ campaignId: campaign.id })).status, 400);
    assert.equal((await claim(app, user.cookie, 9999, "key-00000003")).body.code, "CAMPAIGN_NOT_FOUND");
    const off = setup({ couponEnabled: false });
    assert.equal((await claim(off.app, user.cookie, campaign.id, "key-00000004")).status, 503);
    assert.equal(await testDb.couponOp.count(), 0);
  });

  it("SPECIAL 조건(지역 마스터) 미달이면 403, 채우면 받음", async () => {
    const { app } = setup({ masterCount: 1 });
    const user = await makeUser();
    await earn(user.id, 20);
    const campaign = await liveCampaign({ tier: "SPECIAL", cost: 9, condition: { type: "region_master", regionCode: "50" } });
    const no = await claim(app, user.cookie, campaign.id, "key-00000001");
    assert.equal(no.status, 403);
    assert.equal(no.body.code, "CONDITION_NOT_MET");
    const jeju = await addPlace({ name: "한라산", lat: 33.36, lng: 126.53, regionCode: "50" });
    await testDb.stamp.create({ data: { userId: user.id, placeId: jeju.id, kstDate: new Date("2026-10-13T00:00:00Z"), distanceMeter: 3, memo: "" } });
    const shop = await request(app).get("/coupons/shop").set("Cookie", user.cookie);
    assert.equal(shop.body.campaigns[0].claimable, true);
    assert.equal(shop.body.campaigns[0].condition.regionName, "제주");
    assert.equal((await claim(app, user.cookie, campaign.id, "key-00000002")).status, 202);
  });

  it("수량 소진(DB 예약): 1개 남은 쿠폰은 한 명만", async () => {
    const { app } = setup();
    const campaign = await liveCampaign({ supply: 1 });
    const a = await makeUser();
    const b = await makeUser();
    await earn(a.id, 6);
    await earn(b.id, 6);
    assert.equal((await claim(app, a.cookie, campaign.id, "key-aaaaaaaa")).status, 202);
    const second = await claim(app, b.cookie, campaign.id, "key-bbbbbbbb");
    assert.equal(second.status, 409);
    assert.equal(second.body.code, "SOLD_OUT");
    const shop = await request(app).get("/coupons/shop");
    assert.equal(shop.body.campaigns[0].reason, "SOLD_OUT");
  });

  it("멱등: 같은 키면 같은 op(200), 같은 키로 다른 캠페인은 409", async () => {
    const { app, kicks } = setup();
    const user = await makeUser();
    await earn(user.id, 20);
    const c1 = await liveCampaign();
    const c2 = await liveCampaign();
    const first = await claim(app, user.cookie, c1.id, "same-key-123");
    const again = await claim(app, user.cookie, c1.id, "same-key-123");
    assert.equal(first.status, 202);
    assert.equal(again.status, 200);
    assert.equal(again.body.op.id, first.body.op.id);
    assert.equal(kicks.count, 1);
    assert.equal(await testDb.couponOp.count(), 1);
    assert.equal((await claim(app, user.cookie, c2.id, "same-key-123")).body.code, "IDEMPOTENCY_KEY_REUSED");
    // 동시에 같은 키
    const [x, y] = await Promise.all([claim(app, user.cookie, c2.id, "race-key-01"), claim(app, user.cookie, c2.id, "race-key-01")]);
    assert.equal(x.body.op.id, y.body.op.id);
    assert.equal(await testDb.couponOp.count(), 2);
  });

  it("동시 요청 10개에도 사용 가능 잔액은 음수가 되지 않음 (발자국 12, 6개짜리 → 2장)", async () => {
    const { app } = setup();
    const user = await makeUser();
    await earn(user.id, 12);
    const campaign = await liveCampaign({ supply: 100 });
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => claim(app, user.cookie, campaign.id, `parallel-${i}`)));
    assert.equal(results.filter((r) => r.status === 202).length, 2);
    assert.ok(results.filter((r) => r.status !== 202).every((r) => r.body.code === "INSUFFICIENT_FOOTPRINTS"));
    assert.equal(await footprintBalance(testDb, user.id), 0);
    assert.equal((await testDb.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).remaining, 98);
  });
});

describe("발급 큐: 실패, 재시도, 재조정", () => {
  async function heldOp(cost = 6) {
    const { app } = setup();
    const user = await makeUser();
    await earn(user.id, cost);
    const campaign = await liveCampaign({ cost, supply: 5 });
    const res = await claim(app, user.cookie, campaign.id, `k-${Math.random().toString(36).slice(2, 12)}`);
    assert.equal(res.status, 202);
    return { user, campaign, opId: res.body.op.id as number };
  }

  it("온체인 SoldOut이면 환불: op refunded, 홀드 풀림, 수량 복구, 원장 기록 없음", async () => {
    const { user, campaign, opId } = await heldOp();
    const { chain, state } = fakeChain();
    state.nextIssue.push({ ok: false, kind: "revert", error: "SoldOut" });
    assert.equal((await run(chain)).refunded, 1);
    const op = await testDb.couponOp.findUniqueOrThrow({ where: { id: opId } });
    assert.equal(op.status, "refunded");
    assert.equal(op.lastError, "SoldOut");
    assert.equal(await footprintBalance(testDb, user.id), 6);
    assert.equal((await testDb.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).remaining, 5);
    assert.equal(await testDb.footprintLedger.count({ where: { userId: user.id } }), 6);
    assert.equal(await testDb.coupon.count(), 0);
  });

  it("네트워크 오류는 다시 시도, 3번째도 실패하면 환불", async () => {
    const { user, opId } = await heldOp();
    const { chain, state } = fakeChain();
    for (let i = 0; i < 3; i++) state.nextIssue.push({ ok: false, kind: "network", message: "ECONNRESET" });
    assert.equal((await run(chain)).retried, 1);
    assert.equal((await testDb.couponOp.findUniqueOrThrow({ where: { id: opId } })).attempts, 1);
    assert.equal(await footprintBalance(testDb, user.id), 0);
    await run(chain);
    assert.equal((await run(chain)).refunded, 1);
    assert.equal(await footprintBalance(testDb, user.id), 6);
  });

  it("OperationAlreadyUsed는 성공으로 확정 (앞선 시도가 이미 발급)", async () => {
    const { user, opId } = await heldOp();
    const { chain, state } = fakeChain();
    const op = await testDb.couponOp.findUniqueOrThrow({ where: { id: opId } });
    state.used.add(op.opId);
    assert.equal((await run(chain)).confirmed, 1);
    const done = await testDb.couponOp.findUniqueOrThrow({ where: { id: opId } });
    assert.equal(done.status, "confirmed");
    assert.equal(await testDb.coupon.count({ where: { userId: user.id } }), 1);
    assert.equal(await footprintBalance(testDb, user.id), 0);
  });

  it("영수증이 reverted여도 isOperationUsed면 확정, 아니면 환불", async () => {
    const first = await heldOp();
    const { chain, state } = fakeChain();
    state.receiptMode = "reverted";
    // 가짜 issue는 used에 넣으므로 reverted + used → 확정
    assert.equal((await run(chain)).confirmed, 1);

    const second = await heldOp();
    const op = await testDb.couponOp.findUniqueOrThrow({ where: { id: second.opId } });
    state.nextIssue.push({ ok: true, txHash: "0xdead000000000000000000000000000000000000000000000000000000000000" });
    state.receipts.set("0xdead000000000000000000000000000000000000000000000000000000000000", "reverted");
    assert.equal(state.used.has(op.opId), false);
    assert.equal((await run(chain)).refunded, 1);
    assert.equal(first.user.id !== second.user.id, true);
  });

  it("재시작 재조정: submitted는 영수증으로 확정, 영수증·사용 기록 없이 오래되면 같은 opId로 다시 보냄", async () => {
    const a = await heldOp();
    const b = await heldOp();
    const { chain, state } = fakeChain();
    // a: 보낸 뒤 서버가 꺼짐 (영수증은 체인에 있음)
    const aOp = await testDb.couponOp.findUniqueOrThrow({ where: { id: a.opId } });
    state.used.add(aOp.opId);
    state.receipts.set("0xaaaa000000000000000000000000000000000000000000000000000000000000", "success");
    await testDb.couponOp.update({
      where: { id: a.opId },
      data: { status: "submitted", txHash: "0xaaaa000000000000000000000000000000000000000000000000000000000000" },
    });
    // b: 보냈다고 기록했지만 tx가 사라짐 (영수증 없음, 사용 기록 없음)
    await testDb.couponOp.update({
      where: { id: b.opId },
      data: { status: "submitted", txHash: "0xbbbb000000000000000000000000000000000000000000000000000000000000" },
    });

    // 아직 오래되지 않음: b는 기다림 (updatedAt은 실제 시계라 nowMs도 실제 시계 기준)
    const soon = await run(chain, Date.now());
    assert.equal(soon.confirmed, 1);
    assert.equal((await testDb.couponOp.findUniqueOrThrow({ where: { id: b.opId } })).status, "submitted");
    assert.equal(state.issueCalls.length, 0);

    // 10분 뒤: 같은 opId로 다시 보내 확정
    const later = await run(chain, Date.now() + 2 * 60_000);
    assert.equal(later.confirmed, 1);
    const bOp = await testDb.couponOp.findUniqueOrThrow({ where: { id: b.opId } });
    assert.equal(bOp.status, "confirmed");
    assert.equal(state.issueCalls[0].opId, bOp.opId);
    assert.equal(await testDb.footprintLedger.count({ where: { kind: "spend" } }), 2);
  });

  it("확정·환불은 두 번 불러도 한 번만, 확정된 건 환불 안 됨", async () => {
    const { user, opId } = await heldOp();
    assert.equal(await confirmClaim(testDb, opId, "0x01", NOW), true);
    assert.equal(await confirmClaim(testDb, opId, "0x01", NOW), false);
    assert.equal(await refundClaim(testDb, opId, "late"), false);
    assert.equal(await testDb.footprintLedger.count({ where: { kind: "spend", userId: user.id } }), 1);
    assert.equal(await testDb.coupon.count(), 1);
    await assert.rejects(
      testDb.footprintLedger.create({ data: { userId: user.id, kind: "spend", amount: -6, couponOpId: opId } }),
      (err: any) => err.code === "P2002"
    );
  });
});

describe("개발 전용 발자국 지급", () => {
  it("원장에 dev_grant 행을 추가해 잔액이 늘고, 내역에 kind dev_grant로 보이며, 그 발자국으로 쿠폰을 받을 수 있음", async () => {
    const { app } = setup();
    const user = await makeUser();
    assert.equal((await findUserByEmailOrId(testDb, String(user.id)))?.id, user.id);
    await grantDevFootprints(testDb, { userId: user.id, amount: 10, nodeEnv: "development" });
    assert.equal(await footprintBalance(testDb, user.id), 10);
    const history = await request(app).get("/me/footprints").set("Cookie", user.cookie);
    assert.deepEqual(history.body.items.map((i: any) => [i.kind, i.amount]), [["dev_grant", 10]]);
    const campaign = await liveCampaign();
    assert.equal((await claim(app, user.cookie, campaign.id, "dev-grant-01")).status, 202);
    // 하루 발자국 상한(도장 기준)과는 무관
    const passport = await request(app).get("/me/passport").set("Cookie", user.cookie);
    assert.equal(passport.body.footprints.today.used, 0);
  });

  it("production이면 거부, 수량은 1~1000, 없는 사용자는 못 찾음", async () => {
    const user = await makeUser();
    await assert.rejects(grantDevFootprints(testDb, { userId: user.id, amount: 10, nodeEnv: "production" }), DevGrantError);
    await assert.rejects(grantDevFootprints(testDb, { userId: user.id, amount: 0, nodeEnv: "development" }), DevGrantError);
    await assert.rejects(grantDevFootprints(testDb, { userId: user.id, amount: 1001, nodeEnv: undefined }), DevGrantError);
    assert.equal(await testDb.footprintLedger.count({ where: { userId: user.id } }), 0);
    assert.equal(await findUserByEmailOrId(testDb, "nobody@example.com"), null);
  });
});

describe("원장 append-only와 쿠폰샵", () => {
  it("원장 행 UPDATE·DELETE는 DB가 거부", async () => {
    const user = await makeUser();
    await earn(user.id, 1);
    const row = await testDb.footprintLedger.findFirstOrThrow({ where: { userId: user.id } });
    await assert.rejects(testDb.footprintLedger.update({ where: { id: row.id }, data: { amount: 100 } }), /append-only/);
    await assert.rejects(testDb.footprintLedger.delete({ where: { id: row.id } }), /append-only/);
    await assert.rejects(testDb.$executeRawUnsafe(`UPDATE footprint_ledger SET amount = 5 WHERE id = ${row.id}`), /append-only/);
    assert.equal((await testDb.footprintLedger.findUniqueOrThrow({ where: { id: row.id } })).amount, 1);
  });

  it("쿠폰샵: 비로그인도 목록(로그인 필요 표시), 로그인하면 잔액·이유, 승인 전·기간 밖은 안 보임", async () => {
    const { app } = setup();
    const live = await liveCampaign();
    const { merchant } = await makeMerchant();
    await testDb.campaign.create({
      data: {
        merchantId: merchant.id, title: "대기", benefit: "b", tier: "LIGHT", footprintCost: 3, totalSupply: 5, remaining: 5,
        startsAt: new Date(NOW), endsAt: new Date(NOW + DAY), redeemEndsAt: new Date(NOW + DAY),
      },
    });
    const guest = await request(app).get("/coupons/shop");
    assert.equal(guest.status, 200);
    assert.equal(guest.body.balance, null);
    assert.deepEqual(guest.body.campaigns.map((c: any) => [c.id, c.reason]), [[live.id, "LOGIN_REQUIRED"]]);
    assert.equal(guest.body.campaigns[0].merchant.name, "바다카페");

    const user = await makeUser();
    await earn(user.id, 2);
    const mine = await request(app).get("/coupons/shop").set("Cookie", user.cookie);
    assert.equal(mine.body.balance, 2);
    assert.equal(mine.body.campaigns[0].reason, "INSUFFICIENT_FOOTPRINTS");
    assert.equal(mine.body.campaigns[0].claimable, false);
  });
});
