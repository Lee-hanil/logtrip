import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// backend/.env 또는 루트 .env 로드
const backendEnvPath = path.resolve(__dirname, "../../.env");
const localEnvPath = path.resolve(__dirname, "../.env");

if (fs.existsSync(localEnvPath)) {
  dotenv.config({ path: localEnvPath });
} else if (fs.existsSync(backendEnvPath)) {
  dotenv.config({ path: backendEnvPath });
} else {
  dotenv.config();
}

// shared/LogTripCoupon.json: 쿠폰 컨트랙트 주소·ABI·chainId의 단일 기준 (contracts의 npm run export:coupon이 생성)
export interface CouponDeployment {
  address: `0x${string}`;
  chainId: number;
  deployBlock: number;
  abi: unknown[];
}

function readSharedDeployment(file: string): CouponDeployment | null {
  try {
    const shared = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../shared", file), "utf-8"));
    if (typeof shared.address !== "string" || typeof shared.chainId !== "number" || !Array.isArray(shared.abi)) return null;
    return { address: shared.address, chainId: shared.chainId, deployBlock: Number(shared.deployBlock ?? 0), abi: shared.abi };
  } catch {
    return null;
  }
}

function readCouponDeployment(): CouponDeployment | null {
  return readSharedDeployment("LogTripCoupon.json");
}

// shared/StampAnchor.json: 도장 루트 고정 컨트랙트 (contracts의 npm run export:anchor가 생성). 형식은 쿠폰과 같음
export type AnchorDeployment = CouponDeployment;

// 양의 정수 환경변수만 쓰고, 비었거나 잘못된 값이면 기본값
function positiveIntEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

// 0 이상 정수 환경변수 (0이면 끄기)
function nonNegativeIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = Number(raw);
  return raw && Number.isInteger(value) && value >= 0 ? value : fallback;
}

// 0~1 사이 숫자 환경변수 (사진 판정 기준값)
function ratioEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = Number(raw);
  return raw && Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback;
}

