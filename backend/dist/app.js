import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { isAddress } from "viem";
import { config } from "./config.js";
import { calculateDistanceMeters } from "./utils/haversine.js";
import { createVisitSignature, generateNonce } from "./services/signer.js";
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export function createApp(customConfig) {
    const activeConfig = { ...config, ...customConfig };
    const app = express();
    // JSON 파싱 미들웨어
    app.use(express.json());
    // CORS 설정: localhost:3000 전용 허용
    const allowedOrigins = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        activeConfig.corsOrigin,
    ];
    app.use(cors({
        origin: (origin, callback) => {
            // 브라우저 외 요청(!origin) 또는 허용 목록 도메인
            if (!origin || allowedOrigins.includes(origin)) {
                callback(null, true);
            }
            else {
                callback(new Error(`CORS blocked for origin: ${origin}`));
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
        message: { error: "요청 횟수 제한을 초과했습니다. 잠시 후 다시 시도해 주세요." },
    });
    app.use(limiter);
    // locations.json 로드
    const locationsFilePath = path.resolve(__dirname, "../data/locations.json");
    const locations = JSON.parse(fs.readFileSync(locationsFilePath, "utf-8"));
    // 1. GET /locations - 명소 목록 조회
    app.get("/locations", (_req, res) => {
        res.json(locations);
    });
    // 2. POST /verify-visit - GPS 검증 및 서명 발급
    app.post("/verify-visit", async (req, res) => {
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
                privateKey: activeConfig.signerPrivateKey,
                userAddress: userAddress,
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
        }
        catch (err) {
            console.error("[verify-visit error]:", err);
            return res.status(500).json({ error: "서명 발급 중 서버 내부 오류가 발생했습니다." });
        }
    });
    // 에러 핸들러
    app.use((err, _req, res, _next) => {
        if (err.message && err.message.includes("CORS")) {
            return res.status(403).json({ error: err.message });
        }
        return res.status(500).json({ error: "Internal Server Error" });
    });
    return app;
}
