import { randomUUID } from "node:crypto";
import type { Address, Hex } from "viem";

import type { Db } from "../db.js";
import { Prisma } from "../generated/prisma/client.js";
import type { CouponTier } from "../generated/prisma/client.js";
import { footprintBalance } from "./checkin.js";
import { TIER_INDEX, merchantIdOf, operationIdOf, type CouponChain, type SendResult } from "./couponChain.js";
import { getRegionMastery } from "./passport.js";

/**
 * 쿠폰 받기 (설계 5장 "상태와 멱등성").
 *
 * held ──(시뮬레이션+전송)──▶ submitted ──(영수증)──▶ confirmed
 *   │                            │
 *   └──(최종 실패)──▶ refunded ◀──┘
 *
 * - 홀드는 원장에 쓰지 않고 op 상태(held·submitted)로만 표현. 사용 가능 잔액 = 원장 합계 − 홀드.
 * - 확정: 원장 spend 1행(coupon_op_id unique) + 쿠폰 + 이벤트 + op confirmed를 한 트랜잭션에서.
 * - 환불: op refunded + 캠페인 remaining +1. 원장 기록 없음.
 * - 모든 전이는 이전 상태 조건부 UPDATE, 온체인 claimId(=opId)는 한 번만 쓸 수 있어 다시 보내도 중복 발급 없음.
 */

export type CouponErrorCode =
  | "CAMPAIGN_NOT_FOUND"
  | "CAMPAIGN_NOT_AVAILABLE"
  | "CAMPAIGN_NOT_STARTED"
  | "CAMPAIGN_ENDED"
  | "SOLD_OUT"
  | "CONDITION_NOT_MET"
  | "INSUFFICIENT_FOOTPRINTS"
  | "NO_WALLET"
  | "IDEMPOTENCY_KEY_REUSED"
  | "COUPON_NOT_FOUND"
  | "COUPON_NOT_ACTIVE"
  | "COUPON_LOCKED"
  | "SWAP_PERIOD_ENDED"
  | "SAME_CAMPAIGN"
  | "TIER_MISMATCH";

export class CouponError extends Error {
  constructor(
    readonly status: number,
    readonly code: CouponErrorCode,
    message: string,
    readonly extra: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "CouponError";
  }
}

export type TierCosts = Record<Exclude<CouponTier, "SPECIAL">, number>;

export interface CampaignCondition {
  type: "region_master";
  regionCode: string;
}

export function parseCondition(value: unknown): CampaignCondition | null {
  const v = value as Partial<CampaignCondition> | null;
  return v && v.type === "region_master" && typeof v.regionCode === "string" ? { type: v.type, regionCode: v.regionCode } : null;
}

const OP_SELECT = {
  id: true,
  status: true,
  campaignId: true,
  footprintCost: true,
  txHash: true,
  lastError: true,
  createdAt: true,
  updatedAt: true,
} as const;

export type CouponOpView = Prisma.CouponOpGetPayload<{ select: typeof OP_SELECT }>;

function toView(op: CouponOpView) {
  return {
    id: op.id,
    status: op.status,
    campaignId: op.campaignId,
    footprintCost: op.footprintCost,
    txHash: op.txHash,
    // 사용자에게는 원문 대신 "돌려드렸어요"만 보여 줌
    refunded: op.status === "refunded",
    createdAt: op.createdAt.toISOString(),
    updatedAt: op.updatedAt.toISOString(),
  };
}
export type CouponOpResponse = ReturnType<typeof toView>;

// ── 받을 수 있는지 판정 (쿠폰샵과 받기가 같이 씀) ──

export interface Eligibility {
  ok: boolean;
  reason: CouponErrorCode | null;
}

type CampaignForClaim = {
  id: number;
  status: string;
  chainStatus: string;
  tokenId: Prisma.Decimal | null;
  startsAt: Date;
  endsAt: Date;
  remaining: number;
  footprintCost: number;
  condition: Prisma.JsonValue;
};

export function campaignOpen(campaign: CampaignForClaim, nowMs: number): CouponErrorCode | null {
  if (campaign.status !== "approved" || campaign.chainStatus !== "created" || campaign.tokenId === null) return "CAMPAIGN_NOT_AVAILABLE";
  if (nowMs < campaign.startsAt.getTime()) return "CAMPAIGN_NOT_STARTED";
  if (nowMs >= campaign.endsAt.getTime()) return "CAMPAIGN_ENDED";
  if (campaign.remaining <= 0) return "SOLD_OUT";
  return null;
}

