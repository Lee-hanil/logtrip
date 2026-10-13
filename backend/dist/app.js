import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import { config } from "./config.js";
import { loadData, toRegionId } from "./data.js";
import { createDb } from "./db.js";
import { createPlaceRouter } from "./routes/places.js";
import { createAuthRouter } from "./routes/auth.js";
import { createMerchantRouter } from "./routes/merchants.js";
import { createStampRouter } from "./routes/stamps.js";
import { loadSession } from "./middleware/auth.js";
import { parseAdminEmails } from "./services/auth.js";
import { createOidcProvider } from "./services/oauth.js";
import { parseMasterKey } from "./services/wallet.js";
import { createPinataUploader } from "./services/ipfs.js";
import { createClipAnalyzer } from "./services/clip.js";
import { createImageFetcher } from "./services/photoCheck.js";
import { createVerificationRouter } from "./routes/verifications.js";
import { createCampaignRouter } from "./routes/campaigns.js";
import { createCouponRouter } from "./routes/coupons.js";
import { createRedemptionRouter } from "./routes/redemptions.js";
export function createApp(customConfig, deps = {}) {
    const activeConfig = { ...config, ...customConfig };
    const now = deps.now ?? (() => Date.now());
    const uploadToIpfs = deps.uploadToIpfs ??
        (activeConfig.pinataJwt
            ? createPinataUploader({
                pinataJwt: activeConfig.pinataJwt,
                pinataGateway: activeConfig.pinataGateway,
            })
            : null);
    const db = deps.db ?? (activeConfig.databaseUrl ? createDb(activeConfig.databaseUrl) : null);
    // 모델은 처음 쓸 때 불러옴 (서버는 index.ts에서 미리 불러 둠)
    const photoCheck = {
        analyzer: deps.photoAnalyzer ?? createClipAnalyzer(),
        fetchImage: deps.fetchReferenceImage ?? createImageFetcher(activeConfig.photoCheck.timeoutMs),
        options: activeConfig.photoCheck,
    };
    // 클라이언트 ID·시크릿이 있는 제공자만 켬
    const oauthProviders = deps.oauthProviders ?? {
        ...(activeConfig.kakaoClientId && activeConfig.kakaoClientSecret
            ? { kakao: createOidcProvider("kakao", activeConfig.kakaoClientId, activeConfig.kakaoClientSecret) }
            : {}),
        ...(activeConfig.googleClientId && activeConfig.googleClientSecret
            ? { google: createOidcProvider("google", activeConfig.googleClientId, activeConfig.googleClientSecret) }
            : {}),
    };
    const app = express();
    // JSON 파싱 미들웨어
    app.use(express.json());
    app.use(cookieParser());
    // CORS 설정: localhost:3000 전용 허용
    const allowedOrigins = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        activeConfig.corsOrigin,
        activeConfig.frontendUrl,
    ];
    app.use(cors({
        origin: (origin, callback) => {
            // 브라우저 외 요청(!origin) 또는 허용 목록 도메인
            if (!origin || allowedOrigins.includes(origin)) {
                callback(null, true);
            }
            else {
                callback(new Error(`CORS: ${origin}은 허용된 주소가 아니에요. 백엔드 CORS_ORIGIN에 이 주소를 넣으세요.`));
            }
        },
        credentials: true,
    }));
    // Rate Limit: 1분당 최대 60회 요청 허용
    const limiter = rateLimit({
        windowMs: 60 * 1000,
        limit: 60,
        standardHeaders: "draft-7",
        legacyHeaders: false,
        message: { error: "요청이 너무 많아요. 1분 뒤 다시 시도하세요." },
    });
    app.use(limiter);
    // 세션 쿠키가 있으면 res.locals.user에 사용자를 읽어 둠
    app.use(loadSession({ db, now }));
    // v2 data/locations.json, regions.json, partners.json 로드 (7단계에서 제거)
    const { locations, regions, partners } = loadData();
    // 1. GET /locations - v2 명소 목록. 프론트는 더 쓰지 않으며 7단계에서 제거
    app.get("/locations", (_req, res) => {
        res.json(locations);
    });
    // 1-1. GET /v2/regions - v2 지역 목록 (온체인 regionId, 명소 수). 프론트는 더 쓰지 않으며 7단계에서 제거
    app.get("/v2/regions", (_req, res) => {
        res.json(regions.map((region, index) => ({
            ...region,
            regionId: toRegionId(index),
            locationCount: locations.filter((loc) => loc.region === region.name).length,
        })));
    });
    // v3: GET /places, GET /places/:id, GET /regions (PostgreSQL)
    app.use(createPlaceRouter({ db, now }));
    // v3: 로그인(/auth/*), 가게 신청(/merchants/*), 운영자(/admin/*)
    app.use(createAuthRouter({
        db,
        now,
        providers: oauthProviders,
        backendUrl: activeConfig.backendUrl,
        frontendUrl: activeConfig.frontendUrl,
        adminEmails: parseAdminEmails(activeConfig.adminEmails),
        masterKey: parseMasterKey(activeConfig.walletMasterKey),
    }));
    app.use(createMerchantRouter({ db }));
    // v3: 체크인(/check-ins), 여권(/me/*), 피드(/places/:id/feed)
    app.use(createStampRouter({
        db,
        now,
        uploadToIpfs,
        photoCheck,
        retakeMax: activeConfig.photoRetakeMax,
        recheckIntervalMs: activeConfig.photoRecheckIntervalMs,
        regionMasterCount: activeConfig.regionMasterCount,
        checkInRateLimit: activeConfig.checkInRateLimit,
    }));
    // v3: 운영자 사진 인증 기록 (보기 전용)
    app.use(createVerificationRouter({ db }));
    // v3: 캠페인(가게 신청·운영자 승인), 쿠폰샵·받기·쿠폰함
    const kickQueue = () => deps.couponQueue?.kick();
    app.use(createCampaignRouter({ db, now, tierCosts: activeConfig.couponCost, kickQueue }));
    app.use(createCouponRouter({
        db,
        now,
        masterCount: activeConfig.regionMasterCount,
        couponEnabled: Boolean(deps.couponQueue),
        kickQueue,
        claimRateLimit: activeConfig.claimRateLimit,
        redeemTokenTtlMs: activeConfig.redeemTokenTtlMs,
    }));
    app.use(createRedemptionRouter({
        db,
        now,
        kickRedeemQueue: () => deps.redeemQueue?.kick(),
        redeemRateLimit: activeConfig.redeemRateLimit,
    }));
    // 1-2. GET /partners - v2 제휴업체 목록. 프론트는 더 쓰지 않으며 7단계에서 제거
    app.get("/partners", (_req, res) => {
        res.json(partners.map((partner) => ({
            ...partner,
            locationName: locations.find((loc) => loc.id === partner.locationId)?.name ?? null,
        })));
    });
    // 에러 핸들러
    app.use((err, _req, res, _next) => {
        if (err.message && err.message.includes("CORS")) {
            return res.status(403).json({ error: err.message });
        }
        return res.status(500).json({ error: "서버에서 요청을 처리하지 못했어요. 잠시 후 다시 시도하세요." });
    });
    return app;
}
