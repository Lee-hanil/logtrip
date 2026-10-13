import { Router } from "express";
import rateLimit from "express-rate-limit";
import { getUser, requireAuth, requireJson } from "../middleware/auth.js";
import { footprintBalance } from "../services/checkin.js";
import { CouponError, campaignOpen, claimCoupon, getCouponOp, parseCondition } from "../services/coupons.js";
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
export function createCouponRouter({ db, now, masterCount, couponEnabled, kickQueue, claimRateLimit, }) {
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
        const [coupons, processing, refunded] = await Promise.all([
            db.coupon.findMany({ where: { userId }, orderBy: { id: "desc" }, include: { campaign: { select: campaignSelect } } }),
            db.couponOp.findMany({
                where: { userId, status: { in: ["held", "submitted"] } },
                orderBy: { id: "desc" },
                include: { campaign: { select: campaignSelect } },
            }),
            db.couponOp.findMany({
                where: { userId, status: "refunded", updatedAt: { gte: new Date(nowMs - REFUND_NOTICE_MS) } },
                orderBy: { id: "desc" },
                include: { campaign: { select: campaignSelect } },
            }),
        ]);
        const campaignView = (c) => ({ ...c, redeemEndsAt: c.redeemEndsAt.toISOString() });
        res.json({
            coupons: coupons.map((c) => ({
                id: c.id,
                // 만료는 사용 마감으로 계산
                status: c.status === "active" && c.campaign.redeemEndsAt.getTime() <= nowMs ? "expired" : c.status,
                txHash: c.txHash,
                createdAt: c.createdAt.toISOString(),
                campaign: campaignView(c.campaign),
            })),
            processing: processing.map((op) => ({
                opId: op.id,
                footprintCost: op.footprintCost,
                createdAt: op.createdAt.toISOString(),
                campaign: campaignView(op.campaign),
            })),
            refunded: refunded.map((op) => ({
                opId: op.id,
                footprintCost: op.footprintCost,
                updatedAt: op.updatedAt.toISOString(),
                campaign: campaignView(op.campaign),
            })),
        });
    }));
    return router;
}