async function conditionMet(db: Db, userId: number, condition: CampaignCondition | null, masterCount: number) {
  if (!condition) return true;
  const mastery = await getRegionMastery(db, userId, masterCount);
  return mastery.some((r) => r.code === condition.regionCode && r.mastered);
}

const MESSAGES: Record<CouponErrorCode, string> = {
  CAMPAIGN_NOT_FOUND: "지금은 없는 쿠폰이에요.",
  CAMPAIGN_NOT_AVAILABLE: "아직 받을 수 없는 쿠폰이에요.",
  CAMPAIGN_NOT_STARTED: "아직 받을 수 있는 기간이 아니에요.",
  CAMPAIGN_ENDED: "받을 수 있는 기간이 끝났어요.",
  SOLD_OUT: "남은 쿠폰이 없어요.",
  CONDITION_NOT_MET: "받을 수 있는 조건을 아직 채우지 못했어요.",
  INSUFFICIENT_FOOTPRINTS: "발자국이 모자라요. 도장을 더 찍고 와 주세요.",
  NO_WALLET: "계정 준비가 끝나지 않았어요. 다시 로그인해 주세요.",
  IDEMPOTENCY_KEY_REUSED: "이미 다른 쿠폰 요청에 쓴 키예요. 새로 시도해 주세요.",
  COUPON_NOT_FOUND: "내 쿠폰함에 없는 쿠폰이에요.",
  COUPON_NOT_ACTIVE: "이미 쓰거나 바꿨거나 사용 기간이 끝난 쿠폰이에요.",
  COUPON_LOCKED: "이 쿠폰은 바꾸는 중이에요. 끝난 뒤에 다시 시도해 주세요.",
  SWAP_PERIOD_ENDED: "받기 기간이 끝난 쿠폰은 바꿀 수 없어요. 사용 마감 전까지 그대로 쓸 수 있어요.",
  SAME_CAMPAIGN: "같은 쿠폰으로는 바꿀 수 없어요.",
  TIER_MISMATCH: "같은 등급의 쿠폰으로만 바꿀 수 있어요.",
};

const STATUS: Record<CouponErrorCode, number> = {
  CAMPAIGN_NOT_FOUND: 404,
  CAMPAIGN_NOT_AVAILABLE: 409,
  CAMPAIGN_NOT_STARTED: 409,
  CAMPAIGN_ENDED: 409,
  SOLD_OUT: 409,
  CONDITION_NOT_MET: 403,
  INSUFFICIENT_FOOTPRINTS: 409,
  NO_WALLET: 409,
  IDEMPOTENCY_KEY_REUSED: 409,
  COUPON_NOT_FOUND: 404,
  COUPON_NOT_ACTIVE: 409,
  COUPON_LOCKED: 409,
  SWAP_PERIOD_ENDED: 409,
  SAME_CAMPAIGN: 400,
  TIER_MISMATCH: 409,
};

export function couponError(code: CouponErrorCode, extra: Record<string, unknown> = {}) {
  return new CouponError(STATUS[code], code, MESSAGES[code], extra);
}

// ── 받기 요청 ──

/**
 * 받기 요청: 사용자 행 락 안에서 잔액 확인 → 수량 예약 → op(held) 생성. 원장은 건드리지 않음.
 * 같은 (사용자, 멱등 키)면 기존 op를 그대로 돌려줌.
 */
