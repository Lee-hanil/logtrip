import { Router } from "express";
import rateLimit from "express-rate-limit";
import multer from "multer";
import { getUser, requireAuth, requireClientHeader, requireJson } from "../middleware/auth.js";
import { CheckInError, MEMO_MAX_LENGTH, checkIn, footprintBalance, footprintHeld } from "../services/checkin.js";
import { MAX_PHOTO_BYTES } from "../services/ipfs.js";
import { getPassport } from "../services/passport.js";
function wrap(handler) {
    return (req, res, next) => {
        handler(req, res).catch(next);
    };
}
const PAGE_DEFAULT = 20;
const PAGE_MAX = 50;
// ?cursor=<마지막 id>&limit=  (id 내림차순 페이지). 틀리면 null
function parsePage(query) {
    const cursor = query.cursor === undefined ? null : Number(query.cursor);
    const limit = query.limit === undefined ? PAGE_DEFAULT : Number(query.limit);
    if (cursor !== null && (!Number.isInteger(cursor) || cursor < 1))
        return null;
    if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_MAX)
        return null;
    return { cursor, limit };
}
function nextCursor(items, limit) {
    return items.length === limit ? items[items.length - 1].id : null;
}
function formatWindow(ms) {
    return ms >= 60_000 ? `${Math.ceil(ms / 60_000)}분` : `${Math.ceil(ms / 1000)}초`;
}
/**
 * v3 도장과 발자국: 체크인, 여권, 발자국 내역, 피드 공개 설정, 장소별 피드
 */
