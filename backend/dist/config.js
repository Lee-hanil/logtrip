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
// 양의 정수 환경변수만 쓰고, 비었거나 잘못된 값이면 기본값
function positiveIntEnv(name, fallback) {
    const value = Number(process.env[name]);
    return Number.isInteger(value) && value > 0 ? value : fallback;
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
    // 지역 마스터: 한 지역에서 서로 다른 장소 N곳 (장소가 N보다 적은 지역은 전부)
    regionMasterCount: positiveIntEnv("REGION_MASTER_COUNT", 10),
};
