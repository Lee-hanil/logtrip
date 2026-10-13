import { createHash, randomBytes, randomUUID } from "node:crypto";
import { couponError } from "./coupons.js";
import { operationIdOf } from "./couponChain.js";
/**
 * 쿠폰 사용 (설계 5장 "쓰기"): 손님이 1분짜리 QR 토큰을 받고 → 가게가 스캔 → 서버가 바로 "사용 완료"
 * → 온체인 소각은 REDEEMER 큐가 뒤에서. 이미 실제로 쓴 쿠폰이라 소각이 실패해도 보유로 되돌리지 않음.
 */
export const REDEEM_MAX_ATTEMPTS = 10;
const REDEEM_ERRORS = {
    TOKEN_INVALID: [404, "알 수 없는 QR이에요. 손님에게 쿠폰함에서 QR을 새로 받아 달라고 해 주세요."],
    WRONG_MERCHANT: [403, "우리 가게 쿠폰이 아니에요."],
    TOKEN_REVOKED: [410, "새 QR이 발급돼 쓸 수 없는 QR이에요. 손님 화면의 최신 QR을 스캔해 주세요."],
    TOKEN_USED: [409, "이미 사용 처리한 QR이에요."],
    TOKEN_EXPIRED: [410, "QR 유효 시간이 지났어요. 손님에게 QR을 새로 받아 달라고 해 주세요."],
    COUPON_NOT_ACTIVE: [409, "이미 쓰거나 바꾼 쿠폰이에요."],
    REDEEM_PERIOD_ENDED: [410, "사용 기간이 끝난 쿠폰이에요."],
};
export class RedeemError extends Error {
    code;
    status;
    constructor(code) {
        super(REDEEM_ERRORS[code][1]);
        this.code = code;
        this.status = REDEEM_ERRORS[code][0];
        this.name = "RedeemError";
    }
}
export function hashRedeemToken(token) {
    return createHash("sha256").update(token.trim()).digest("hex");
}
/**
 * QR 토큰 발급: 256비트 랜덤, DB에는 해시만. 같은 쿠폰의 이전 토큰은 모두 무효(revoked).
 * 본인 쿠폰, 보유 중, 바꾸는 중 아님, 사용 마감 전이어야 함.
 */
export async function issueRedeemToken(db, input) {
    const coupon = await db.coupon.findFirst({ where: { id: input.couponId, userId: input.userId }, include: { campaign: true } });
    if (!coupon)
        throw couponError("COUPON_NOT_FOUND");
    if (coupon.status !== "active")
        throw couponError("COUPON_NOT_ACTIVE");
    if (coupon.lockOpId !== null)
        throw couponError("COUPON_LOCKED");
    if (coupon.campaign.redeemEndsAt.getTime() <= input.nowMs)
        throw couponError("COUPON_NOT_ACTIVE");
    const token = randomBytes(32).toString("base64url");
    const now = new Date(input.nowMs);
    const expiresAt = new Date(input.nowMs + input.ttlMs);
    await db.$transaction([
        db.redeemToken.updateMany({ where: { couponId: coupon.id, usedAt: null, revokedAt: null }, data: { revokedAt: now } }),
        db.redeemToken.create({
            data: { userId: input.userId, couponId: coupon.id, tokenHash: hashRedeemToken(token), expiresAt, createdAt: now },
        }),
    ]);
    return { token, expiresAt: expiresAt.toISOString() };
}
/**
 * 가게 스캔. 검사 순서: TOKEN_INVALID → WRONG_MERCHANT (다른 가게에는 토큰·쿠폰 상태를 알려주지 않음)
 * → TOKEN_REVOKED → TOKEN_USED → TOKEN_EXPIRED → COUPON_NOT_ACTIVE → REDEEM_PERIOD_ENDED.
 * 통과하면 한 트랜잭션에서 토큰 사용 + 쿠폰 redeemed + redeem op(held). 둘 중 하나라도 0행이면 전체 롤백.
 */
