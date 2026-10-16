import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import { createAnchorForDay } from "../src/services/anchor.js";
import type { BadgeRules } from "../src/services/badges.js";
import { DevToolError, planStampReset, resetUserStamps, unpinPhotos } from "../src/services/devReset.js";
import { chunkSizes, resetDemoSeed, seedDemo } from "../src/services/devSeed.js";
import { TEST_BADGE_RULES } from "./helpers/badges.js";
import { earn, fakeChain, liveCampaign, makeUser, ownCoupon, setup } from "./helpers/coupons.js";
import { addPlace, resetPlaces, resetUsers, testDb } from "./helpers/testDb.js";

after(() => testDb.$disconnect());

beforeEach(async () => {
  await testDb.$executeRawUnsafe("TRUNCATE anchors RESTART IDENTITY");
  await resetUsers();
  await resetPlaces();
});

const date = (d: string) => new Date(`${d}T00:00:00Z`);

async function stamp(userId: number, placeId: number, day: string, photoCid: string | null = null) {
  return testDb.stamp.create({ data: { userId, placeId, kstDate: date(day), createdAt: new Date(`${day}T03:00:00Z`), distanceMeter: 1, memo: "", photoCid } });
}

describe("dev:reset-stamps", () => {
  it("대상 사용자의 도장·원장·배지·재촬영만 지우고 쿠폰·anchors·다른 사용자는 그대로, 트랜잭션 밖 원장 삭제는 계속 거부", async () => {
    const { app } = setup();
    const user = await makeUser();
    const other = await makeUser("traveler", "다른 사람");
    const place = await addPlace({ name: "경복궁", lat: 37.57, lng: 126.97 });
    const place2 = await addPlace({ name: "덕수궁", lat: 37.56, lng: 126.97 });

    const s1 = await stamp(user.id, place.id, "2026-10-13", "cidMine");
    await stamp(user.id, place2.id, "2026-10-13", "cidShared");
    const otherStamp = await stamp(other.id, place.id, "2026-10-13", "cidShared");
    await testDb.footprintLedger.create({ data: { userId: user.id, kind: "earn", amount: 1, stampId: s1.id } });
    const otherLedger = await testDb.footprintLedger.create({ data: { userId: other.id, kind: "earn", amount: 1, stampId: otherStamp.id } });
    await earn(user.id, 10);
    const campaign = await liveCampaign();
    await ownCoupon(app, user, campaign.id, fakeChain().chain); // spend 원장 + 쿠폰
    await testDb.userBadge.create({ data: { userId: user.id, kind: "region", regionCode: "11", tier: "starter", ruleVersion: 1 } });
    await testDb.photoRetake.create({ data: { userId: user.id, placeId: place.id, kstDate: date("2026-10-13"), count: 1 } });
    await createAnchorForDay(testDb, "2026-10-13");
    await testDb.anchor.updateMany({ data: { status: "confirmed" } });

    const ledgerRows = await testDb.footprintLedger.count({ where: { userId: user.id } });
    assert.ok(ledgerRows >= 3); // 도장 적립 + 테스트 지급 + 쿠폰 사용
    const plan = await planStampReset(testDb, user.id);
    assert.deepEqual([plan.stamps, plan.ledger, plan.badges, plan.retakes], [2, ledgerRows, 1, 1]);
    assert.deepEqual(plan.photoCids, ["cidMine", "cidShared"]);
    assert.deepEqual(plan.anchoredDays, [{ date: "2026-10-13", status: "confirmed" }]);

    await assert.rejects(resetUserStamps(testDb, user.id, "production"), DevToolError);
    assert.equal(await testDb.stamp.count({ where: { userId: user.id } }), 2);

    assert.deepEqual(await resetUserStamps(testDb, user.id, "development"), { stamps: 2, ledger: ledgerRows, badges: 1, retakes: 1 });
    assert.equal(await testDb.stamp.count({ where: { userId: user.id } }), 0);
    assert.equal(await testDb.footprintLedger.count({ where: { userId: user.id } }), 0);
    assert.equal(await testDb.userBadge.count(), 0);
    assert.equal(await testDb.photoRetake.count(), 0);
    // 쿠폰·작업·캠페인·고정 기록·다른 사용자는 그대로
    assert.equal(await testDb.coupon.count({ where: { userId: user.id } }), 1);
    assert.equal(await testDb.couponOp.count({ where: { userId: user.id } }), 1);
    assert.equal(await testDb.campaign.count(), 1);
    assert.equal((await testDb.anchor.findFirstOrThrow()).status, "confirmed");
    assert.equal(await testDb.stamp.count({ where: { userId: other.id } }), 1);

    // 트랜잭션 밖에서는 여전히 거부 (set_config(…, true)는 그 문장의 트랜잭션이 끝나면 사라짐)
    await assert.rejects(testDb.footprintLedger.delete({ where: { id: otherLedger.id } }), /append-only/);
    await testDb.$queryRawUnsafe("SELECT set_config('logtrip.allow_ledger_delete', 'on', true)");
    await assert.rejects(testDb.footprintLedger.delete({ where: { id: otherLedger.id } }), /append-only/);
    await assert.rejects(testDb.$executeRawUnsafe(`UPDATE footprint_ledger SET amount = 5 WHERE id = ${otherLedger.id}`), /append-only/);
  });

  it("unpin: 다른 사용자가 쓰는 사진은 남기고, 실패한 CID는 목록으로", async () => {
    const other = await makeUser("traveler", "다른 사람");
    const place = await addPlace({ name: "경복궁", lat: 37.57, lng: 126.97 });
    await stamp(other.id, place.id, "2026-10-13", "cidShared");
    const calls: string[] = [];
    const report = await unpinPhotos(testDb, ["cidOk", "cidBad", "cidShared"], async (cid) => {
      calls.push(cid);
      if (cid === "cidBad") throw Object.assign(new Error("secret jwt in headers"), { statusCode: 500 });
    });
    assert.deepEqual(calls, ["cidOk", "cidBad"]);
    assert.deepEqual(report.unpinned, ["cidOk"]);
    assert.deepEqual(report.kept, ["cidShared"]);
    assert.deepEqual(report.failed, [{ cid: "cidBad", error: "Error 500" }]);
    assert.deepEqual((await unpinPhotos(testDb, ["cidX"], null)).failed.map((f) => f.cid), ["cidX"]);
  });
});

