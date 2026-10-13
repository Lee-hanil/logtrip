import { Router } from "express";
import rateLimit from "express-rate-limit";
import { getUser, requireAuth, requireJson } from "../middleware/auth.js";
import { footprintBalance } from "../services/checkin.js";
import { CouponError, campaignOpen, claimCoupon, couponSwappable, getCouponOp, parseCondition, requestSwap, swapOptions } from "../services/coupons.js";
import { issueRedeemToken } from "../services/couponRedeem.js";
import { getRegionMastery } from "../services/passport.js";
function wrap(handler) {
    return (req, res, next) => {
        handler(req, res).catch(next);
    };
}
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,100}$/;
// 쿠폰함의 "발자국을 돌려드렸어요" 안내를 보여 주는 기간
const REFUND_NOTICE_MS = 14 * 24 * 60 * 60 * 1000;
function formatWindow(ms) {
    return ms >= 60_000 ? `${Math.ceil(ms / 60_000)}분` : `${Math.ceil(ms / 1000)}초`;
}
/**
 * 쿠폰샵과 쿠폰함. 받기는 coupon_ops에 held로 남기고 큐(MINTER)가 발급함.
 * couponEnabled=false(RPC·MINTER 키·컨트랙트 정보 없음)면 받기는 503, 목록은 그대로.
 */