export const config = {
  port: Number(process.env.PORT) || 4000,
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:3000",
  // PostgreSQL (logtrip_dev). 비어 있으면 장소 API가 503을 돌려줌
  databaseUrl: process.env.DATABASE_URL || "",
  // 한국관광공사 TourAPI 디코딩 키 (URLSearchParams가 인코딩함)
  tourapiKey: process.env.TOURAPI_KEY || "",
  // 로그인 (OAuth). Redirect URI = {backendUrl}/auth/{kakao|google}/callback
  backendUrl: (process.env.BACKEND_URL || "http://localhost:4000").replace(/\/$/, ""),
  frontendUrl: (process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/$/, ""),
  kakaoClientId: process.env.KAKAO_CLIENT_ID || "",
  kakaoClientSecret: process.env.KAKAO_CLIENT_SECRET || "",
  // 가게 주소 → 좌표 (카카오 로컬 API, REST API 키). 없으면 주소 텍스트만 저장
  kakaoRestApiKey: process.env.KAKAO_REST_API_KEY || "",
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  // 구글 로그인 + 인증된 이메일이 여기 있으면 admin (쉼표 구분)
  adminEmails: process.env.ADMIN_EMAILS || "",
  // 사용자 지갑 개인키 암호화 키 (base64 32바이트). 절대 출력하지 않음
  walletMasterKey: process.env.WALLET_MASTER_KEY || "",
  // 사진 업로드용 Pinata 설정 (게이트웨이는 https:// 없이 도메인만)
  pinataJwt: process.env.PINATA_JWT || "",
  pinataGateway: process.env.PINATA_GATEWAY || "",
  // POST /check-ins 사용자별 rate limit: 기본 10분에 10회
  checkInRateLimit: {
    windowMs: positiveIntEnv("CHECKIN_RATE_LIMIT_WINDOW_MS", 10 * 60 * 1000),
    limit: positiveIntEnv("CHECKIN_RATE_LIMIT_MAX", 10),
  },
  // 첫 도장 환영 발자국 (한 사람당 한 번, 0이면 끔). 배지 규칙은 data/badges.json
  welcomeFootprints: nonNegativeIntEnv("WELCOME_FOOTPRINTS", 2),
  // 사진 판정 (설계 4장). 기준값은 npm run photo:score로 실제 사진을 보고 조정
  photoCheck: {
    // 기준 사진과 CLIP 코사인 유사도가 이 값 이상이면 통과
    similarityMin: ratioEnv("PHOTO_SIMILARITY_MIN", 0.7),
    // 화면을 다시 찍은 사진일 확률이 이 값 이상이면 재촬영 권유
    screenSuspectMin: ratioEnv("PHOTO_SCREEN_SUSPECT_MIN", 0.6),
    // 분석(기준 사진 다운로드 포함) 시간 제한. 넘으면 발자국 보류 후 자동 재검사
    timeoutMs: positiveIntEnv("PHOTO_ANALYSIS_TIMEOUT_MS", 8000),
    referenceHosts: (process.env.REFERENCE_IMAGE_HOSTS || "tong.visitkorea.or.kr")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  },
  // 사용자·장소·KST 날짜별 재촬영 권유 최대 횟수
  photoRetakeMax: positiveIntEnv("PHOTO_RETAKE_MAX", 2),
  // 분석 실패(발자국 보류) 자동 재검사 간격과 최대 횟수
  photoRecheckIntervalMs: positiveIntEnv("PHOTO_RECHECK_INTERVAL_MS", 5 * 60 * 1000),
  photoRecheckMax: positiveIntEnv("PHOTO_RECHECK_MAX", 5),
  // 쿠폰 (설계 5장). 컨트랙트는 shared/LogTripCoupon.json, 트랜잭션은 MINTER 키가 보냄. 키는 절대 출력하지 않음
  couponDeployment: readCouponDeployment(),
  // 도장 머클 루트 고정 (설계 8장). 트랜잭션은 같은 MINTER 지갑(ANCHOR_ROLE)이 MINTER 큐 안에서 보냄
  anchorDeployment: readSharedDeployment("StampAnchor.json") as AnchorDeployment | null,
  anchor: {
    // 전날 도장을 KST 00:00 + 이 시간 뒤에 고정 (자정 직전 체크인이 늦게 저장돼도 들어가게)
    delayMs: positiveIntEnv("ANCHOR_DELAY_MS", 10 * 60 * 1000),
    // 네트워크 오류로 이만큼 실패하면 failed (운영자 확인)
    maxAttempts: positiveIntEnv("ANCHOR_MAX_ATTEMPTS", 3),
    // 검증하기 (컨트랙트 view 호출) 사용자별 제한
    verifyRateLimitWindowMs: positiveIntEnv("ANCHOR_VERIFY_RATE_LIMIT_WINDOW_MS", 60 * 1000),
    verifyRateLimitMax: positiveIntEnv("ANCHOR_VERIFY_RATE_LIMIT_MAX", 10),
  },
  baseSepoliaRpcUrl: process.env.BASE_SEPOLIA_RPC_URL || "",
  minterPrivateKey: process.env.MINTER_PRIVATE_KEY || "",
  // 등급별 필요 발자국 (SPECIAL은 캠페인별)
  couponCost: {
    LIGHT: positiveIntEnv("COUPON_COST_LIGHT", 3),
    MEAL: positiveIntEnv("COUPON_COST_MEAL", 6),
    STAY: positiveIntEnv("COUPON_COST_STAY", 10),
  },
  // 쿠폰 사용(소각)은 REDEEMER 키로 따로 보냄 (MINTER와 nonce 분리)
  redeemerPrivateKey: process.env.REDEEMER_PRIVATE_KEY || "",
  redeemerMinBalanceEth: Number(process.env.REDEEMER_MIN_BALANCE_ETH) > 0 ? Number(process.env.REDEEMER_MIN_BALANCE_ETH) : 0.002,
  // QR 일회용 토큰 유효 시간
  redeemTokenTtlMs: positiveIntEnv("REDEEM_TOKEN_TTL_MS", 60_000),
  // 가게 QR 사용 처리 rate limit (가게 사용자별): 기본 1분에 30회
  redeemRateLimit: {
    windowMs: positiveIntEnv("REDEEM_RATE_LIMIT_WINDOW_MS", 60_000),
    limit: positiveIntEnv("REDEEM_RATE_LIMIT_MAX", 30),
  },
  // MINTER 지갑 잔액이 이보다 적으면 시작 점검에서 경고 (ETH)
  minterMinBalanceEth: Number(process.env.MINTER_MIN_BALANCE_ETH) > 0 ? Number(process.env.MINTER_MIN_BALANCE_ETH) : 0.002,
  // 쿠폰 받기 사용자별 rate limit: 기본 10분에 10회
  claimRateLimit: {
    windowMs: positiveIntEnv("CLAIM_RATE_LIMIT_WINDOW_MS", 10 * 60 * 1000),
    limit: positiveIntEnv("CLAIM_RATE_LIMIT_MAX", 10),
  },
};
