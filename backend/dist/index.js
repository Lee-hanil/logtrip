import { createApp } from "./app.js";
import { config } from "./config.js";
import { createDb } from "./db.js";
import { createClipAnalyzer } from "./services/clip.js";
import { createViemCouponChain, createViemRedeemerChain } from "./services/couponChain.js";
import { startRedeemQueue } from "./services/couponRedeem.js";
import { startCouponQueue } from "./services/coupons.js";
import { createImageFetcher } from "./services/photoCheck.js";
import { createStoredPhotoFetcher, startPhotoRecheck } from "./services/recheck.js";
import { logStartupCheck } from "./startupCheck.js";
const db = config.databaseUrl ? createDb(config.databaseUrl) : null;
const photoAnalyzer = createClipAnalyzer();
const fetchReferenceImage = createImageFetcher(config.photoCheck.timeoutMs);
// 쿠폰 발급 큐: DB, Base Sepolia RPC, MINTER 키, shared/LogTripCoupon.json이 모두 있을 때만 (키는 출력하지 않음)
let couponChain = null;
if (db && config.baseSepoliaRpcUrl && config.minterPrivateKey && config.couponDeployment) {
    try {
        couponChain = createViemCouponChain({
            rpcUrl: config.baseSepoliaRpcUrl,
            minterPrivateKey: config.minterPrivateKey,
            deployment: config.couponDeployment,
        });
    }
    catch (error) {
        console.warn("[LogTrip Backend] 쿠폰 체인 설정을 읽지 못했어요:", error.message.split("\n")[0]);
    }
}
const couponQueue = db && couponChain ? startCouponQueue(db, couponChain) : undefined;
// 쿠폰 사용(소각) 큐: REDEEMER 키로 따로 (MINTER와 nonce 분리)
let redeemerChain = null;
if (db && config.baseSepoliaRpcUrl && config.redeemerPrivateKey && config.couponDeployment) {
    try {
        redeemerChain = createViemRedeemerChain({
            rpcUrl: config.baseSepoliaRpcUrl,
            redeemerPrivateKey: config.redeemerPrivateKey,
            deployment: config.couponDeployment,
        });
    }
    catch (error) {
        console.warn("[LogTrip Backend] REDEEMER 체인 설정을 읽지 못했어요:", error.message.split("\n")[0]);
    }
}
const redeemQueue = db && redeemerChain ? startRedeemQueue(db, redeemerChain) : undefined;
const app = createApp({}, { db: db ?? undefined, photoAnalyzer, fetchReferenceImage, couponQueue, redeemQueue });
app.listen(config.port, () => {
    console.log(`[LogTrip Backend] API server listening on port ${config.port}`);
    logStartupCheck();
    // 첫 체크인이 모델 로딩으로 시간 초과되지 않게 미리 불러 둠 (실패해도 서버는 계속, 체크인 때 다시 시도)
    photoAnalyzer
        .warmUp()
        .then(() => console.log("[LogTrip Backend] 사진 분석 모델 준비 완료"))
        .catch((err) => console.warn("[LogTrip Backend] 사진 분석 모델을 불러오지 못했어요:", err?.message ?? err));
    // MINTER 잔액 확인 (가스비 대납 지갑)
    if (couponChain) {
        const minter = couponChain;
        minter
            .minterBalance()
            .then((wei) => {
            const eth = Number(wei) / 1e18;
            console.log(`[LogTrip Backend] MINTER ${minter.minterAddress} 잔액 ${eth.toFixed(5)} ETH`);
            if (eth < config.minterMinBalanceEth) {
                console.warn(`\n[LogTrip Backend] !!!!!!!! 경고 !!!!!!!!\n[LogTrip Backend] MINTER 잔액이 ${config.minterMinBalanceEth} ETH보다 적어요. 쿠폰 발급이 멈출 수 있어요. contracts에서 npm run fund:base-sepolia 로 충전하세요.\n`);
            }
        })
            .catch(() => console.warn("[LogTrip Backend] MINTER 잔액을 읽지 못했어요. BASE_SEPOLIA_RPC_URL을 확인하세요."));
    }
    // REDEEMER 잔액 확인 (쿠폰 소각 가스비)
    if (redeemerChain) {
        const redeemer = redeemerChain;
        redeemer
            .redeemerBalance()
            .then((wei) => {
            const eth = Number(wei) / 1e18;
            console.log(`[LogTrip Backend] REDEEMER ${redeemer.redeemerAddress} 잔액 ${eth.toFixed(5)} ETH`);
            if (eth < config.redeemerMinBalanceEth) {
                console.warn(`\n[LogTrip Backend] !!!!!!!! 경고 !!!!!!!!\n[LogTrip Backend] REDEEMER 잔액이 ${config.redeemerMinBalanceEth} ETH보다 적어요. 쿠폰 소각 기록이 밀릴 수 있어요. contracts에서 npm run fund:base-sepolia 로 충전하세요.\n`);
            }
        })
            .catch(() => console.warn("[LogTrip Backend] REDEEMER 잔액을 읽지 못했어요. BASE_SEPOLIA_RPC_URL을 확인하세요."));
    }
    // 분석 실패로 보류된 발자국 자동 재검사
    if (db) {
        startPhotoRecheck(db, {
            photoCheck: { analyzer: photoAnalyzer, fetchImage: fetchReferenceImage, options: config.photoCheck },
            fetchStoredPhoto: createStoredPhotoFetcher(config.pinataGateway, config.photoCheck.timeoutMs),
            intervalMs: config.photoRecheckIntervalMs,
            maxRechecks: config.photoRecheckMax,
        });
    }
});