export function createStampRouter({ db, now, uploadToIpfs, photoCheck, retakeMax, recheckIntervalMs, regionMasterCount, checkInRateLimit, }) {
    const router = Router();
    const requireDb = (_req, res, next) => {
        if (!db) {
            res.status(503).json({ error: "DB가 연결되지 않았어요. 백엔드 .env에 DATABASE_URL을 넣고 다시 시작하세요." });
            return;
        }
        next();
    };
    // 사용자별 체크인 횟수 제한 (requireAuth 뒤에 둠)
    const checkInLimiter = rateLimit({
        windowMs: checkInRateLimit.windowMs,
        limit: checkInRateLimit.limit,
        standardHeaders: "draft-7",
        legacyHeaders: false,
        keyGenerator: (_req, res) => `user:${getUser(res).id}`,
        message: {
            code: "RATE_LIMITED",
            error: `체크인을 너무 자주 했어요. ${formatWindow(checkInRateLimit.windowMs)} 뒤 다시 시도해 주세요.`,
        },
    });
    const photoUpload = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: MAX_PHOTO_BYTES, files: 1, fields: 10 },
    }).single("photo");
    // POST /check-ins (multipart: placeId, lat, lng, memo, shared, stampOnly, photo?)
    router.post("/check-ins", requireDb, requireAuth, requireClientHeader, checkInLimiter, (req, res, next) => {
        photoUpload(req, res, (multerErr) => {
            if (multerErr instanceof multer.MulterError) {
                if (multerErr.code === "LIMIT_FILE_SIZE") {
                    res.status(413).json({ code: "INVALID_PHOTO", error: "사진이 5MB를 넘어요. 다시 찍어 주세요." });
                    return;
                }
                res.status(400).json({ code: "INVALID_INPUT", error: "사진은 photo 필드에 한 장만 보내 주세요." });
                return;
            }
            if (multerErr) {
                res.status(400).json({ code: "INVALID_INPUT", error: "multipart/form-data 형식으로 보내 주세요." });
                return;
            }
            const body = (req.body ?? {});
            const placeId = Number(body.placeId);
            const lat = Number(body.lat);
            const lng = Number(body.lng);
            const memo = typeof body.memo === "string" ? body.memo.trim() : "";
            if (!Number.isInteger(placeId) || placeId < 1) {
                res.status(400).json({ code: "INVALID_INPUT", error: "장소 id가 올바르지 않아요." });
                return;
            }
            if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
                res.status(400).json({ code: "INVALID_INPUT", error: "위치 좌표가 올바르지 않아요. 내 위치를 다시 찾아 주세요." });
                return;
            }
            if (memo.length > MEMO_MAX_LENGTH) {
                res.status(400).json({ code: "INVALID_INPUT", error: `메모는 ${MEMO_MAX_LENGTH}자까지 쓸 수 있어요.` });
                return;
            }
            for (const flag of ["shared", "stampOnly"]) {
                if (body[flag] !== undefined && body[flag] !== "true" && body[flag] !== "false") {
                    res.status(400).json({ code: "INVALID_INPUT", error: `${flag}는 true 또는 false여야 해요.` });
                    return;
                }
            }
            checkIn(db, { uploadToIpfs, nowMs: now(), photoCheck, retakeMax, recheckIntervalMs }, {
                userId: getUser(res).id,
                placeId,
                lat,
                lng,
                memo,
                shared: body.shared === "true",
                stampOnly: body.stampOnly === "true",
                photo: req.file?.buffer ?? null,
            })
                .then((result) => {
                res.status(201).json(result);
            })
                .catch((err) => {
                if (err instanceof CheckInError) {
                    res.status(err.status).json({ code: err.code, error: err.message, ...err.extra });
                    return;
                }
                next(err);
            });
        });
    });
    // GET /me/passport - 장소별 도장, 지역 마스터 진행률, 발자국 잔액과 오늘 남은 수
    router.get("/me/passport", requireDb, requireAuth, wrap(async (_req, res) => {
        res.json(await getPassport(db, getUser(res).id, now(), regionMasterCount));
    }));
    // GET /me/stamps?placeId=&cursor=&limit= - 내 도장 기록 (최신순, placeId로 한 장소만)
    router.get("/me/stamps", requireDb, requireAuth, wrap(async (req, res) => {
        const page = parsePage(req.query);
        const placeId = req.query.placeId === undefined ? null : Number(req.query.placeId);
        if (!page || (placeId !== null && (!Number.isInteger(placeId) || placeId < 1))) {
            res.status(400).json({ error: `placeId·cursor는 양의 정수, limit은 1~${PAGE_MAX} 사이여야 해요.` });
            return;
        }
        const rows = await db.stamp.findMany({
            where: {
                userId: getUser(res).id,
                ...(placeId ? { placeId } : {}),
                ...(page.cursor ? { id: { lt: page.cursor } } : {}),
            },
            orderBy: { id: "desc" },
            take: page.limit,
            select: {
                id: true,
                createdAt: true,
                memo: true,
                shared: true,
                photoCid: true,
                verifyStatus: true,
                verifyReason: true,
                footprintStatus: true,
                footprintReason: true,
                place: { select: { id: true, name: true, type: true, regionCode: true } },
            },
        });
        res.json({
            items: rows.map(({ place, createdAt, ...stamp }) => ({
                ...stamp,
                createdAt: createdAt.toISOString(),
                placeId: place.id,
                placeName: place.name,
                placeType: place.type,
                regionCode: place.regionCode,
            })),
            nextCursor: nextCursor(rows, page.limit),
        });
    }));
    // GET /me/footprints?cursor=&limit= - 발자국 잔액(홀드 제외)·홀드·원장 내역 (최신순)
    router.get("/me/footprints", requireDb, requireAuth, wrap(async (req, res) => {
        const page = parsePage(req.query);
        if (!page) {
            res.status(400).json({ error: `cursor는 양의 정수, limit은 1~${PAGE_MAX} 사이여야 해요.` });
            return;
        }
        const userId = getUser(res).id;
        // 사진 확인 중(자동 재검사)이라 아직 잔액에 없는 발자국 수
        const pendingCount = await db.stamp.count({ where: { userId, footprintStatus: "pending" } });
        const rows = await db.footprintLedger.findMany({
            where: { userId, ...(page.cursor ? { id: { lt: page.cursor } } : {}) },
            orderBy: { id: "desc" },
            take: page.limit,
            select: {
                id: true,
                kind: true,
                amount: true,
                createdAt: true,
                stamp: { select: { id: true, place: { select: { id: true, name: true } } } },
                couponOp: { select: { campaign: { select: { title: true } } } },
            },
        });
        res.json({
            balance: await footprintBalance(db, userId),
            held: await footprintHeld(db, userId),
            pendingCount,
            items: rows.map((row) => ({
                id: row.id,
                kind: row.kind,
                amount: row.amount,
                createdAt: row.createdAt.toISOString(),
                stampId: row.stamp?.id ?? null,
                placeId: row.stamp?.place.id ?? null,
                placeName: row.stamp?.place.name ?? null,
                // spend: 받은 쿠폰 캠페인
                campaignTitle: row.couponOp?.campaign.title ?? null,
            })),
            nextCursor: nextCursor(rows, page.limit),
        });
    }));
    // PATCH /stamps/:id {shared} - 피드 공개 켜기/끄기 (본인 도장만)
    router.patch("/stamps/:id", requireDb, requireAuth, requireJson, wrap(async (req, res) => {
        const id = Number(req.params.id);
        const shared = (req.body ?? {}).shared;
        if (!Number.isInteger(id) || id < 1 || typeof shared !== "boolean") {
            res.status(400).json({ error: "도장 id와 shared(true/false)를 보내 주세요." });
            return;
        }
        const updated = await db.stamp.updateMany({ where: { id, userId: getUser(res).id }, data: { shared } });
        if (updated.count === 0) {
            res.status(404).json({ error: "내 도장 중에 없는 기록이에요." });
            return;
        }
        res.json({ id, shared });
    }));
    // GET /places/:id/feed?cursor=&limit= - 공개한 도장만 최신순. 로그인 없이 볼 수 있고 지갑 주소는 보내지 않음
    router.get("/places/:id/feed", requireDb, wrap(async (req, res) => {
        const placeId = Number(req.params.id);
        const page = parsePage(req.query);
        if (!Number.isInteger(placeId) || placeId < 1 || !page) {
            res.status(400).json({ error: "장소 id, cursor, limit을 확인해 주세요." });
            return;
        }
        const place = await db.place.findUnique({ where: { id: placeId }, select: { id: true } });
        if (!place) {
            res.status(404).json({ error: "지금은 없는 장소예요." });
            return;
        }
        const rows = await db.stamp.findMany({
            where: { placeId, shared: true, ...(page.cursor ? { id: { lt: page.cursor } } : {}) },
            orderBy: { id: "desc" },
            take: page.limit,
            select: { id: true, createdAt: true, memo: true, photoCid: true, user: { select: { nickname: true } } },
        });
        res.json({
            items: rows.map((row) => ({
                id: row.id,
                nickname: row.user.nickname,
                memo: row.memo,
                photoCid: row.photoCid,
                createdAt: row.createdAt.toISOString(),
            })),
            nextCursor: nextCursor(rows, page.limit),
        });
    }));
    return router;
}
