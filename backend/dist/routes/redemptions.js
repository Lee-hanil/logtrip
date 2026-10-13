import { Router } from "express";
import rateLimit from "express-rate-limit";
import { getUser, requireJson, requireRole } from "../middleware/auth.js";
import { RedeemError, redeemWithToken, retryRedemption } from "../services/couponRedeem.js";
function wrap(handler) {
    return (req, res, next) => {
        handler(req, res).catch(next);
    };
}
/**
 * 가게 QR 스캔·사용 내역 (승인된 가게만, 운영자도 본인 가게가 승인돼 있으면 가능)과 운영자 소각 확인.
 * 가게 화면에는 손님 정보(닉네임 포함)를 보내지 않음.
 */
export function createRedemptionRouter({ db, now, kickRedeemQueue, redeemRateLimit, }) {
    const router = Router();
    const requireDb = (_req, res, next) => {
        if (!db) {
            res.status(503).json({ error: "DB가 연결되지 않았어요. 백엔드 .env에 DATABASE_URL을 넣고 다시 시작하세요." });
            return;
        }
        next();
    };
    const redeemLimiter = rateLimit({
        windowMs: redeemRateLimit.windowMs,
        limit: redeemRateLimit.limit,
        standardHeaders: "draft-7",
        legacyHeaders: false,
        keyGenerator: (_req, res) => `merchant-user:${getUser(res).id}`,
        message: { code: "RATE_LIMITED", error: "스캔을 너무 자주 했어요. 잠시 후 다시 시도해 주세요." },
    });
    const myMerchant = (res) => db.merchant.findFirst({ where: { ownerId: getUser(res).id, status: "approved" }, select: { id: true } });
    // POST /merchant/redeem {token} → 바로 "사용 완료" (온체인 소각은 REDEEMER 큐가 뒤에서)
    router.post("/merchant/redeem", requireDb, requireRole("merchant", "admin"), requireJson, redeemLimiter, wrap(async (req, res) => {
        const merchant = await myMerchant(res);
        if (!merchant) {
            res.status(403).json({ error: "승인된 가게만 쿠폰을 사용 처리할 수 있어요." });
            return;
        }
        const raw = typeof req.body?.token === "string" ? req.body.token.trim() : "";
        // QR 내용은 "logtrip:redeem:<토큰>" 또는 토큰만
        const token = raw.startsWith("logtrip:redeem:") ? raw.slice("logtrip:redeem:".length) : raw;
        if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) {
            res.status(400).json({ code: "TOKEN_INVALID", error: "QR 내용이 올바르지 않아요. 다시 스캔해 주세요." });
            return;
        }
        try {
            const result = await redeemWithToken(db, { merchantId: merchant.id, token, nowMs: now() });
            kickRedeemQueue();
            res.json({ redeemed: result });
        }
        catch (error) {
            if (error instanceof RedeemError) {
                res.status(error.status).json({ code: error.code, error: error.message });
                return;
            }
            throw error;
        }
    }));
    // GET /merchant/redemptions - 우리 가게 사용 처리 내역 (최신 100건)
    router.get("/merchant/redemptions", requireDb, requireRole("merchant", "admin"), wrap(async (_req, res) => {
        const merchant = await myMerchant(res);
        if (!merchant) {
            res.status(403).json({ error: "승인된 가게만 볼 수 있어요." });
            return;
        }
        const coupons = await db.coupon.findMany({
            where: { status: "redeemed", campaign: { merchantId: merchant.id } },
            orderBy: { redeemedAt: "desc" },
            take: 100,
            select: { id: true, redeemedAt: true, campaign: { select: { title: true, benefit: true } } },
        });
        const ops = await db.couponOp.findMany({
            where: { kind: "redeem", couponId: { in: coupons.map((c) => c.id) } },
            select: { couponId: true, status: true, txHash: true },
        });
        const opOf = new Map(ops.map((op) => [op.couponId, op]));
        res.json({
            redemptions: coupons.map((c) => {
                const op = opOf.get(c.id);
                return {
                    couponId: c.id,
                    title: c.campaign.title,
                    benefit: c.campaign.benefit,
                    redeemedAt: c.redeemedAt?.toISOString() ?? null,
                    // recording: 기록 중, recorded: 기록됨, needs_check: 운영자 확인 필요
                    chain: op?.status === "confirmed" ? "recorded" : op?.status === "failed" ? "needs_check" : "recording",
                    txHash: op?.txHash ?? null,
                };
            }),
        });
    }));
    // GET /admin/redemptions?status=failed|all - 소각 확인 (failed는 운영자가 다시 시도)
    router.get("/admin/redemptions", requireDb, requireRole("admin"), wrap(async (req, res) => {
        const all = req.query.status === "all";
        const ops = await db.couponOp.findMany({
            where: { kind: "redeem", ...(all ? {} : { status: "failed" }) },
            orderBy: { id: "desc" },
            take: 200,
            select: {
                id: true,
                status: true,
                attempts: true,
                lastError: true,
                txHash: true,
                couponId: true,
                updatedAt: true,
                campaign: { select: { id: true, title: true, merchant: { select: { name: true } } } },
            },
        });
        res.json({ redemptions: ops.map((op) => ({ ...op, updatedAt: op.updatedAt.toISOString() })) });
    }));
    // POST /admin/redemptions/:opId/retry - failed → 다시 큐로
    router.post("/admin/redemptions/:opId/retry", requireDb, requireRole("admin"), requireJson, wrap(async (req, res) => {
        const opId = Number(req.params.opId);
        if (!Number.isInteger(opId) || opId < 1 || !(await retryRedemption(db, opId))) {
            res.status(409).json({ error: "다시 시도할 수 있는 소각 실패 건이 아니에요." });
            return;
        }
        kickRedeemQueue();
        res.json({ ok: true });
    }));
    return router;
}
