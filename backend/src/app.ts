import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";

import { config } from "./config.js";
import { loadData, toRegionId } from "./data.js";
import { createDb, type Db } from "./db.js";
import { createPlaceRouter } from "./routes/places.js";
import { createAuthRouter } from "./routes/auth.js";
import { createMerchantRouter } from "./routes/merchants.js";
import { createStampRouter } from "./routes/stamps.js";
import { loadSession } from "./middleware/auth.js";
import { parseAdminEmails } from "./services/auth.js";
import { createOidcProvider, type OAuthProvider, type ProviderName } from "./services/oauth.js";
import { parseMasterKey } from "./services/wallet.js";
import { createPinataUploader, type UploadToIpfsFn } from "./services/ipfs.js";
import { createClipAnalyzer } from "./services/clip.js";
import { createImageFetcher, type FetchImageFn, type PhotoAnalyzer } from "./services/photoCheck.js";
import { createVerificationRouter } from "./routes/verifications.js";
import { createCampaignRouter } from "./routes/campaigns.js";
import { createCouponRouter } from "./routes/coupons.js";
import { createRedemptionRouter } from "./routes/redemptions.js";
import { createAnchorRouter } from "./routes/anchors.js";
import type { AnchorChain } from "./services/anchorChain.js";

export interface AppDeps {
  // 테스트에서 만료/날짜 변경을 재현하기 위한 시계 (ms)
  now?: () => number;
  // 테스트에서 실제 Pinata 업로드 대신 주입하는 함수
  uploadToIpfs?: UploadToIpfsFn;
  // 테스트에서 logtrip_test에 연결한 클라이언트를 주입. 없으면 DATABASE_URL로 만들고, 그것도 없으면 장소 API는 503
  db?: Db;
  // 테스트에서 카카오·구글 대신 주입하는 OAuth 제공자
  oauthProviders?: Partial<Record<ProviderName, OAuthProvider>>;
  // 테스트에서 CLIP 모델 대신 주입하는 사진 분석기 (모델 다운로드 없이)
  photoAnalyzer?: PhotoAnalyzer;
  // 테스트에서 기준 사진 다운로드 대신 주입
  fetchReferenceImage?: FetchImageFn;
  // 쿠폰 발급 큐 (index.ts가 MINTER 체인 클라이언트로 띄움). 없으면 쿠폰 받기는 503, 테스트는 가짜 kick을 주입
  couponQueue?: { kick(): void };
  // 쿠폰 사용(소각) 큐 (REDEEMER 키). 없어도 가게 사용 처리는 되고, 소각만 나중에
  redeemQueue?: { kick(): void };
  // StampAnchor 읽기 (도장 검증하기). 없으면 검증하기는 503, 테스트는 가짜를 주입
  anchorChain?: AnchorChain;
}

export function createApp(customConfig?: Partial<typeof config>, deps: AppDeps = {}) {
  const activeConfig = { ...config, ...customConfig };
  const now = deps.now ?? (() => Date.now());
  const uploadToIpfs =
    deps.uploadToIpfs ??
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
  const oauthProviders: Partial<Record<ProviderName, OAuthProvider>> = deps.oauthProviders ?? {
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

  app.use(
    cors({
      origin: (origin, callback) => {
        // 브라우저 외 요청(!origin) 또는 허용 목록 도메인
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error(`CORS: ${origin}은 허용된 주소가 아니에요. 백엔드 CORS_ORIGIN에 이 주소를 넣으세요.`));
        }
      },
      credentials: true,
    })
  );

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
  app.get("/locations", (_req: Request, res: Response) => {
    res.json(locations);
  });

  // 1-1. GET /v2/regions - v2 지역 목록 (온체인 regionId, 명소 수). 프론트는 더 쓰지 않으며 7단계에서 제거
  app.get("/v2/regions", (_req: Request, res: Response) => {
    res.json(
      regions.map((region, index) => ({
        ...region,
        regionId: toRegionId(index),
        locationCount: locations.filter((loc) => loc.region === region.name).length,
      }))
    );
  });

  // v3: GET /places, GET /places/:id, GET /regions (PostgreSQL)
  app.use(createPlaceRouter({ db, now }));

  // v3: 로그인(/auth/*), 가게 신청(/merchants/*), 운영자(/admin/*)
  app.use(
    createAuthRouter({
      db,
      now,
      providers: oauthProviders,
      backendUrl: activeConfig.backendUrl,
      frontendUrl: activeConfig.frontendUrl,
      adminEmails: parseAdminEmails(activeConfig.adminEmails),
      masterKey: parseMasterKey(activeConfig.walletMasterKey),
    })
  );
  app.use(createMerchantRouter({ db }));

  // v3: 체크인(/check-ins), 여권(/me/*), 피드(/places/:id/feed)
  app.use(
    createStampRouter({
      db,
      now,
      uploadToIpfs,
      photoCheck,
      retakeMax: activeConfig.photoRetakeMax,
      recheckIntervalMs: activeConfig.photoRecheckIntervalMs,
      regionMasterCount: activeConfig.regionMasterCount,
      checkInRateLimit: activeConfig.checkInRateLimit,
    })
  );

  // v3: 운영자 사진 인증 기록 (보기 전용)
  app.use(createVerificationRouter({ db }));
  app.use(
    createAnchorRouter({
      db,
      chain: deps.anchorChain ?? null,
      verifyRateLimit: { windowMs: activeConfig.anchor.verifyRateLimitWindowMs, limit: activeConfig.anchor.verifyRateLimitMax },
    })
  );

  // v3: 캠페인(가게 신청·운영자 승인), 쿠폰샵·받기·쿠폰함
  const kickQueue = () => deps.couponQueue?.kick();
  app.use(createCampaignRouter({ db, now, tierCosts: activeConfig.couponCost, kickQueue }));
  app.use(
    createCouponRouter({
      db,
      now,
      masterCount: activeConfig.regionMasterCount,
      couponEnabled: Boolean(deps.couponQueue),
      kickQueue,
      claimRateLimit: activeConfig.claimRateLimit,
      redeemTokenTtlMs: activeConfig.redeemTokenTtlMs,
    })
  );
  app.use(
    createRedemptionRouter({
      db,
      now,
      kickRedeemQueue: () => deps.redeemQueue?.kick(),
      redeemRateLimit: activeConfig.redeemRateLimit,
    })
  );

  // 1-2. GET /partners - v2 제휴업체 목록. 프론트는 더 쓰지 않으며 7단계에서 제거
  app.get("/partners", (_req: Request, res: Response) => {
    res.json(
      partners.map((partner) => ({
        ...partner,
        locationName: locations.find((loc) => loc.id === partner.locationId)?.name ?? null,
      }))
    );
  });

  // 에러 핸들러
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err.message && err.message.includes("CORS")) {
      return res.status(403).json({ error: err.message });
    }
    return res.status(500).json({ error: "서버에서 요청을 처리하지 못했어요. 잠시 후 다시 시도하세요." });
  });

  return app;
}