export async function claimCoupon(
  db: Db,
  input: { userId: number; campaignId: number; idempotencyKey: string; nowMs: number; masterCount: number }
): Promise<{ op: CouponOpResponse; created: boolean }> {
  const existing = await db.couponOp.findUnique({
    where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } },
    select: OP_SELECT,
  });
  if (existing) {
    if (existing.campaignId !== input.campaignId) throw couponError("IDEMPOTENCY_KEY_REUSED");
    return { op: toView(existing), created: false };
  }

  const campaign = await db.campaign.findUnique({ where: { id: input.campaignId } });
  if (!campaign) throw couponError("CAMPAIGN_NOT_FOUND");
  const closed = campaignOpen(campaign, input.nowMs);
  if (closed) throw couponError(closed);
  if (!(await conditionMet(db, input.userId, parseCondition(campaign.condition), input.masterCount))) {
    throw couponError("CONDITION_NOT_MET");
  }

  try {
    const op = await db.$transaction(async (tx) => {
      // 사용자 단위 락: 동시 요청에도 홀드가 잔액을 넘지 않음
      const [user] = await tx.$queryRaw<{ wallet_address: string | null }[]>`
        SELECT wallet_address FROM users WHERE id = ${input.userId} FOR UPDATE`;
      if (!user?.wallet_address) throw couponError("NO_WALLET");

      const again = await tx.couponOp.findUnique({
        where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } },
        select: OP_SELECT,
      });
      if (again) return again;

      const available = await footprintBalance(tx, input.userId);
      if (available < campaign.footprintCost) {
        throw couponError("INSUFFICIENT_FOOTPRINTS", { need: campaign.footprintCost, available });
      }
      // 수량 예약 (실패하면 환불 때 되돌림)
      const reserved = await tx.campaign.updateMany({
        where: { id: campaign.id, remaining: { gt: 0 } },
        data: { remaining: { decrement: 1 } },
      });
      if (reserved.count === 0) throw couponError("SOLD_OUT");

      return tx.couponOp.create({
        data: {
          userId: input.userId,
          kind: "claim",
          status: "held",
          idempotencyKey: input.idempotencyKey,
          opId: operationIdOf(randomUUID()),
          campaignId: campaign.id,
          footprintCost: campaign.footprintCost,
          createdAt: new Date(input.nowMs),
        },
        select: OP_SELECT,
      });
    });
    return { op: toView(op), created: true };
  } catch (error) {
    // 같은 키 동시 요청: unique 위반이면 먼저 만든 op를 돌려줌
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const op = await db.couponOp.findUniqueOrThrow({
        where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } },
        select: OP_SELECT,
      });
      return { op: toView(op), created: false };
    }
    throw error;
  }
}

export async function getCouponOp(db: Db, userId: number, id: number) {
  const op = await db.couponOp.findFirst({ where: { id, userId }, select: OP_SELECT });
  return op ? toView(op) : null;
}

// ── 확정·환불 (조건부 전이, 두 번 불러도 한 번만) ──

/** 받기 확정: op confirmed + 원장 spend 1행 + 쿠폰 + 이벤트. 이미 끝난 op면 false */
export async function confirmClaim(db: Db, opId: number, txHash: string | null, nowMs: number): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const op = await tx.couponOp.findUniqueOrThrow({ where: { id: opId } });
    const moved = await tx.couponOp.updateMany({
      where: { id: opId, kind: "claim", status: { in: ["held", "submitted"] } },
      data: { status: "confirmed", txHash: txHash ?? op.txHash, lastError: null, nextAttemptAt: null },
    });
    if (moved.count === 0) return false;
    const hash = txHash ?? op.txHash;
    await tx.footprintLedger.create({
      data: { userId: op.userId, kind: "spend", amount: -op.footprintCost, couponOpId: op.id, createdAt: new Date(nowMs) },
    });
    await tx.coupon.create({
      data: { userId: op.userId, campaignId: op.campaignId, issueOpId: op.id, txHash: hash, createdAt: new Date(nowMs) },
    });
    await tx.couponEvent.create({
      data: { userId: op.userId, campaignId: op.campaignId, kind: "claim", couponOpId: op.id, txHash: hash },
    });
    return true;
  });
}

/** 환불: op refunded + 캠페인 수량 되돌림. 원장 기록 없음(홀드가 풀리면 잔액이 돌아옴). 이미 끝난 op면 false */
export async function refundClaim(db: Db, opId: number, reason: string): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const moved = await tx.couponOp.updateMany({
      where: { id: opId, kind: "claim", status: { in: ["held", "submitted"] } },
      data: { status: "refunded", lastError: reason.slice(0, 300), nextAttemptAt: null },
    });
    if (moved.count === 0) return false;
    const op = await tx.couponOp.findUniqueOrThrow({ where: { id: opId }, select: { campaignId: true } });
    await tx.campaign.update({ where: { id: op.campaignId }, data: { remaining: { increment: 1 } } });
    return true;
  });
}

// ── 바꾸기 (운영자 교환, 같은 등급) ──

/**
 * 바꾸기 요청: 사용자 락 안에서 쿠폰·캠페인 검사 → 바꿀 캠페인 재고 예약 → op(swap, held) → 쿠폰 잠금.
 * 발자국은 바뀌지 않음. 같은 (사용자, 멱등 키)면 기존 op.
 */
