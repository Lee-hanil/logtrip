import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import multer from "multer";
import { isAddress, isHex, verifyMessage, type Hex } from "viem";

import { config } from "./config.js";
import {
  type BenefitRejectReason,
  type BenefitVerifyRequest,
  type VerifyVisitRequest,
} from "./types.js";
import { loadData, toRegionId } from "./data.js";
import { createDb, type Db } from "./db.js";
import { createPlaceRouter } from "./routes/places.js";
import { createAuthRouter } from "./routes/auth.js";
import { createMerchantRouter } from "./routes/merchants.js";
import { loadSession } from "./middleware/auth.js";
import { parseAdminEmails } from "./services/auth.js";
import { createOidcProvider, type OAuthProvider, type ProviderName } from "./services/oauth.js";
import { parseMasterKey } from "./services/wallet.js";
import { calculateDistanceMeters } from "./utils/haversine.js";
import { createVisitSignature, generateNonce } from "./services/signer.js";
import { createHasVisitedReader, type HasVisitedFn } from "./services/chain.js";
import { CODE_TTL_MS, createBenefitStore, generateBenefitCode } from "./services/benefits.js";
import {
  ALLOWED_PHOTO_MIMES,
  MAX_PHOTO_BYTES,
  createPinataUploader,
  detectPhotoMime,
  type PhotoMime,
  type UploadToIpfsFn,
} from "./services/ipfs.js";

// rate limit 창 길이를 안내 문구용으로 (예: 600000 -> "10분")
function formatWindow(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  return ms >= 60_000 ? `${minutes}분` : `${Math.ceil(ms / 1000)}초`;
}

export interface AppDeps {
  // 테스트에서 RPC 대신 주입하는 hasVisited 조회 함수
  hasVisited?: HasVisitedFn;
  // 테스트에서 만료/날짜 변경을 재현하기 위한 시계 (ms)
  now?: () => number;
  // 테스트에서 실제 Pinata 업로드 대신 주입하는 함수
  uploadToIpfs?: UploadToIpfsFn;
  // 테스트에서 logtrip_test에 연결한 클라이언트를 주입. 없으면 DATABASE_URL로 만들고, 그것도 없으면 장소 API는 503
  db?: Db;
  // 테스트에서 카카오·구글 대신 주입하는 OAuth 제공자
  oauthProviders?: Partial<Record<ProviderName, OAuthProvider>>;
}