export async function redeemWithToken(db, input) {
    const tokenHash = hashRedeemToken(input.token);
    const found = await db.redeemToken.findUnique({ where: { tokenHash }, include: { coupon: { include: { campaign: true } } } });
    if (!found)
        throw new RedeemError("TOKEN_INVALID");
    if (found.coupon.campaign.merchantId !== input.merchantId)
        throw new RedeemError("WRONG_MERCHANT");
    const check = (t) => {
        if (t.revokedAt)
            return "TOKEN_REVOKED";
        if (t.usedAt)
            return "TOKEN_USED";
        if (t.expiresAt.getTime() <= input.nowMs)
            return "TOKEN_EXPIRED";
        return null;
    };
    const tokenProblem = check(found);
    if (tokenProblem)
        throw new RedeemError(tokenProblem);
    const { coupon } = found;
    if (coupon.status !== "active" || coupon.lockOpId !== null)
        throw new RedeemError("COUPON_NOT_ACTIVE");
    if (coupon.campaign.redeemEndsAt.getTime() <= input.nowMs)
        throw new RedeemError("REDEEM_PERIOD_ENDED");
    const now = new Date(input.nowMs);
    await db.$transaction(async (tx) => {
        const used = await tx.redeemToken.updateMany({
            where: { id: found.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
            data: { usedAt: now, usedByMerchantId: input.merchantId },
        });
        if (used.count === 0) {
            // 동시에 스캔한 다른 요청이 먼저 처리
            const latest = await tx.redeemToken.findUniqueOrThrow({ where: { id: found.id } });
            throw new RedeemError(check(latest) ?? "TOKEN_USED");
        }
        const redeemed = await tx.coupon.updateMany({
            where: { id: coupon.id, status: "active", lockOpId: null },
            data: { status: "redeemed", redeemedAt: now },
        });
        // 바꾸는 중이거나 이미 쓴 쿠폰: 토큰 사용 처리까지 함께 롤백
        if (redeemed.count === 0)
            throw new RedeemError("COUPON_NOT_ACTIVE");
        await tx.couponOp.create({
            data: {
                userId: coupon.userId,
                kind: "redeem",
                status: "held",
                // 쿠폰당 사용 작업은 하나
                idempotencyKey: `redeem:${coupon.id}`,
                opId: operationIdOf(randomUUID()),
                campaignId: coupon.campaignId,
                couponId: coupon.id,
                footprintCost: 0,
                createdAt: now,
            },
        });
    });
    return {
        couponId: coupon.id,
        title: coupon.campaign.title,
        benefit: coupon.campaign.benefit,
        redeemedAt: now.toISOString(),
    };
}
// ── REDEEMER 큐 ──
async function confirmRedeem(db, opId, txHash) {
    return db.$transaction(async (tx) => {
        const op = await tx.couponOp.findUniqueOrThrow({ where: { id: opId } });
        const moved = await tx.couponOp.updateMany({
            where: { id: opId, kind: "redeem", status: { in: ["held", "submitted", "failed"] } },
            data: { status: "confirmed", txHash: txHash ?? op.txHash, lastError: null, nextAttemptAt: null },
        });
        if (moved.count === 0)
            return false;
        await tx.couponEvent.create({
            data: { userId: op.userId, campaignId: op.campaignId, kind: "redeem", couponOpId: op.id, txHash: txHash ?? op.txHash },
        });
        return true;
    });
}
/** 소각을 포기: 운영자 확인 대상. 쿠폰은 redeemed 그대로 */
async function failRedeem(db, opId, reason) {
    const moved = await db.couponOp.updateMany({
        where: { id: opId, kind: "redeem", status: { in: ["held", "submitted"] } },
        data: { status: "failed", lastError: reason.slice(0, 300), nextAttemptAt: null },
    });
    return moved.count > 0;
}
/** 운영자 다시 시도: failed → held (시도 횟수 초기화) */
export async function retryRedemption(db, opId) {
    const moved = await db.couponOp.updateMany({
        where: { id: opId, kind: "redeem", status: "failed" },
        data: { status: "held", attempts: 0, lastError: null, nextAttemptAt: null },
    });
    return moved.count > 0;
}
/** REDEEMER 큐 한 바퀴 (MINTER와 다른 지갑이라 따로 돎). 서버 시작 때 부르면 재조정 */
export async function processRedeemQueue(db, chain, options) {
    const { nowMs, maxAttempts = REDEEM_MAX_ATTEMPTS, retryDelayMs = 30_000, receiptTimeoutMs = 60_000, staleSubmittedMs = 10 * 60_000 } = options;
    const summary = { confirmed: 0, failed: 0, retried: 0 };
    const now = new Date(nowMs);
    const ops = await db.couponOp.findMany({
        where: { kind: "redeem", status: { in: ["held", "submitted"] }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
        orderBy: { id: "asc" },
        include: { user: { select: { walletAddress: true } } },
    });
    for (const op of ops) {
        const opId = op.opId;
        const confirm = async (txHash) => {
            if (await confirmRedeem(db, op.id, txHash))
                summary.confirmed += 1;
        };
        const fail = async (reason) => {
            if (await failRedeem(db, op.id, reason))
                summary.failed += 1;
        };
        if (op.status === "submitted" && op.txHash) {
            const state = await chain.receipt(op.txHash, receiptTimeoutMs);
            if (state === "success" || (await chain.isOperationUsed(opId))) {
                await confirm(op.txHash);
                continue;
            }
            if (state === "reverted") {
                await fail("reverted");
                continue;
            }
            if (nowMs - op.updatedAt.getTime() < staleSubmittedMs)
                continue;
        }
        if (!op.user.walletAddress) {
            await fail("no wallet");
            continue;
        }
        // 토큰 ID = 캠페인 id
        const result = await chain.redeem(op.user.walletAddress, BigInt(op.campaignId), opId);
        if (result.ok) {
            const moved = await db.couponOp.updateMany({
                where: { id: op.id, status: { in: ["held", "submitted"] } },
                data: { status: "submitted", txHash: result.txHash, attempts: { increment: 1 }, lastError: null },
            });
            if (moved.count === 0)
                continue;
            const state = await chain.receipt(result.txHash, receiptTimeoutMs);
            if (state === "success")
                await confirm(result.txHash);
            else if (state === "reverted") {
                if (await chain.isOperationUsed(opId))
                    await confirm(result.txHash);
                else
                    await fail("reverted");
            }
        }
        else if (result.kind === "revert" && result.error === "OperationAlreadyUsed") {
            await confirm(null);
        }
        else if (result.kind === "revert") {
            // RedeemPeriodEnded, NoCoupon … 다시 보내도 같은 결과
            await fail(result.error);
        }
        else {
            const attempts = op.attempts + 1;
            if (attempts >= maxAttempts) {
                await fail(`network: ${result.message}`);
            }
            else {
                await db.couponOp.updateMany({
                    where: { id: op.id, status: { in: ["held", "submitted"] } },
                    data: { attempts, lastError: result.message, nextAttemptAt: new Date(nowMs + retryDelayMs * 2 ** (attempts - 1)) },
                });
                summary.retried += 1;
            }
        }
    }
    return summary;
}
export function startRedeemQueue(db, chain, intervalMs = 15_000, now = Date.now) {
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
                const s = await processRedeemQueue(db, chain, { nowMs: now() });
                if (s.confirmed + s.failed + s.retried > 0) {
                    console.log(`[redeem-queue] 소각 ${s.confirmed}, 실패(운영자 확인) ${s.failed}, 다시 시도 ${s.retried}`);
                }
            } while (again);
        }
        catch (error) {
            console.error("[redeem-queue] 실행 실패:", error?.message ?? error);
        }
        finally {
            running = false;
        }
    };
    const timer = setInterval(() => void tick(), intervalMs);
    timer.unref();
    void tick();
    return { kick: () => void tick(), stop: () => clearInterval(timer) };
}