describe("dev:seed-demo", () => {
  // 첫발 5곳, 탐험가·마스터는 장소 수(6)라 시드 5곳으로는 안 됨
  const RULES: BadgeRules = {
    ...TEST_BADGE_RULES,
    regionTiers: [
      { tier: "starter", label: "첫발", ratio: 0.05, min: 5, max: 5, topShare: null },
      { tier: "explorer", label: "탐험가", ratio: 0.2, min: 8, max: 20, topShare: null },
      { tier: "master", label: "마스터", ratio: 0.4, min: 15, max: 40, topShare: null },
    ],
    // 실제 규칙과 같은 시·군·구 기준 (시가 겹치지 않게 골라 우연히 받지 않음)
    sigungu: { label: "{name} 마스터", minPlaces: 5, ratio: 0.6, min: 3, max: 8 },
  };
  const NOW = Date.parse("2026-10-16T03:00:00Z"); // KST 10-16 12:00

  async function seedPlaces() {
    const grades = new Map<string, string>();
    for (let i = 0; i < 6; i++) {
      await addPlace({ name: `강원${i}`, lat: 37.8 + i * 0.01, lng: 128.9, regionCode: "51", tourapiId: `g${i}`, sigunguCode: String(100 + i) });
      grades.set(`g${i}`, i < 2 ? "S" : "A");
      // 서울은 0·1이 같은 구
      await addPlace({ name: `서울${i}`, lat: 37.5 + i * 0.01, lng: 127, regionCode: "11", tourapiId: `s${i}`, sigunguCode: String(200 + Math.max(0, i - 1)) });
      grades.set(`s${i}`, i === 5 ? "B" : "S");
    }
    return grades;
  }

  it("강원 5곳(첫발)·서울 4곳(4/5), 고정된 날은 피하고 하루 2~3곳, anchors pending, 두 번 돌려도 그대로", async () => {
    const grades = await seedPlaces();
    const user = await makeUser();
    const other = await makeUser("traveler", "다른 사람");
    const anyPlace = await testDb.place.findFirstOrThrow();
    // 어제(10-15)는 이미 고정 기록이 있음
    await stamp(other.id, anyPlace.id, "2026-10-15");
    await createAnchorForDay(testDb, "2026-10-15");

    await assert.rejects(seedDemo(testDb, { userId: user.id, nowMs: NOW, nodeEnv: "production", rules: RULES, grades }), DevToolError);
    const first = await seedDemo(testDb, { userId: user.id, nowMs: NOW, nodeEnv: "development", rules: RULES, grades });

    assert.deepEqual(first.regions.map((r) => [r.regionCode, r.created]), [["51", 5], ["11", 4]]);
    // 시가 겹치지 않게: 서울 0·1(같은 구) 중 하나만
    const seoul = first.regions[1].places.map((p) => p.name);
    assert.ok(!(seoul.includes("서울0") && seoul.includes("서울1")));
    assert.ok(!seoul.includes("서울5")); // B 등급 제외
    assert.deepEqual(first.newBadges.map((b) => b.title), ["강원 첫발"]);
    assert.ok(first.nextCandidates.length >= 1 && first.nextCandidates.every((p) => p.regionCode === "11" && !seoul.includes(p.name)));

    const rows = await testDb.stamp.findMany({ where: { userId: user.id } });
    assert.equal(rows.length, 9);
    assert.ok(rows.every((s) => s.verifyStatus === "verified" && s.verifyReason === "dev_seed" && s.footprintStatus === "none" && s.photoCid === null));
    assert.equal(await testDb.footprintLedger.count({ where: { userId: user.id } }), 0);
    const perDay = new Map<string, number>();
    for (const s of rows) perDay.set(s.kstDate.toISOString().slice(0, 10), (perDay.get(s.kstDate.toISOString().slice(0, 10)) ?? 0) + 1);
    assert.ok(!perDay.has("2026-10-15"));
    assert.ok([...perDay.values()].every((n) => n >= 2 && n <= 3));
    assert.deepEqual([...perDay.keys()].sort(), first.anchorsCreated.sort());
    const pending = await testDb.anchor.findMany({ where: { status: "pending", date: { in: [...perDay.keys()].map(date) } } });
    assert.equal(pending.length, perDay.size);

    const second = await seedDemo(testDb, { userId: user.id, nowMs: NOW, nodeEnv: "development", rules: RULES, grades });
    assert.deepEqual([second.stamps, second.anchorsCreated, second.newBadges], [[], [], []]);
    assert.equal(await testDb.stamp.count({ where: { userId: user.id } }), 9);
  });

  it("하루 2~3곳으로 나눔", () => {
    assert.deepEqual([9, 5, 4, 3, 2, 7].map(chunkSizes), [[3, 3, 3], [3, 2], [2, 2], [3], [2], [3, 2, 2]]);
  });

  it("--reset: dev_seed 도장과 배지만 지우고 원장·진짜 도장은 그대로", async () => {
    const grades = await seedPlaces();
    const user = await makeUser();
    await earn(user.id, 4);
    const ledgerBefore = await testDb.footprintLedger.count({ where: { userId: user.id } });
    const real = await addPlace({ name: "진짜", lat: 35, lng: 129, regionCode: "26" });
    await stamp(user.id, real.id, "2026-10-10");
    await seedDemo(testDb, { userId: user.id, nowMs: NOW, nodeEnv: "development", rules: RULES, grades });
    assert.ok((await testDb.userBadge.count({ where: { userId: user.id } })) > 0);

    await assert.rejects(resetDemoSeed(testDb, { userId: user.id, nowMs: NOW, nodeEnv: "production", rules: RULES }), DevToolError);
    const r = await resetDemoSeed(testDb, { userId: user.id, nowMs: NOW, nodeEnv: "development", rules: RULES });
    assert.equal(r.stamps, 9);
    assert.ok(r.anchoredDays.length > 0); // 넣은 날은 pending 행이 있어 경고 대상
    assert.deepEqual((await testDb.stamp.findMany({ where: { userId: user.id } })).map((s) => s.placeId), [real.id]);
    // 배지는 남은 진짜 도장으로 다시 판정 (부산은 관광지 1곳뿐이라 세 단계 모두 1곳 기준)
    assert.deepEqual(r.badgesRebuilt.map((b) => b.title), ["부산 첫발", "부산 탐험가", "부산 마스터"]);
    assert.ok((await testDb.userBadge.findMany({ where: { userId: user.id } })).every((b) => b.regionCode === "26"));
    assert.equal(await testDb.footprintLedger.count({ where: { userId: user.id } }), ledgerBefore);
  });
});
