// 쿠폰 테스트 공용 도구: 가짜 체인(네트워크 호출 없음), 사용자·가게·캠페인 만들기
import request from "supertest";
import type { Hex } from "viem";

import { createApp } from "../../src/app.js";
import type { Role } from "../../src/generated/prisma/client.js";
import { createSession } from "../../src/services/auth.js";
import type { CouponChain, CreateCampaignArgs, ReceiptState, RedeemerChain, SendResult } from "../../src/services/couponChain.js";
import { processCouponQueue } from "../../src/services/coupons.js";
import { processRedeemQueue } from "../../src/services/couponRedeem.js";
import { TEST_BADGE_RULES } from "./badges.js";
import { testDb } from "./testDb.js";

export const NOW = Date.parse("2026-10-14T03:00:00Z");
export const DAY = 24 * 60 * 60 * 1000;

// ── 가짜 체인 (실제 네트워크 호출 없음) ──
export function fakeChain() {
  const state = {
    used: new Set<string>(),
    created: new Set<string>(),
    receipts: new Map<string, ReceiptState>(),
    // 다음 호출 결과를 강제로 정함 (없으면 정상 동작)
    nextIssue: [] as SendResult[],
    nextCreate: [] as SendResult[],
    nextSwap: [] as SendResult[],
    swapCalls: [] as { user: string; fromTokenId: bigint; toTokenId: bigint; opId: Hex }[],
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
    async swap(user, fromTokenId, toTokenId, opId) {
      state.swapCalls.push({ user, fromTokenId, toTokenId, opId });
      const forced = state.nextSwap.shift();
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

/** 가짜 REDEEMER (소각). nextRedeem으로 결과를 강제 */
export function fakeRedeemer() {
  const state = {
    used: new Set<string>(),
    receipts: new Map<string, ReceiptState>(),
    nextRedeem: [] as SendResult[],
    calls: [] as { user: string; tokenId: bigint; opId: Hex }[],
    seq: 0,
  };
  const chain: RedeemerChain = {
    redeemerAddress: "0x000000000000000000000000000000000000cafe",
    async redeem(user, tokenId, opId) {
      state.calls.push({ user, tokenId, opId });
      const forced = state.nextRedeem.shift();
      if (forced) return forced;
      if (state.used.has(opId)) return { ok: false, kind: "revert", error: "OperationAlreadyUsed" };
      state.used.add(opId);
      const h = `0x${(0xfff00 + ++state.seq).toString(16).padStart(64, "0")}` as Hex;
      state.receipts.set(h, "success");
      return { ok: true, txHash: h };
    },
    async receipt(txHash) {
      return state.receipts.get(txHash) ?? "pending";
    },
    async isOperationUsed(opId) {
      return state.used.has(opId);
    },
    async redeemerBalance() {
      return 10n ** 17n;
    },
  };
  return { chain, state };
}

export function setup(options: { couponEnabled?: boolean; now?: () => number } = {}) {
  const kicks = { count: 0, redeem: 0 };
  const app = createApp(
    {
      welcomeFootprints: 0,
      claimRateLimit: { windowMs: 60_000, limit: 1000 },
      redeemRateLimit: { windowMs: 60_000, limit: 1000 },
    },
    {
      db: testDb,
      now: options.now ?? (() => NOW),
      couponQueue: options.couponEnabled === false ? undefined : { kick: () => void kicks.count++ },
      redeemQueue: { kick: () => void kicks.redeem++ },
      badgeRules: TEST_BADGE_RULES,
      geocode: null,
    }
  );
  return { app, kicks };
}

let seq = 0;
export async function makeUser(role: Role = "traveler", nickname = "여행자") {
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

export async function earn(userId: number, amount: number) {
  for (let i = 0; i < amount; i++) await testDb.footprintLedger.create({ data: { userId, kind: "earn", amount: 1 } });
}

export async function makeMerchant(status: "pending" | "approved" = "approved") {
  const owner = await makeUser(status === "approved" ? "merchant" : "traveler", "사장님");
  const merchant = await testDb.merchant.create({
    data: { ownerId: owner.id, name: "바다카페", category: "cafe", address: "부산 해운대구 해변로 1", phone: "051-123-4567", status },
  });
  return { owner, merchant };
}

// 온체인 생성까지 끝난(created) 캠페인
export async function liveCampaign(
  fields: {
    tier?: "LIGHT" | "MEAL" | "STAY" | "SPECIAL";
    cost?: number;
    supply?: number;
    condition?: object;
    merchantId?: number;
    endsAt?: number;
    redeemEndsAt?: number;
  } = {}
) {
  const merchant = fields.merchantId ? { id: fields.merchantId } : (await makeMerchant()).merchant;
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
      endsAt: new Date(fields.endsAt ?? NOW + 10 * DAY),
      redeemEndsAt: new Date(fields.redeemEndsAt ?? NOW + 30 * DAY),
      status: "approved",
      chainStatus: "created",
    },
  });
  return testDb.campaign.update({ where: { id: created.id }, data: { tokenId: created.id } });
}

export function claim(app: ReturnType<typeof setup>["app"], cookie: string, campaignId: number, key: string) {
  return request(app).post("/coupons/claim").set("Cookie", cookie).set("Idempotency-Key", key).send({ campaignId });
}

export const run = (chain: CouponChain, nowMs = NOW) =>
  processCouponQueue(testDb, chain, { nowMs, retryDelayMs: 0, receiptTimeoutMs: 1, staleSubmittedMs: 60_000 });


export const runRedeem = (chain: RedeemerChain, nowMs = NOW) =>
  processRedeemQueue(testDb, chain, { nowMs, retryDelayMs: 0, receiptTimeoutMs: 1, staleSubmittedMs: 60_000 });

let keySeq = 0;
/** 발자국을 주고 받기 → 큐까지 돌려 보유 쿠폰 하나 */
export async function ownCoupon(app: ReturnType<typeof setup>["app"], user: { id: number; cookie: string }, campaignId: number, chain: CouponChain) {
  const campaign = await testDb.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  await earn(user.id, campaign.footprintCost);
  const res = await claim(app, user.cookie, campaignId, `own-${++keySeq}-${Date.now()}`);
  if (res.status !== 202) throw new Error(`claim failed ${res.status} ${JSON.stringify(res.body)}`);
  await run(chain);
  return testDb.coupon.findFirstOrThrow({ where: { issueOpId: res.body.op.id } });
}

export { request };