export function createApp(customConfig?: Partial<typeof config>, deps: AppDeps = {}) {
  const activeConfig = { ...config, ...customConfig };
  const now = deps.now ?? (() => Date.now());
  const hasVisited =
    deps.hasVisited ??
    createHasVisitedReader({
      rpcUrl: activeConfig.rpcUrl,
      contractAddress: activeConfig.contractAddress,
    });
  const uploadToIpfs =
    deps.uploadToIpfs ??
    (activeConfig.pinataJwt
      ? createPinataUploader({
          pinataJwt: activeConfig.pinataJwt,
          pinataGateway: activeConfig.pinataGateway,
        })
      : null);
  const db = deps.db ?? (activeConfig.databaseUrl ? createDb(activeConfig.databaseUrl) : null);
  const benefitStore = createBenefitStore();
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

  // data/locations.json, regions.json, partners.json 로드
  const { locations, regions, partners } = loadData();

  // 1. GET /locations - 명소 목록 조회
  app.get("/locations", (_req: Request, res: Response) => {
    res.json(locations);
  });

  // 1-1. GET /v2/regions - v2 지역 목록 (온체인 regionId, 명소 수). v2 여권·체크인 전용, 7단계에서 제거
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

  // 2. POST /verify-visit - GPS 검증 및 서명 발급
  app.post("/verify-visit", async (req: Request<{}, {}, VerifyVisitRequest>, res: Response) => {
    try {
      const { userAddress, locationId, lat, lng } = req.body;

      // 주소 검증
      if (!userAddress || !isAddress(userAddress)) {
        return res.status(400).json({ error: "지갑 주소가 올바르지 않아요. 지갑을 다시 연결하고 시도하세요." });
      }

      // 좌표 검증
      if (typeof lat !== "number" || typeof lng !== "number" || isNaN(lat) || isNaN(lng)) {
        return res.status(400).json({ error: "위치 좌표가 올바르지 않아요. 내 위치를 다시 찾은 뒤 시도하세요." });
      }

      // 장소 존재 여부 검증
      const targetLocation = locations.find((loc) => loc.id === Number(locationId));
      if (!targetLocation) {
        return res.status(404).json({ error: "지금은 없는 명소예요. 지도에서 명소를 다시 고르세요." });
      }

      // Haversine 거리 계산
      const distanceMeters = calculateDistanceMeters(lat, lng, targetLocation.lat, targetLocation.lng);

      // 명소별 허용 반경 검증: 반경 밖이면 403 Forbidden
      if (distanceMeters > targetLocation.radiusMeter) {
        return res.status(403).json({
          error: `명소에서 ${targetLocation.radiusMeter}m 넘게 떨어져 있어요. 더 가까이 가서 다시 시도하세요.`,
          distanceMeters: Math.round(distanceMeters),
          allowedRadiusMeter: targetLocation.radiusMeter,
        });
      }

      // 서명자 개인키 검증
      if (!activeConfig.signerPrivateKey) {
        return res.status(500).json({ error: "서버에 SIGNER_PRIVATE_KEY가 설정되지 않았어요. 백엔드 환경변수를 확인하세요." });
      }

      // 5분 유효기간(deadline) 및 128비트 유니크 nonce 생성
      const currentTimestamp = Math.floor(Date.now() / 1000);
      const deadline = currentTimestamp + 300; // 5분 뒤
      const nonce = generateNonce();

      // TravelLog.sol과 100% 동일한 해시 구조로 서명 생성
      const signature = await createVisitSignature({
        privateKey: activeConfig.signerPrivateKey as Hex,
        userAddress: userAddress as `0x${string}`,
        locationId: targetLocation.id,
        nonce,
        deadline,
        chainId: activeConfig.chainId,
        contractAddress: activeConfig.contractAddress,
      });

      return res.json({
        nonce: nonce.toString(),
        deadline,
        signature,
      });
    } catch (err: any) {
      console.error("[verify-visit error]:", err);
      return res.status(500).json({ error: "서버에서 서명을 만들지 못했어요. 잠시 후 다시 시도하세요." });
    }
  });

  const rejectBenefit = (
    res: Response,
    status: number,
    reason: BenefitRejectReason,
    error: string,
    extra: Record<string, unknown> = {}
  ) => res.status(status).json({ approved: false, reason, error, ...extra });

  // 3. GET /partners - 제휴업체 목록 조회 (연결된 명소 이름 포함)
  app.get("/partners", (_req: Request, res: Response) => {
    res.json(
      partners.map((partner) => ({
        ...partner,
        locationName: locations.find((loc) => loc.id === partner.locationId)?.name ?? null,
      }))
    );
  });

  // 4. GET /benefits/challenge - 지갑 서명용 일회용 메시지 발급
  app.get("/benefits/challenge", (req: Request, res: Response) => {
    const address = String(req.query.address ?? "");
    const partnerId = String(req.query.partnerId ?? "");

    if (!isAddress(address)) {
      return res.status(400).json({ error: "지갑 주소가 올바르지 않아요. 지갑을 다시 연결하고 시도하세요." });
    }
    const partner = partners.find((p) => p.id === partnerId);
    if (!partner) {
      return res.status(404).json({ error: "지금은 없는 제휴 업체예요. 혜택 목록에서 다시 고르세요." });
    }

    const challenge = benefitStore.issueChallenge(partner, address, now());
    return res.json({
      message: challenge.message,
      nonce: challenge.nonce,
      expiresAt: challenge.expiresAt,
    });
  });

  // 5. POST /benefits/verify - 지갑 서명 확인 + 온체인 방문 기록 조회 후 혜택 승인
  app.post(
    "/benefits/verify",
    async (req: Request<{}, {}, BenefitVerifyRequest>, res: Response) => {
      const { address, partnerId, signature } = req.body ?? {};

      if (!address || !isAddress(address)) {
        return res.status(400).json({ error: "지갑 주소가 올바르지 않아요. 지갑을 다시 연결하고 시도하세요." });
      }
      if (!signature || !isHex(signature)) {
        return res.status(400).json({ error: "지갑 서명이 빠졌어요. '혜택 받기'를 다시 눌러 서명하세요." });
      }
      const partner = partners.find((p) => p.id === partnerId);
      if (!partner) {
        return res.status(404).json({ error: "지금은 없는 제휴 업체예요. 혜택 목록에서 다시 고르세요." });
      }

      const challenge = benefitStore.getChallenge(address, partner.id);
      if (!challenge) {
        return rejectBenefit(res, 404, "CHALLENGE_NOT_FOUND",
          "발급된 인증 메시지가 없어요. '혜택 받기'를 다시 누르세요.");
      }
      if (challenge.used) {
        return rejectBenefit(res, 409, "NONCE_USED",
          "이미 사용한 인증 메시지예요. '혜택 받기'를 다시 눌러 새로 받으세요.");
      }
      if (now() > challenge.expiresAt) {
        return rejectBenefit(res, 410, "EXPIRED",
          "인증 메시지의 유효시간 5분이 지났어요. '혜택 받기'를 다시 누르세요.");
      }

      let signatureValid = false;
      try {
        signatureValid = await verifyMessage({
          address,
          message: challenge.message,
          signature,
        });
      } catch {
        signatureValid = false;
      }
      if (!signatureValid) {
        return rejectBenefit(res, 401, "SIGNATURE_MISMATCH",
          "서명한 지갑과 요청한 지갑 주소가 달라요. 같은 지갑으로 다시 서명하세요.");
      }

      // 서명이 확인된 메시지는 결과와 관계없이 일회용으로 소진
      challenge.used = true;

      if (benefitStore.hasRedeemedToday(address, partner.id, now())) {
        return rejectBenefit(res, 429, "DAILY_LIMIT",
          "오늘 이 업체 혜택을 이미 받았어요. 내일 다시 받을 수 있어요.");
      }

      let visited: boolean;
      try {
        visited = await hasVisited(address, partner.locationId);
      } catch (err) {
        console.error("[benefits/verify hasVisited error]:", err);
        return rejectBenefit(res, 502, "CHAIN_UNAVAILABLE",
          "방문 기록을 조회하지 못했어요. 잠시 후 '혜택 받기'를 다시 누르세요.");
      }

      const locationName =
        locations.find((loc) => loc.id === partner.locationId)?.name ?? `명소 ${partner.locationId}`;
      if (!visited) {
        return rejectBenefit(res, 403, "NOT_VISITED",
          `${locationName} 방문 기록이 없어요. 먼저 체크인해서 도장을 받으세요.`,
          { locationId: partner.locationId });
      }

      // RPC 조회 중 다른 요청이 먼저 승인됐을 수 있으므로 한 번 더 확인
      if (benefitStore.hasRedeemedToday(address, partner.id, now())) {
        return rejectBenefit(res, 429, "DAILY_LIMIT",
          "오늘 이 업체 혜택을 이미 받았어요. 내일 다시 받을 수 있어요.");
      }
      benefitStore.markRedeemed(address, partner.id, now());

      return res.json({
        approved: true,
        code: generateBenefitCode(),
        expiresAt: now() + CODE_TTL_MS,
        partner: { ...partner, locationName },
      });
    }
  );

  // 6. POST /upload - 체크인 사진을 public IPFS에 올리고 CID만 응답
  const uploadLimiter = rateLimit({
    windowMs: activeConfig.uploadRateLimit.windowMs,
    limit: activeConfig.uploadRateLimit.limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
      error: `사진 업로드 횟수 제한을 넘었어요. ${formatWindow(activeConfig.uploadRateLimit.windowMs)} 뒤 다시 시도하세요.`,
    },
  });

  const photoUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
  }).single("photo");

  const INVALID_FORMAT_ERROR = "JPG, PNG, WEBP 사진만 올릴 수 있어요. 다른 사진을 고르세요.";

  app.post("/upload", uploadLimiter, (req: Request, res: Response) => {
    photoUpload(req, res, async (multerErr: unknown) => {
      if (multerErr instanceof multer.MulterError) {
        if (multerErr.code === "LIMIT_FILE_SIZE") {
          return res.status(413).json({ error: "사진이 5MB를 넘어요. 더 작은 사진을 고르세요." });
        }
        return res.status(400).json({ error: "사진은 photo 필드에 한 장만 올리세요." });
      }
      if (multerErr) {
        return res.status(400).json({ error: "multipart/form-data 형식으로 사진을 보내세요." });
      }

      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: "사진이 빠졌어요. 사진을 골라 다시 올리세요." });
      }

      // 선언된 MIME과 실제 파일 내용이 모두 허용 형식이고 서로 일치해야 함
      const detectedMime = detectPhotoMime(file.buffer);
      if (
        !ALLOWED_PHOTO_MIMES.includes(file.mimetype as PhotoMime) ||
        !detectedMime ||
        detectedMime !== file.mimetype
      ) {
        return res.status(400).json({ error: INVALID_FORMAT_ERROR });
      }

      if (!uploadToIpfs) {
        return res.status(500).json({ error: "서버에 PINATA_JWT가 설정되지 않았어요. 백엔드 환경변수를 확인하세요." });
      }

      try {
        const extension = detectedMime.split("/")[1];
        const { cid } = await uploadToIpfs({
          buffer: file.buffer,
          mimeType: detectedMime,
          fileName: `logtrip-${Date.now()}.${extension}`,
        });
        return res.json({ cid });
      } catch (err: any) {
        // 요청 헤더(JWT)가 담길 수 있는 에러 객체 전체는 남기지 않고, 메시지 속 JWT도 가림
        let message = String(err?.message ?? "");
        if (activeConfig.pinataJwt) {
          message = message.split(activeConfig.pinataJwt).join("[REDACTED]");
        }
        console.error("[upload error]:", err?.name ?? "Error", err?.statusCode ?? "", message);
        return res.status(502).json({ error: "사진을 IPFS에 올리지 못했어요. 잠시 후 다시 시도하세요." });
      }
    });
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