export async function requestSwap(
  db: Db,
  input: { userId: number; couponId: number; toCampaignId: number; idempotencyKey: string; nowMs: number; masterCount: number }
): Promise<{ op: CouponOpResponse; created: boolean }> {
  const existing = await db.couponOp.findUnique({
    where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } },
    select: { ...OP_SELECT, kind: true, couponId: true },
  });
  if (existing) {
    if (existing.kind !== "swap" || existing.couponId !== input.couponId || existing.campaignId !== input.toCampaignId) {
      throw couponError("IDEMPOTENCY_KEY_REUSED");
    }
    return { op: toView(existing), created: false };
  }

  const check = await swapCheck(db, input.userId, input.couponId, input.toCampaignId, input.nowMs, input.masterCount);
  if (check.error) throw couponError(check.error);
  const { coupon } = check;

  try {
    const op = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`;
      const again = await tx.couponOp.findUnique({
        where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } },
        select: OP_SELECT,
      });
      if (again) return again;
      const reserved = await tx.campaign.updateMany({
        where: { id: input.toCampaignId, remaining: { gt: 0 } },
        data: { remaining: { decrement: 1 } },
      });
      if (reserved.count === 0) throw couponError("SOLD_OUT");
      const created = await tx.couponOp.create({
        data: {
          userId: input.userId,
          kind: "swap",
          status: "held",
          idempotencyKey: input.idempotencyKey,
          opId: operationIdOf(randomUUID()),
          campaignId: input.toCampaignId,
          fromCampaignId: coupon.campaignId,
          couponId: coupon.id,
          footprintCost: 0,
          createdAt: new Date(input.nowMs),
        },
        select: OP_SELECT,
      });
      // 잠금: 다른 바꾸기·쓰기가 먼저 잡았으면 전체 롤백
      const locked = await tx.coupon.updateMany({
        where: { id: coupon.id, userId: input.userId, status: "active", lockOpId: null },
        data: { lockOpId: created.id },
      });
      if (locked.count === 0) throw couponError("COUPON_LOCKED");
      return created;
    });
    return { op: toView(op), created: true };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const op = await db.couponOp.findUniqueOrThrow({
        where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } },
        select: OP_SELECT,
      });
      return { op: toView(op), created: false };
    }
    throw error;
  }
}

type CouponWithCampaign = Prisma.CouponGetPayload<{ include: { campaign: true } }>;

/** 바꿀 수 있는 쿠폰인지 (원래 캠페인 기준). 안 되면 이유 */
export function couponSwappable(coupon: CouponWithCampaign, nowMs: number): CouponErrorCode | null {
  if (coupon.status !== "active" || coupon.campaign.redeemEndsAt.getTime() <= nowMs) return "COUPON_NOT_ACTIVE";
  if (coupon.lockOpId !== null) return "COUPON_LOCKED";
  // 컨트랙트 규칙: 원래 캠페인도 발급 기간 안이어야 바꿀 수 있음
  if (nowMs < coupon.campaign.startsAt.getTime() || nowMs >= coupon.campaign.endsAt.getTime()) return "SWAP_PERIOD_ENDED";
  return null;
}

async function swapCheck(db: Db, userId: number, couponId: number, toCampaignId: number, nowMs: number, masterCount: number) {
  const coupon = await db.coupon.findFirst({ where: { id: couponId, userId }, include: { campaign: true } });
  if (!coupon) return { error: "COUPON_NOT_FOUND" as const };
  const notSwappable = couponSwappable(coupon, nowMs);
  if (notSwappable) return { error: notSwappable };
  if (toCampaignId === coupon.campaignId) return { error: "SAME_CAMPAIGN" as const };
  const target = await db.campaign.findUnique({ where: { id: toCampaignId } });
  if (!target) return { error: "CAMPAIGN_NOT_FOUND" as const };
  if (target.tier !== coupon.campaign.tier) return { error: "TIER_MISMATCH" as const };
  const closed = campaignOpen(target, nowMs);
  if (closed) return { error: closed };
  if (!(await conditionMet(db, userId, parseCondition(target.condition), masterCount))) return { error: "CONDITION_NOT_MET" as const };
  return { error: null, coupon };
}

/** 바꿀 후보: 같은 등급, 다른 캠페인, 받기 가능, 발급 기간 안, 재고 있음, 조건 충족 */
export async function swapOptions(db: Db, userId: number, couponId: number, nowMs: number, masterCount: number) {
  const coupon = await db.coupon.findFirst({ where: { id: couponId, userId }, include: { campaign: true } });
  if (!coupon) throw couponError("COUPON_NOT_FOUND");
  const reason = couponSwappable(coupon, nowMs);
  if (reason) return { reason, campaigns: [] };
  const now = new Date(nowMs);
  const rows = await db.campaign.findMany({
    where: {
      id: { not: coupon.campaignId },
      tier: coupon.campaign.tier,
      status: "approved",
      chainStatus: "created",
      startsAt: { lte: now },
      endsAt: { gt: now },
      remaining: { gt: 0 },
    },
    orderBy: { id: "desc" },
    include: { merchant: { select: { name: true, category: true } } },
  });
  const mastery = rows.some((r) => r.condition) ? await getRegionMastery(db, userId, masterCount) : [];
  return {
    reason: null,
    campaigns: rows
      .filter((r) => {
        const c = parseCondition(r.condition);
        return !c || mastery.some((m) => m.code === c.regionCode && m.mastered);
      })
      .map((r) => ({
        id: r.id,
        title: r.title,
        benefit: r.benefit,
        tier: r.tier,
        merchant: r.merchant,
        remaining: r.remaining,
        redeemEndsAt: r.redeemEndsAt.toISOString(),
      })),
  };
}

/** 바꾸기 확정: 원래 쿠폰 swapped + 잠금 해제, 새 쿠폰 생성, 원래 캠페인 재고 반환 (컨트랙트 swappedOut과 같음) */
export async function confirmSwap(db: Db, opId: number, txHash: string | null, nowMs: number): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const op = await tx.couponOp.findUniqueOrThrow({ where: { id: opId } });
    const moved = await tx.couponOp.updateMany({
      where: { id: opId, kind: "swap", status: { in: ["held", "submitted"] } },
      data: { status: "confirmed", txHash: txHash ?? op.txHash, lastError: null, nextAttemptAt: null },
    });
    if (moved.count === 0) return false;
    const hash = txHash ?? op.txHash;
    await tx.coupon.update({ where: { id: op.couponId! }, data: { status: "swapped", lockOpId: null } });
    await tx.coupon.create({
      data: { userId: op.userId, campaignId: op.campaignId, issueOpId: op.id, txHash: hash, createdAt: new Date(nowMs) },
    });
    await tx.campaign.update({ where: { id: op.fromCampaignId! }, data: { remaining: { increment: 1 } } });
    await tx.couponEvent.create({ data: { userId: op.userId, campaignId: op.campaignId, kind: "swap", couponOpId: op.id, txHash: hash } });
    return true;
  });
}

/** 바꾸기 실패: 잠금 해제(원래 쿠폰 그대로), 바꿀 캠페인 재고 되돌림 */
export async function refundSwap(db: Db, opId: number, reason: string): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const moved = await tx.couponOp.updateMany({
      where: { id: opId, kind: "swap", status: { in: ["held", "submitted"] } },
      data: { status: "refunded", lastError: reason.slice(0, 300), nextAttemptAt: null },
    });
    if (moved.count === 0) return false;
    const op = await tx.couponOp.findUniqueOrThrow({ where: { id: opId } });
    await tx.coupon.updateMany({ where: { id: op.couponId!, lockOpId: op.id }, data: { lockOpId: null } });
    await tx.campaign.update({ where: { id: op.campaignId }, data: { remaining: { increment: 1 } } });
    return true;
  });
}

// ── MINTER 큐 ──

export interface QueueOptions {
  nowMs: number;
  // 네트워크 오류 재시도 최대 횟수
  maxAttempts?: number;
  // 재시도 기본 간격(지수 증가)
  retryDelayMs?: number;
  // 전송 뒤 영수증을 기다리는 시간
  receiptTimeoutMs?: number;
  // submitted인데 영수증도 온체인 사용 기록도 없는 채로 이만큼 지나면 다시 보냄 (같은 opId라 중복 발급 없음)
  staleSubmittedMs?: number;
}

export interface QueueSummary {
  campaignsCreated: number;
  campaignsFailed: number;
  confirmed: number;
  refunded: number;
  retried: number;
}

// 다시 보내도 결과가 같은 거부: 환불
const FINAL_ISSUE_ERRORS = new Set([
  "SoldOut",
  "CampaignInactive",
  "CampaignNotStarted",
  "CampaignExpired",
  "CampaignNotFound",
  "InvalidAddress",
  "EnforcedPause",
  "AccessControlUnauthorizedAccount",
]);

/**
 * 큐 한 바퀴: 온체인 캠페인 생성 → 쿠폰 발급 순으로, 한 번에 한 트랜잭션씩 (MINTER nonce 충돌 없음).
 * 서버 시작 때 부르면 held·submitted를 다시 맞추는 재조정이 됨.
 */
export async function processCouponQueue(db: Db, chain: CouponChain, options: QueueOptions): Promise<QueueSummary> {
  const {
    nowMs,
    maxAttempts = 3,
    retryDelayMs = 30_000,
    receiptTimeoutMs = 60_000,
    staleSubmittedMs = 10 * 60_000,
  } = options;
  const summary: QueueSummary = { campaignsCreated: 0, campaignsFailed: 0, confirmed: 0, refunded: 0, retried: 0 };
  const now = new Date(nowMs);
  const backoff = (attempts: number) => new Date(nowMs + retryDelayMs * 2 ** Math.max(0, attempts - 1));

  // 1. 캠페인 생성
  const campaigns = await db.campaign.findMany({
    where: {
      status: "approved",
      chainStatus: { in: ["queued", "submitted"] },
      OR: [{ nextChainAttemptAt: null }, { nextChainAttemptAt: { lte: now } }],
    },
    orderBy: { id: "asc" },
  });
  for (const c of campaigns) {
    const tokenId = BigInt(c.tokenId!.toString());
    const created = async () => {
      await db.campaign.updateMany({
        where: { id: c.id, chainStatus: { in: ["queued", "submitted"] } },
        data: { chainStatus: "created", chainError: null, nextChainAttemptAt: null },
      });
      summary.campaignsCreated += 1;
    };
    if (c.chainStatus === "submitted" && c.createTxHash) {
      const state = await chain.receipt(c.createTxHash as Hex, receiptTimeoutMs);
      if (state === "success" || (await chain.campaignExists(tokenId))) {
        await created();
        continue;
      }
      if (state === "pending" && nowMs - c.updatedAt.getTime() < staleSubmittedMs) continue;
    }
    const result = await chain.createCampaign({
      tokenId,
      merchantId: merchantIdOf(c.merchantId),
      tier: TIER_INDEX[c.tier],
      maxSupply: c.totalSupply,
      startsAt: Math.floor(c.startsAt.getTime() / 1000),
      endsAt: Math.floor(c.endsAt.getTime() / 1000),
      redeemEndsAt: Math.floor(c.redeemEndsAt.getTime() / 1000),
    });
    if (result.ok) {
      await db.campaign.update({
        where: { id: c.id },
        data: { chainStatus: "submitted", createTxHash: result.txHash, chainAttempts: { increment: 1 } },
      });
      const state = await chain.receipt(result.txHash, receiptTimeoutMs);
      if (state === "success") await created();
      else if (state === "reverted" && !(await chain.campaignExists(tokenId))) {
        await db.campaign.update({ where: { id: c.id }, data: { chainStatus: "failed", chainError: "reverted" } });
        summary.campaignsFailed += 1;
      }
    } else if (result.kind === "revert" && result.error === "CampaignExists") {
      // 재시도 중 이미 만들어짐: 이미 처리됨
      await created();
    } else if (result.kind === "revert") {
      await db.campaign.update({ where: { id: c.id }, data: { chainStatus: "failed", chainError: result.error } });
      summary.campaignsFailed += 1;
    } else {
      const attempts = c.chainAttempts + 1;
      const failed = attempts >= maxAttempts;
      await db.campaign.update({
        where: { id: c.id },
        data: {
          chainStatus: failed ? "failed" : "queued",
          chainAttempts: attempts,
          chainError: result.message,
          nextChainAttemptAt: failed ? null : backoff(attempts),
        },
      });
      if (failed) summary.campaignsFailed += 1;
      else summary.retried += 1;
    }
  }

  // 2. 쿠폰 발급·바꾸기 (같은 MINTER 지갑이라 한 줄로)
  const ops = await db.couponOp.findMany({
    where: {
      kind: { in: ["claim", "swap"] },
      status: { in: ["held", "submitted"] },
      OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
    },
    orderBy: { id: "asc" },
    include: { user: { select: { walletAddress: true } }, campaign: { select: { tokenId: true } } },
  });
  for (const op of ops) {
    const opId = op.opId as Hex;
    const isSwap = op.kind === "swap";
    const confirm = async (txHash: string | null) => {
      if (await (isSwap ? confirmSwap : confirmClaim)(db, op.id, txHash, nowMs)) summary.confirmed += 1;
    };
    const refund = async (reason: string) => {
      if (await (isSwap ? refundSwap : refundClaim)(db, op.id, reason)) summary.refunded += 1;
    };

    // 이미 보낸 작업: 영수증부터
    if (op.status === "submitted" && op.txHash) {
      const state = await chain.receipt(op.txHash as Hex, receiptTimeoutMs);
      if (state === "success") {
        await confirm(op.txHash);
        continue;
      }
      if (await chain.isOperationUsed(opId)) {
        await confirm(op.txHash);
        continue;
      }
      if (state === "reverted") {
        await refund("reverted");
        continue;
      }
      // 아직 없음: 오래되면 같은 opId로 다시 보냄
      if (nowMs - op.updatedAt.getTime() < staleSubmittedMs) continue;
    }

    if (!op.user.walletAddress || op.campaign.tokenId === null || (isSwap && op.fromCampaignId === null)) {
      await refund("no wallet or token");
      continue;
    }
    const wallet = op.user.walletAddress as Address;
    const tokenId = BigInt(op.campaign.tokenId.toString());
    // 토큰 ID = 캠페인 id
    const result: SendResult = isSwap
      ? await chain.swap(wallet, BigInt(op.fromCampaignId!), tokenId, opId)
      : await chain.issue(wallet, tokenId, opId);
    if (result.ok) {
      const moved = await db.couponOp.updateMany({
        where: { id: op.id, status: { in: ["held", "submitted"] } },
        data: { status: "submitted", txHash: result.txHash, attempts: { increment: 1 }, lastError: null },
      });
      if (moved.count === 0) continue;
      const state = await chain.receipt(result.txHash, receiptTimeoutMs);
      if (state === "success") await confirm(result.txHash);
      else if (state === "reverted") {
        if (await chain.isOperationUsed(opId)) await confirm(result.txHash);
        else await refund("reverted");
      }
      // pending이면 다음 바퀴에서 영수증 확인
    } else if (result.kind === "revert" && result.error === "OperationAlreadyUsed") {
      // 앞선 시도가 이미 발급함: 성공
      await confirm(null);
    } else if (result.kind === "revert") {
      await refund(FINAL_ISSUE_ERRORS.has(result.error) ? result.error : `revert ${result.error}`);
    } else {
      const attempts = op.attempts + 1;
      if (attempts >= maxAttempts) {
        await refund(`network: ${result.message}`);
      } else {
        await db.couponOp.updateMany({
          where: { id: op.id, status: { in: ["held", "submitted"] } },
          data: { attempts, lastError: result.message, nextAttemptAt: backoff(attempts) },
        });
        summary.retried += 1;
      }
    }
  }
  return summary;
}

/** 서버에서 큐를 계속 돌림 (한 번에 한 바퀴만). kick()으로 바로 한 바퀴 더 */
export function startCouponQueue(db: Db, chain: CouponChain, intervalMs = 15_000, now: () => number = Date.now) {
  let running = false;
  let again = false;
  const tick = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        const s = await processCouponQueue(db, chain, { nowMs: now() });
        const total = s.campaignsCreated + s.campaignsFailed + s.confirmed + s.refunded + s.retried;
        if (total > 0) {
          console.log(
            `[coupon-queue] 캠페인 생성 ${s.campaignsCreated}, 생성 실패 ${s.campaignsFailed}, 발급 ${s.confirmed}, 환불 ${s.refunded}, 다시 시도 ${s.retried}`
          );
        }
      } while (again);
    } catch (error) {
      console.error("[coupon-queue] 실행 실패:", (error as Error)?.message ?? error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  void tick(); // 시작 때 재조정
  return { kick: () => void tick(), stop: () => clearInterval(timer) };
}

// ── 캠페인 ──

export function costFor(tier: CouponTier, costs: TierCosts, specialCost: number | null): number {
  return tier === "SPECIAL" ? specialCost ?? 0 : costs[tier];
}
