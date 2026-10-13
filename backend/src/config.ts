import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import type { Hex } from "viem";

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

// shared/TravelLog.json: 컨트랙트 주소, 체인 ID, signer의 단일 기준 (contracts의 npm run export:shared가 생성)
const sharedJsonPath = path.resolve(__dirname, "../../shared/TravelLog.json");

interface SharedDeployment {
  address?: string;
  chainId?: number;
  signer?: string;
}

function readShared(): SharedDeployment {
  try {
    return JSON.parse(fs.readFileSync(sharedJsonPath, "utf-8"));
  } catch {
    return {};
  }
}

const shared = readShared();

// 배포 때 컨트랙트에 넣은 signer 주소 (시작 점검에서 SIGNER_PRIVATE_KEY와 비교)
export const sharedSignerAddress: string | null = typeof shared.signer === "string" ? shared.signer : null;

// 환경변수가 shared 값을 덮어쓴 항목 (시작 점검에서 경고로 출력)
export const configOverrides: string[] = [];

const envContractAddress = process.env.CONTRACT_ADDRESS?.trim();
const envChainId = process.env.CHAIN_ID?.trim();
// 같은 값이어도 경고: 다음 export로 shared가 바뀌어도 이 값이 남아 옛 배포를 계속 가리키게 됨
const PINNED_HINT = "shared가 바뀌어도 이 값이 남으니, 필요 없으면 .env에서 지우세요.";
if (envContractAddress) {
  configOverrides.push(
    envContractAddress.toLowerCase() === shared.address?.toLowerCase()
      ? `CONTRACT_ADDRESS가 shared 주소와 같은 값으로 고정돼 있어요. ${PINNED_HINT}`
      : `CONTRACT_ADDRESS가 shared 주소(${shared.address ?? "없음"}) 대신 ${envContractAddress}를 써요.`
  );
}
if (envChainId) {
  configOverrides.push(
    Number(envChainId) === shared.chainId
      ? `CHAIN_ID가 shared 체인 ID와 같은 값으로 고정돼 있어요. ${PINNED_HINT}`
      : `CHAIN_ID가 shared 체인 ID(${shared.chainId ?? "없음"}) 대신 ${envChainId}를 써요.`
  );
}

const contractAddress = envContractAddress || shared.address;
const chainId = Number(envChainId || shared.chainId);
if (!contractAddress || !Number.isInteger(chainId) || chainId <= 0) {
  throw new Error(
    `[config] 컨트랙트 주소나 체인 ID가 없어요. ${sharedJsonPath}가 있는지 확인하고, 없으면 contracts에서 npm run export:shared 를 실행하세요.`
  );
}

// 양의 정수 환경변수만 쓰고, 비었거나 잘못된 값이면 기본값
function positiveIntEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export const config = {
  port: Number(process.env.PORT) || 4000,
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:3000",
  signerPrivateKey: (process.env.SIGNER_PRIVATE_KEY || "") as Hex,
  contractAddress: contractAddress as `0x${string}`,
  chainId,
  // 혜택 검증 시 hasVisited 조회용 Sepolia RPC
  rpcUrl: process.env.RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com",
  // PostgreSQL (logtrip_dev). 비어 있으면 장소 API가 503을 돌려줌
  databaseUrl: process.env.DATABASE_URL || "",
  // 한국관광공사 TourAPI 디코딩 키 (URLSearchParams가 인코딩함)
  tourapiKey: process.env.TOURAPI_KEY || "",
  // 로그인 (OAuth). Redirect URI = {backendUrl}/auth/{kakao|google}/callback
  backendUrl: (process.env.BACKEND_URL || "http://localhost:4000").replace(/\/$/, ""),
  frontendUrl: (process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/$/, ""),
  kakaoClientId: process.env.KAKAO_CLIENT_ID || "",
  kakaoClientSecret: process.env.KAKAO_CLIENT_SECRET || "",
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  // 구글 로그인 + 인증된 이메일이 여기 있으면 admin (쉼표 구분)
  adminEmails: process.env.ADMIN_EMAILS || "",
  // 사용자 지갑 개인키 암호화 키 (base64 32바이트). 절대 출력하지 않음
  walletMasterKey: process.env.WALLET_MASTER_KEY || "",
  // 사진 업로드용 Pinata 설정 (게이트웨이는 https:// 없이 도메인만)
  pinataJwt: process.env.PINATA_JWT || "",
  pinataGateway: process.env.PINATA_GATEWAY || "",
  // POST /upload 전용 rate limit: 기본 IP당 10분에 5회 (UPLOAD_RATE_LIMIT_WINDOW_MS, UPLOAD_RATE_LIMIT_MAX로 조절)
  uploadRateLimit: {
    windowMs: positiveIntEnv("UPLOAD_RATE_LIMIT_WINDOW_MS", 10 * 60 * 1000),
    limit: positiveIntEnv("UPLOAD_RATE_LIMIT_MAX", 5),
  },
};
