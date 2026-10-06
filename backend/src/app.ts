import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { isAddress, isHex, verifyMessage, type Hex } from "viem";

import { config } from "./config.js";
import {
  type BenefitRejectReason,
  type BenefitVerifyRequest,
  type LocationItem,
  type PartnerItem,
  type VerifyVisitRequest,
} from "./types.js";
import { calculateDistanceMeters } from "./utils/haversine.js";
import { createVisitSignature, generateNonce } from "./services/signer.js";
import { createHasVisitedReader, type HasVisitedFn } from "./services/chain.js";
import { CODE_TTL_MS, createBenefitStore, generateBenefitCode } from "./services/benefits.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface AppDeps {
  // 테스트에서 RPC 대신 주입하는 hasVisited 조회 함수
  hasVisited?: HasVisitedFn;
  // 테스트에서 만료/날짜 변경을 재현하기 위한 시계 (ms)
  now?: () => number;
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
  const benefitStore = createBenefitStore();
  const app = express();

  // JSON 파싱 미들웨어
  app.use(express.json());

  // CORS 설정: localhost:3000 전용 허용
  const allowedOrigins = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    activeConfig.corsOrigin,
  ];

  app.use(
    cors({
      origin: (origin, callback) => {
        // 브라우저 외 요청(!origin) 또는 허용 목록 도메인
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error(`CORS blocked for origin: ${origin}`));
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
    message: { error: "요청 횟수 제한을 초과했습니다. 잠시 후 다시 시도해 주세요." },
  });
  app.use(limiter);

  // locations.json 로드
  const locationsFilePath = path.resolve(__dirname, "../data/locations.json");
  const locations: LocationItem[] = JSON.parse(fs.readFileSync(locationsFilePath, "utf-8"));

  // 1. GET /locations - 명소 목록 조회
  app.get("/locations", (_req: Request, res: Response) => {
    res.json(locations);
  });

  // 2. POST /verify-visit - GPS 검증 및 서명 발급
  app.post("/verify-visit", async (req: Request<{}, {}, VerifyVisitRequest>, res: Response) => {
    try {
      const { userAddress, locationId, lat, lng } = req.body;

      // 주소 검증
      if (!userAddress || !isAddress(userAddress)) {
        return res.status(400).json({ error: "유효한 이더리움 지갑 주소(userAddress)가 필요합니다." });
      }

      // 좌표 검증
      if (typeof lat !== "number" || typeof lng !== "number" || isNaN(lat) || isNaN(lng)) {
        return res.status(400).json({ error: "유효한 GPS 좌표(lat, lng)가 필요합니다." });
      }

      // 장소 존재 여부 검증
      const targetLocation = locations.find((loc) => loc.id === Number(locationId));
      if (!targetLocation) {
        return res.status(404).json({ error: `해당 locationId(${locationId})를 찾을 수 없습니다.` });
      }

      // Haversine 거리 계산
      const distanceMeters = calculateDistanceMeters(lat, lng, targetLocation.lat, targetLocation.lng);

      // 반경 100m 검증: 반경 밖이면 403 Forbidden
      if (distanceMeters > targetLocation.radiusMeter) {
        return res.status(403).json({
          error: `위치 인증 실패: 허용 반경(${targetLocation.radiusMeter}m)을 벗어났습니다.`,
          distanceMeters: Math.round(distanceMeters),
          allowedRadiusMeter: targetLocation.radiusMeter,
        });
      }

      // 서명자 개인키 검증
      if (!activeConfig.signerPrivateKey) {
        return res.status(500).json({ error: "서버에 서명용 개인키(SIGNER_PRIVATE_KEY)가 설정되지 않았습니다." });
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
      return res.status(500).json({ error: "서명 발급 중 서버 내부 오류가 발생했습니다." });
    }
  });

  // partners.json 로드
  const partnersFilePath = path.resolve(__dirname, "../data/partners.json");
  const partners: PartnerItem[] = JSON.parse(fs.readFileSync(partnersFilePath, "utf-8"));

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
      return res.status(400).json({ error: "유효한 지갑 주소(address)가 필요합니다." });
    }
    const partner = partners.find((p) => p.id === partnerId);
    if (!partner) {
      return res.status(404).json({ error: `해당 partnerId(${partnerId})를 찾을 수 없습니다.` });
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
        return res.status(400).json({ error: "유효한 지갑 주소(address)가 필요합니다." });
      }
      if (!signature || !isHex(signature)) {
        return res.status(400).json({ error: "지갑 서명(signature)이 필요합니다." });
      }
      const partner = partners.find((p) => p.id === partnerId);
      if (!partner) {
        return res.status(404).json({ error: `해당 partnerId(${partnerId})를 찾을 수 없습니다.` });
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

  // 에러 핸들러
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err.message && err.message.includes("CORS")) {
      return res.status(403).json({ error: err.message });
    }
    return res.status(500).json({ error: "Internal Server Error" });
  });

  return app;
}
