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
}
else if (fs.existsSync(backendEnvPath)) {
    dotenv.config({ path: backendEnvPath });
}
else {
    dotenv.config();
}
// shared/TravelLog.json 로드
const sharedJsonPath = path.resolve(__dirname, "../../shared/TravelLog.json");
let defaultContractAddress = "0x5cc7312f0a38422A93240D35f31b200066b92771";
let defaultChainId = 11155111;
// 배포 때 컨트랙트에 넣은 signer 주소 (시작 점검에서 SIGNER_PRIVATE_KEY와 비교)
export let sharedSignerAddress = null;
if (fs.existsSync(sharedJsonPath)) {
    try {
        const sharedData = JSON.parse(fs.readFileSync(sharedJsonPath, "utf-8"));
        if (sharedData.address && sharedData.address !== "NOT_DEPLOYED") {
            defaultContractAddress = sharedData.address;
        }
        if (sharedData.chainId) {
            defaultChainId = Number(sharedData.chainId);
        }
        if (typeof sharedData.signer === "string") {
            sharedSignerAddress = sharedData.signer;
        }
    }
    catch (err) {
        console.warn("[config] shared/TravelLog.json 읽기 실패, 기본값 사용");
    }
}
// 양의 정수 환경변수만 쓰고, 비었거나 잘못된 값이면 기본값
function positiveIntEnv(name, fallback) {
    const value = Number(process.env[name]);
    return Number.isInteger(value) && value > 0 ? value : fallback;
}
export const config = {
    port: Number(process.env.PORT) || 4000,
    corsOrigin: process.env.CORS_ORIGIN || "http://localhost:3000",
    signerPrivateKey: (process.env.SIGNER_PRIVATE_KEY || ""),
    contractAddress: (process.env.CONTRACT_ADDRESS || defaultContractAddress),
    chainId: Number(process.env.CHAIN_ID) || defaultChainId,
    // 혜택 검증 시 hasVisited 조회용 Sepolia RPC
    rpcUrl: process.env.RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com",
    // 사진 업로드용 Pinata 설정 (게이트웨이는 https:// 없이 도메인만)
    pinataJwt: process.env.PINATA_JWT || "",
    pinataGateway: process.env.PINATA_GATEWAY || "",
    // POST /upload 전용 rate limit: 기본 IP당 10분에 5회 (UPLOAD_RATE_LIMIT_WINDOW_MS, UPLOAD_RATE_LIMIT_MAX로 조절)
    uploadRateLimit: {
        windowMs: positiveIntEnv("UPLOAD_RATE_LIMIT_WINDOW_MS", 10 * 60 * 1000),
        limit: positiveIntEnv("UPLOAD_RATE_LIMIT_MAX", 5),
    },
};
