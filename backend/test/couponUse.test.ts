import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import { addPlace, resetPlaces, resetUsers, testDb } from "./helpers/testDb.js";
import {
  DAY,
  NOW,
  fakeChain,
  fakeRedeemer,
  liveCampaign,
  makeMerchant,
  makeUser,
  ownCoupon,
  request,
  run,
  runRedeem,
  setup,
} from "./helpers/coupons.js";

after(() => testDb.$disconnect());

beforeEach(async () => {
  await resetUsers();
  await resetPlaces();
});

type App = ReturnType<typeof setup>["app"];
const swap = (app: App, cookie: string, couponId: number, toCampaignId: number, key: string) =>
  request(app).post(`/coupons/${couponId}/swap`).set("Cookie", cookie).set("Idempotency-Key", key).send({ toCampaignId });
const qr = (app: App, cookie: string, couponId: number) =>
  request(app).post(`/coupons/${couponId}/redeem-token`).set("Cookie", cookie).send({});
const scan = (app: App, cookie: string, token: string) => request(app).post("/merchant/redeem").set("Cookie", cookie).send({ token });

describe("바꾸기", () => {
  async function fixture() {
    const { app, kicks } = setup();
    const { chain, state } = fakeChain();
    const user = await makeUser();
    const from = await liveCampaign({ tier: "MEAL", supply: 5 });
    const to = await liveCampaign({ tier: "MEAL", supply: 5 });
    const coupon = await ownCoupon(app, user, from.id, chain);
    return { app, kicks, chain, state, user, from, to, coupon };
  }

  it("정상: 잠금 → 큐 swap → 원래 쿠폰 swapped, 새 쿠폰 active, 재고 이동, 발자국 그대로", async () => {
    const { app, kicks, chain, state, user, from, to, coupon } = await fixture();
    const before = await testDb.footprintLedger.aggregate({ where: { userId: user.id }, _sum: { amount: true } });
    const options = await request(app).get(`/coupons/${coupon.id}/swap-options`).set("Cookie", user.cookie);
    assert.deepEqual(options.body.campaigns.map((c: any) => c.id), [to.id]);

    const res = await swap(app, user.cookie, coupon.id, to.id, "swap-key-01");
    assert.equal(res.status, 202);
    assert.equal(kicks.count, 2); // 받기 1 + 바꾸기 1
    assert.equal((await testDb.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).lockOpId, res.body.op.id);
    assert.equal((await testDb.campaign.findUniqueOrThrow({ where: { id: to.id } })).remaining, 4);

    assert.equal((await run(chain)).confirmed, 1);
    assert.deepEqual(
      [state.swapCalls[0].fromTokenId, state.swapCalls[0].toTokenId],
      [BigInt(from.id), BigInt(to.id)]
    );
    const old = await testDb.coupon.findUniqueOrThrow({ where: { id: coupon.id } });
    assert.equal(old.status, "swapped");
    assert.equal(old.lockOpId, null);
    const fresh = await testDb.coupon.findFirstOrThrow({ where: { issueOpId: res.body.op.id } });
    assert.equal(fresh.campaignId, to.id);
    assert.equal(fresh.status, "active");
    assert.equal((await testDb.campaign.findUniqueOrThrow({ where: { id: from.id } })).remaining, 5);
    const after = await testDb.footprintLedger.aggregate({ where: { userId: user.id }, _sum: { amount: true } });
    assert.equal(after._sum.amount, before._sum.amount);
  });

  it("거부: 다른 등급, 같은 캠페인, 재고 없음, 받기 기간 끝남(이유 표시), 남의 쿠폰", async () => {
    const { app, chain, user, from, coupon } = await fixture();
    const light = await liveCampaign({ tier: "LIGHT" });
    const empty = await liveCampaign({ tier: "MEAL", supply: 1 });
    await testDb.campaign.update({ where: { id: empty.id }, data: { remaining: 0 } });
    assert.equal((await swap(app, user.cookie, coupon.id, light.id, "k-tier-001")).body.code, "TIER_MISMATCH");
    assert.equal((await swap(app, user.cookie, coupon.id, from.id, "k-same-001")).body.code, "SAME_CAMPAIGN");
    assert.equal((await swap(app, user.cookie, coupon.id, empty.id, "k-sold-001")).body.code, "SOLD_OUT");
    const other = await makeUser();
    assert.equal((await swap(app, other.cookie, coupon.id, empty.id, "k-other-01")).body.code, "COUPON_NOT_FOUND");

    // 받기 기간이 끝난 쿠폰: 바꾸기 불가, 쓰기는 가능
    const ending = await liveCampaign({ tier: "MEAL", endsAt: NOW + 1000 });
    const endingCoupon = await ownCoupon(app, user, ending.id, chain);
    const later = setup({ now: () => NOW + 2000 });
    const target = await liveCampaign({ tier: "MEAL" });
    const blocked = await swap(later.app, user.cookie, endingCoupon.id, target.id, "k-ended-01");
    assert.equal(blocked.body.code, "SWAP_PERIOD_ENDED");
    const box = await request(later.app).get("/me/coupons").set("Cookie", user.cookie);
    assert.equal(box.body.coupons.find((c: any) => c.id === endingCoupon.id).swapBlockedReason, "SWAP_PERIOD_ENDED");
    assert.equal((await qr(later.app, user.cookie, endingCoupon.id)).status, 200);
    assert.equal(await testDb.couponOp.count({ where: { kind: "swap" } }), 0);
  });

  it("진행 중 잠금: 다시 바꾸기·쓰기(QR) 거부, 실패하면 잠금 해제·원래 쿠폰 유지·재고 복구", async () => {
    const { app, chain, state, user, to, coupon } = await fixture();
    const third = await liveCampaign({ tier: "MEAL" });
    assert.equal((await swap(app, user.cookie, coupon.id, to.id, "lock-key-01")).status, 202);
    assert.equal((await swap(app, user.cookie, coupon.id, third.id, "lock-key-02")).body.code, "COUPON_LOCKED");
    assert.equal((await qr(app, user.cookie, coupon.id)).body.code, "COUPON_LOCKED");
    const box = await request(app).get("/me/coupons").set("Cookie", user.cookie);
    assert.equal(box.body.coupons[0].locked, true);
    assert.equal(box.body.processing[0].kind, "swap");

    state.nextSwap.push({ ok: false, kind: "revert", error: "CampaignExpired" });
    assert.equal((await run(chain)).refunded, 1);
    const kept = await testDb.coupon.findUniqueOrThrow({ where: { id: coupon.id } });
    assert.equal(kept.status, "active");
    assert.equal(kept.lockOpId, null);
    assert.equal((await testDb.campaign.findUniqueOrThrow({ where: { id: to.id } })).remaining, 5);
    assert.equal(await testDb.coupon.count({ where: { userId: user.id } }), 1);
    // 다시 쓸 수 있음
    assert.equal((await qr(app, user.cookie, coupon.id)).status, 200);
  });

  it("멱등·동시 요청: 같은 키는 같은 op, 다른 키 동시 요청은 하나만 잠금", async () => {
    const { app, user, to, coupon } = await fixture();
    const third = await liveCampaign({ tier: "MEAL" });
    const [a, b] = await Promise.all([
      swap(app, user.cookie, coupon.id, to.id, "same-swap-key"),
      swap(app, user.cookie, coupon.id, to.id, "same-swap-key"),
    ]);
    assert.equal(a.body.op.id, b.body.op.id);
    const [c, d] = await Promise.all([swap(app, user.cookie, coupon.id, third.id, "race-swap-1"), swap(app, user.cookie, coupon.id, third.id, "race-swap-2")]);
    assert.ok([c, d].every((r) => r.body.code === "COUPON_LOCKED"));
    assert.equal(await testDb.couponOp.count({ where: { kind: "swap" } }), 1);
    assert.equal((await testDb.campaign.findUniqueOrThrow({ where: { id: third.id } })).remaining, 10);
  });

  it("OperationAlreadyUsed는 성공으로 확정", async () => {
    const { app, chain, state, user, to, coupon } = await fixture();
    const res = await swap(app, user.cookie, coupon.id, to.id, "already-swap");
    const op = await testDb.couponOp.findUniqueOrThrow({ where: { id: res.body.op.id } });
    state.used.add(op.opId);
    assert.equal((await run(chain)).confirmed, 1);
    assert.equal((await testDb.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).status, "swapped");
  });
});