export function createCouponRouter({ db, now, masterCount, couponEnabled, kickQueue, claimRateLimit, redeemTokenTtlMs, }) {
    const router = Router();
    const requireDb = (_req, res, next) => {
        if (!db) {
            res.status(503).json({ error: "DB가 연결되지 않았어요. 백엔드 .env에 DATABASE_URL을 넣고 다시 시작하세요." });
            return;
        }
        next();
    };
    const claimLimiter = rateLimit({
        windowMs: claimRateLimit.windowMs,
        limit: claimRateLimit.limit,
        standardHeaders: "draft-7",
        legacyHeaders: false,
        keyGenerator: (_req, res) => `user:${getUser(res).id}`,
        message: { code: "RATE_LIMITED", error: `쿠폰 받기를 너무 자주 눌렀어요. ${formatWindow(claimRateLimit.windowMs)} 뒤 다시 시도해 주세요.` },
    });
    // GET /coupons/shop - 지금 받을 수 있는 기간의 쿠폰. 로그인했으면 받을 수 있는지와 이유까지
    router.get("/coupons/shop", requireDb, wrap(async (_req, res) => {
        const nowMs = now();
        const nowDate = new Date(nowMs);
        const rows = await db.campaign.findMany({
            where: { status: "approved", chainStatus: "created", startsAt: { lte: nowDate }, endsAt: { gt: nowDate } },
            orderBy: [{ tier: "asc" }, { id: "desc" }],
            include: { merchant: { select: { name: true, category: true, regionCode: true } } },
        });
        const user = getUser(res);
        const balance = user ? await footprintBalance(db, user.id) : null;
        const mastery = user ? await getRegionMastery(db, user.id, masterCount) : [];
        const regionNames = new Map((await db.region.findMany({ select: { code: true, shortName: true } })).map((r) => [r.code, r.shortName]));
        res.json({
            balance,
            couponEnabled,
            campaigns: rows.map((c) => {
                const condition = parseCondition(c.condition);
                let reason = campaignOpen(c, nowMs);
                if (!reason && user) {
                    if (condition && !mastery.some((r) => r.code === condition.regionCode && r.mastered))
                        reason = "CONDITION_NOT_MET";
                    else if ((balance ?? 0) < c.footprintCost)
                        reason = "INSUFFICIENT_FOOTPRINTS";
                }
                if (!reason && !user)
                    reason = "LOGIN_REQUIRED";
                return {
                    id: c.id,
                    title: c.title,
                    benefit: c.benefit,
                    tier: c.tier,
                    footprintCost: c.footprintCost,
                    merchant: { name: c.merchant.name, category: c.merchant.category },
                    remaining: c.remaining,
                    totalSupply: c.totalSupply,
                    endsAt: c.endsAt.toISOString(),
                    redeemEndsAt: c.redeemEndsAt.toISOString(),
                    condition: condition ? { ...condition, regionName: regionNames.get(condition.regionCode) ?? condition.regionCode } : null,
                    claimable: reason === null,
                    reason,
                };
            }),
        });
    }));
    // POST /coupons/claim {campaignId} + Idempotency-Key → 202 {op}. 같은 키면 같은 op
    router.post("/coupons/claim", requireDb, requireAuth, requireJson, claimLimiter, wrap(async (req, res) => {
        if (!couponEnabled) {
            res.status(503).json({ code: "COUPON_UNAVAILABLE", error: "지금은 쿠폰을 받을 수 없어요. 잠시 후 다시 시도해 주세요." });
            return;
        }
        const key = req.get("Idempotency-Key") ?? "";
        const campaignId = Number(req.body?.campaignId);
        if (!IDEMPOTENCY_KEY.test(key)) {
            res.status(400).json({ code: "INVALID_INPUT", error: "Idempotency-Key 헤더(8~100자 영문·숫자·-·_)를 보내 주세요." });
            return;
        }
        if (!Number.isInteger(campaignId) || campaignId < 1) {
            res.status(400).json({ code: "INVALID_INPUT", error: "campaignId가 올바르지 않아요." });
            return;
        }
        try {
            const { op, created } = await claimCoupon(db, {
                userId: getUser(res).id,
                campaignId,
                idempotencyKey: key,
                nowMs: now(),
                masterCount,
            });
            if (created)
                kickQueue();
            res.status(created ? 202 : 200).json({ op });
        }
        catch (error) {
            if (error instanceof CouponError) {
                res.status(error.status).json({ code: error.code, error: error.message, ...error.extra });
                return;
            }
            throw error;
        }
    }));
    const sendCouponError = (res, error) => {
        if (error instanceof CouponError) {
            res.status(error.status).json({ code: error.code, error: error.message, ...error.extra });
            return true;
        }
        return false;
    };
    const couponIdOf = (req) => {
        const id = Number(req.params.id);
        return Number.isInteger(id) && id > 0 ? id : null;
    };
    // GET /coupons/:id/swap-options - 바꿀 후보 (같은 등급, 다른 캠페인, 발급 기간 안, 재고 있음). 못 바꾸면 reason
    router.get("/coupons/:id/swap-options", requireDb, requireAuth, wrap(async (req, res) => {
        const id = couponIdOf(req);
        if (!id) {
            res.status(400).json({ error: "쿠폰 id가 올바르지 않아요." });
            return;
        }
        try {
            res.json(await swapOptions(db, getUser(res).id, id, now(), masterCount));
        }
        catch (error) {
            if (!sendCouponError(res, error))
                throw error;
        }
    }));
    // POST /coupons/:id/swap {toCampaignId} + Idempotency-Key → 202 {op}. 진행 중엔 쿠폰 잠금
    router.post("/coupons/:id/swap", requireDb, requireAuth, requireJson, claimLimiter, wrap(async (req, res) => {
        if (!couponEnabled) {
            res.status(503).json({ code: "COUPON_UNAVAILABLE", error: "지금은 쿠폰을 바꿀 수 없어요. 잠시 후 다시 시도해 주세요." });
            return;
        }
        const id = couponIdOf(req);
        const key = req.get("Idempotency-Key") ?? "";
        const toCampaignId = Number(req.body?.toCampaignId);
        if (!id || !IDEMPOTENCY_KEY.test(key) || !Number.isInteger(toCampaignId) || toCampaignId < 1) {
            res.status(400).json({ code: "INVALID_INPUT", error: "쿠폰, 바꿀 쿠폰, Idempotency-Key를 확인해 주세요." });
            return;
        }
        try {
            const { op, created } = await requestSwap(db, {
                userId: getUser(res).id,
                couponId: id,
                toCampaignId,
                idempotencyKey: key,
                nowMs: now(),
                masterCount,
            });
            if (created)
                kickQueue();
            res.status(created ? 202 : 200).json({ op });
        }
        catch (error) {
            if (!sendCouponError(res, error))
                throw error;
        }
    }));
    // POST /coupons/:id/redeem-token → {token, expiresAt}. 1분짜리 일회용, 이전 토큰은 무효
    router.post("/coupons/:id/redeem-token", requireDb, requireAuth, requireJson, claimLimiter, wrap(async (req, res) => {
        const id = couponIdOf(req);
        if (!id) {
            res.status(400).json({ error: "쿠폰 id가 올바르지 않아요." });
            return;
        }
        try {
            res.json(await issueRedeemToken(db, { userId: getUser(res).id, couponId: id, nowMs: now(), ttlMs: redeemTokenTtlMs }));
        }
        catch (error) {
            if (!sendCouponError(res, error))
                throw error;
        }
    }));
    // GET /coupons/:id/status - QR 화면 폴링 (사용 처리되면 redeemed)
    router.get("/coupons/:id/status", requireDb, requireAuth, wrap(async (req, res) => {
        const id = couponIdOf(req);
        const coupon = id ? await db.coupon.findFirst({ where: { id, userId: getUser(res).id }, select: { status: true, lockOpId: true, redeemedAt: true } }) : null;
        if (!coupon) {
            res.status(404).json({ error: "내 쿠폰함에 없는 쿠폰이에요." });
            return;
        }
        res.json({ status: coupon.status, locked: coupon.lockOpId !== null, redeemedAt: coupon.redeemedAt?.toISOString() ?? null });
    }));
    // GET /coupons/ops/:id - 받기 진행 상태 (본인 것만)
    router.get("/coupons/ops/:id", requireDb, requireAuth, wrap(async (req, res) => {
        const id = Number(req.params.id);
        const op = Number.isInteger(id) && id > 0 ? await getCouponOp(db, getUser(res).id, id) : null;
        if (!op) {
            res.status(404).json({ error: "없는 요청이에요." });
            return;
        }
        res.json({ op });
    }));
    // GET /me/coupons - 쿠폰함: 보유·사용됨·만료 + 처리 중 + 최근 환불 안내
    router.get("/me/coupons", requireDb, requireAuth, wrap(async (_req, res) => {
        const userId = getUser(res).id;
        const nowMs = now();
        const campaignSelect = {
            id: true,
            title: true,
            benefit: true,
            tier: true,
            redeemEndsAt: true,
            merchant: { select: { name: true, category: true } },
        };
        const [coupons, processing, refunded, redeemOps] = await Promise.all([
            db.coupon.findMany({ where: { userId }, orderBy: { id: "desc" }, include: { campaign: true } }),
            db.couponOp.findMany({
                where: { userId, kind: { in: ["claim", "swap"] }, status: { in: ["held", "submitted"] } },
                orderBy: { id: "desc" },
                include: { campaign: { select: campaignSelect } },
            }),
            db.couponOp.findMany({
                where: { userId, kind: { in: ["claim", "swap"] }, status: "refunded", updatedAt: { gte: new Date(nowMs - REFUND_NOTICE_MS) } },
                orderBy: { id: "desc" },
                include: { campaign: { select: campaignSelect } },
            }),
            db.couponOp.findMany({ where: { userId, kind: "redeem" }, select: { couponId: true, status: true, txHash: true } }),
        ]);
        const redeemOf = new Map(redeemOps.map((op) => [op.couponId, op]));
        const merchantIds = [...new Set(coupons.map((c) => c.campaign.merchantId))];
        const merchants = new Map((await db.merchant.findMany({ where: { id: { in: merchantIds } }, select: { id: true, name: true, category: true } })).map((m) => [m.id, m]));
        const campaignView = (c) => ({ ...c, redeemEndsAt: c.redeemEndsAt.toISOString() });
        res.json({
            coupons: coupons.map((c) => {
                const redeem = redeemOf.get(c.id);
                const m = merchants.get(c.campaign.merchantId);
                return {
                    id: c.id,
                    // 만료는 사용 마감으로 계산
                    status: c.status === "active" && c.campaign.redeemEndsAt.getTime() <= nowMs ? "expired" : c.status,
                    // 바꾸는 중 (쓰기·다시 바꾸기 불가)
                    locked: c.lockOpId !== null,
                    // 바꿀 수 없으면 이유 (받기 기간 끝남 등)
                    swapBlockedReason: c.status === "active" ? couponSwappable(c, nowMs) : null,
                    txHash: c.txHash,
                    redeemedAt: c.redeemedAt?.toISOString() ?? null,
                    // 사용된 쿠폰의 온체인 소각 기록 (recording: 기록 중, recorded: 기록됨)
                    redeem: redeem ? { status: redeem.status === "confirmed" ? "recorded" : "recording", txHash: redeem.txHash } : null,
                    createdAt: c.createdAt.toISOString(),
                    campaign: {
                        id: c.campaign.id,
                        title: c.campaign.title,
                        benefit: c.campaign.benefit,
                        tier: c.campaign.tier,
                        redeemEndsAt: c.campaign.redeemEndsAt.toISOString(),
                        merchant: { name: m.name, category: m.category },
                    },
                };
            }),
            processing: processing.map((op) => ({
                kind: op.kind,
                opId: op.id,
                footprintCost: op.footprintCost,
                createdAt: op.createdAt.toISOString(),
                campaign: campaignView(op.campaign),
            })),
            refunded: refunded.map((op) => ({
                kind: op.kind,
                opId: op.id,
                footprintCost: op.footprintCost,
                updatedAt: op.updatedAt.toISOString(),
                campaign: campaignView(op.campaign),
            })),
        });
    }));
    return router;
}