describe("QR 사용과 가게 스캔", () => {
  async function fixture() {
    const { app, kicks } = setup();
    const { chain } = fakeChain();
    const shop = await makeMerchant();
    const user = await makeUser();
    const campaign = await liveCampaign({ merchantId: shop.merchant.id, tier: "LIGHT", cost: 3 });
    const coupon = await ownCoupon(app, user, campaign.id, chain);
    return { app, kicks, chain, shop, user, campaign, coupon };
  }

  it("정상: 토큰(원문 미저장) → 스캔 바로 사용 완료(손님 정보 없음) → 상태 redeemed → 소각 기록", async () => {
    const { app, kicks, shop, user, coupon } = await fixture();
    const issued = await qr(app, user.cookie, coupon.id);
    assert.equal(issued.status, 200);
    assert.ok(issued.body.token.length >= 43); // 256비트 base64url
    assert.equal(await testDb.redeemToken.count({ where: { tokenHash: issued.body.token } }), 0);

    const res = await scan(app, shop.owner.cookie, `logtrip:redeem:${issued.body.token}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.redeemed.title, "아메리카노 한 잔");
    assert.ok(!JSON.stringify(res.body).includes("여행자"));
    assert.equal(kicks.redeem, 1);
    const status = await request(app).get(`/coupons/${coupon.id}/status`).set("Cookie", user.cookie);
    assert.equal(status.body.status, "redeemed");

    const { chain, state } = fakeRedeemer();
    assert.equal((await runRedeem(chain)).confirmed, 1);
    assert.equal(state.calls[0].tokenId, BigInt(coupon.campaignId));
    const history = await request(app).get("/merchant/redemptions").set("Cookie", shop.owner.cookie);
    assert.equal(history.body.redemptions[0].chain, "recorded");
    assert.ok(history.body.redemptions[0].txHash);
    assert.ok(!JSON.stringify(history.body).includes("여행자"));
    const box = await request(app).get("/me/coupons").set("Cookie", user.cookie);
    assert.equal(box.body.coupons[0].redeem.status, "recorded");
  });

  it("거부: 만료, 재사용, 새 토큰을 받으면 이전 토큰 무효, 사용 마감 지남", async () => {
    const { app, shop, user, coupon, campaign } = await fixture();
    const first = (await qr(app, user.cookie, coupon.id)).body.token;
    const second = (await qr(app, user.cookie, coupon.id)).body.token;
    assert.equal((await scan(app, shop.owner.cookie, first)).body.code, "TOKEN_REVOKED");

    const later = setup({ now: () => NOW + 61_000 });
    assert.equal((await scan(later.app, shop.owner.cookie, second)).body.code, "TOKEN_EXPIRED");

    const third = (await qr(app, user.cookie, coupon.id)).body.token;
    assert.equal((await scan(app, shop.owner.cookie, third)).status, 200);
    assert.equal((await scan(app, shop.owner.cookie, third)).body.code, "TOKEN_USED");
    assert.equal((await qr(app, user.cookie, coupon.id)).body.code, "COUPON_NOT_ACTIVE");

    // 사용 마감 지난 쿠폰은 토큰도 못 받음, 받아 둔 토큰도 거부
    const { chain } = fakeChain();
    const ending = await liveCampaign({ merchantId: shop.merchant.id, tier: "LIGHT", cost: 3, endsAt: NOW + 500, redeemEndsAt: NOW + 1000 });
    const endingCoupon = await ownCoupon(app, user, ending.id, chain);
    const token = (await qr(app, user.cookie, endingCoupon.id)).body.token;
    const past = setup({ now: () => NOW + 1500 });
    assert.equal((await scan(past.app, shop.owner.cookie, token)).body.code, "REDEEM_PERIOD_ENDED");
    assert.equal((await qr(past.app, user.cookie, endingCoupon.id)).body.code, "COUPON_NOT_ACTIVE");
    assert.equal(campaign.id !== ending.id, true);
  });

  it("다른 가게는 WRONG_MERCHANT만 (토큰 상태를 알려주지 않음)", async () => {
    const { app, shop, user, coupon } = await fixture();
    const otherShop = await makeMerchant();
    const token = (await qr(app, user.cookie, coupon.id)).body.token;
    assert.equal((await scan(app, shop.owner.cookie, token)).status, 200);
    // 이미 사용된 토큰이지만 다른 가게에는 WRONG_MERCHANT
    const res = await scan(app, otherShop.owner.cookie, token);
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "WRONG_MERCHANT");
    assert.equal((await scan(app, otherShop.owner.cookie, "x".repeat(43))).body.code, "TOKEN_INVALID");
  });

  it("같은 토큰을 동시에 두 번 스캔해도 한 번만 처리", async () => {
    const { app, shop, user, coupon } = await fixture();
    const token = (await qr(app, user.cookie, coupon.id)).body.token;
    const results = await Promise.all([scan(app, shop.owner.cookie, token), scan(app, shop.owner.cookie, token)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await testDb.couponOp.count({ where: { kind: "redeem" } }), 1);
  });

  it("쿠폰 갱신이 0행이면(바꾸는 중) 토큰 사용 처리도 롤백 → COUPON_NOT_ACTIVE, 토큰은 미사용으로 남음", async () => {
    const { app, shop, user, coupon } = await fixture();
    const token = (await qr(app, user.cookie, coupon.id)).body.token;
    // 토큰을 받은 뒤 쿠폰이 바꾸기로 잠김
    const swapTarget = await liveCampaign({ tier: "LIGHT", cost: 3 });
    assert.equal((await swap(app, user.cookie, coupon.id, swapTarget.id, "lock-after-qr")).status, 202);
    const res = await scan(app, shop.owner.cookie, token);
    assert.equal(res.body.code, "COUPON_NOT_ACTIVE");
    const row = await testDb.redeemToken.findFirstOrThrow({ where: { couponId: coupon.id } });
    assert.equal(row.usedAt, null);
    assert.equal((await testDb.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).status, "active");
    assert.equal(await testDb.couponOp.count({ where: { kind: "redeem" } }), 0);
  });

  it("트랜잭션 안 갱신 0행 경로: 검사 뒤 다른 요청이 쿠폰을 먼저 써도 토큰은 롤백", async () => {
    const { app, shop, user, coupon } = await fixture();
    const token = (await qr(app, user.cookie, coupon.id)).body.token;
    // 검사 통과 직후 상황을 흉내: 쿠폰만 다른 경로로 redeemed가 됨
    await testDb.coupon.update({ where: { id: coupon.id }, data: { lockOpId: 999999 } });
    const res = await scan(app, shop.owner.cookie, token);
    assert.equal(res.body.code, "COUPON_NOT_ACTIVE");
    assert.equal((await testDb.redeemToken.findFirstOrThrow({ where: { couponId: coupon.id } })).usedAt, null);
  });
});

describe("소각 큐", () => {
  async function redeemed() {
    const { app } = setup();
    const { chain } = fakeChain();
    const shop = await makeMerchant();
    const user = await makeUser();
    const campaign = await liveCampaign({ merchantId: shop.merchant.id, tier: "LIGHT", cost: 3 });
    const coupon = await ownCoupon(app, user, campaign.id, chain);
    const token = (await qr(app, user.cookie, coupon.id)).body.token;
    assert.equal((await scan(app, shop.owner.cookie, token)).status, 200);
    const op = await testDb.couponOp.findFirstOrThrow({ where: { kind: "redeem", couponId: coupon.id } });
    return { app, shop, user, coupon, op };
  }

  it("네트워크 실패는 재시도, 10번 넘으면 failed(운영자 확인)이고 쿠폰은 계속 redeemed, 운영자가 다시 시도하면 기록", async () => {
    const { app, coupon, op } = await redeemed();
    const { chain, state } = fakeRedeemer();
    for (let i = 0; i < 10; i++) state.nextRedeem.push({ ok: false, kind: "network", message: "timeout" });
    for (let i = 0; i < 9; i++) assert.equal((await runRedeem(chain)).retried, 1);
    assert.equal((await runRedeem(chain)).failed, 1);
    const failed = await testDb.couponOp.findUniqueOrThrow({ where: { id: op.id } });
    assert.equal(failed.status, "failed");
    assert.equal((await testDb.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).status, "redeemed");

    const admin = await makeUser("admin");
    const list = await request(app).get("/admin/redemptions").set("Cookie", admin.cookie);
    assert.deepEqual(list.body.redemptions.map((r: any) => r.id), [op.id]);
    assert.equal((await request(app).post(`/admin/redemptions/${op.id}/retry`).set("Cookie", admin.cookie).send({})).status, 200);
    assert.equal((await runRedeem(chain)).confirmed, 1);
    assert.equal((await testDb.couponOp.findUniqueOrThrow({ where: { id: op.id } })).status, "confirmed");
  });

  it("최종 거부(RedeemPeriodEnded)는 바로 failed, 쿠폰은 redeemed 그대로. OperationAlreadyUsed는 성공", async () => {
    const first = await redeemed();
    const { chain, state } = fakeRedeemer();
    state.nextRedeem.push({ ok: false, kind: "revert", error: "RedeemPeriodEnded" });
    assert.equal((await runRedeem(chain)).failed, 1);
    assert.equal((await testDb.couponOp.findUniqueOrThrow({ where: { id: first.op.id } })).lastError, "RedeemPeriodEnded");
    assert.equal((await testDb.coupon.findUniqueOrThrow({ where: { id: first.coupon.id } })).status, "redeemed");

    const second = await redeemed();
    state.used.add(second.op.opId);
    assert.equal((await runRedeem(chain)).confirmed, 1);
  });

  it("재조정: submitted는 영수증으로 확정", async () => {
    const { op } = await redeemed();
    const { chain, state } = fakeRedeemer();
    const hash = "0xabc0000000000000000000000000000000000000000000000000000000000000";
    state.receipts.set(hash, "success");
    await testDb.couponOp.update({ where: { id: op.id }, data: { status: "submitted", txHash: hash } });
    assert.equal((await runRedeem(chain)).confirmed, 1);
    assert.equal(state.calls.length, 0);
  });
});

describe("권한", () => {
  it("가게가 아니면 스캔·내역 401·403, 운영자 소각 화면은 admin만", async () => {
    const { app } = setup();
    const traveler = await makeUser();
    assert.equal((await request(app).post("/merchant/redeem").send({ token: "x".repeat(43) })).status, 401);
    assert.equal((await scan(app, traveler.cookie, "x".repeat(43))).status, 403);
    assert.equal((await request(app).get("/merchant/redemptions").set("Cookie", traveler.cookie)).status, 403);
    assert.equal((await request(app).get("/admin/redemptions").set("Cookie", traveler.cookie)).status, 403);
    // 신청만 한(승인 전) 가게도 403
    const pending = await makeMerchant("pending");
    assert.equal((await scan(app, pending.owner.cookie, "x".repeat(43))).status, 403);
    assert.equal(await addPlace({ name: "x", lat: 37.5, lng: 127 }).then(() => true), true);
    assert.equal(DAY > 0, true);
  });
});
