import { config } from "./config.js";
import { parseAdminEmails } from "./services/auth.js";
import { parseMasterKey } from "./services/wallet.js";

const isSet = (value: string | undefined) => (value && value.trim() ? "설정됨" : "비어있음");

const warn = (message: string) =>
  console.warn(`\n[LogTrip Backend] !!!!!!!! 경고 !!!!!!!!\n[LogTrip Backend] ${message}\n`);

/**
 * 서버 시작 시 설정 자가 점검. 비밀 값은 출력하지 않고 상태만 남깁니다.
 * 시작할 때 한 번만 실행됩니다.
 */
export function logStartupCheck(): void {
  const warnings: string[] = [];
  console.log("[LogTrip Backend] ── 시작 점검 ──");
  console.log(`[LogTrip Backend] PINATA_JWT: ${isSet(process.env.PINATA_JWT)}`);
  console.log(`[LogTrip Backend] PINATA_GATEWAY: ${isSet(process.env.PINATA_GATEWAY)}`);
  console.log(`[LogTrip Backend] CORS_ORIGIN: ${isSet(process.env.CORS_ORIGIN)}`);
  // v3: 값은 출력하지 않고 설정 여부만
  console.log(`[LogTrip Backend] DATABASE_URL: ${isSet(process.env.DATABASE_URL)}`);
  if (!config.databaseUrl) warnings.push("DATABASE_URL이 없어서 DB를 쓰는 API가 모두 503이에요. 사용자에게는 \"잠시 후 다시 시도해 주세요\"만 보여요.");
  console.log(`[LogTrip Backend] KAKAO_REST_API_KEY: ${isSet(config.kakaoRestApiKey)} (가게 주소 좌표 찾기, 없으면 주소만 저장)`);
  console.log(`[LogTrip Backend] KAKAO_CLIENT_ID/SECRET: ${isSet(config.kakaoClientId && config.kakaoClientSecret)}`);
  console.log(`[LogTrip Backend] GOOGLE_CLIENT_ID/SECRET: ${isSet(config.googleClientId && config.googleClientSecret)}`);
  console.log(`[LogTrip Backend] ADMIN_EMAILS: ${parseAdminEmails(config.adminEmails).size}개`);
  const masterKeyOk = parseMasterKey(config.walletMasterKey) !== null;
  console.log(`[LogTrip Backend] WALLET_MASTER_KEY: ${masterKeyOk ? "설정됨" : "없음"}`);
  if (!masterKeyOk) {
    warnings.push(
      config.walletMasterKey
        ? "WALLET_MASTER_KEY가 base64 32바이트가 아니에요. openssl rand -base64 32 로 다시 만드세요. 그전까지 로그인할 수 없어요."
        : "WALLET_MASTER_KEY가 없어서 로그인할 수 없어요. openssl rand -base64 32 로 만들어 backend/.env에 넣으세요."
    );
  }

  console.log(`[LogTrip Backend] BASE_SEPOLIA_RPC_URL: ${isSet(config.baseSepoliaRpcUrl)}`);
  console.log(`[LogTrip Backend] MINTER_PRIVATE_KEY: ${isSet(config.minterPrivateKey)}`);
  console.log(`[LogTrip Backend] REDEEMER_PRIVATE_KEY: ${isSet(config.redeemerPrivateKey)}`);
  console.log(`[LogTrip Backend] LogTripCoupon: ${config.couponDeployment ? `${config.couponDeployment.address} (chainId ${config.couponDeployment.chainId})` : "없음"}`);
  const missingCoupon = [
    !config.baseSepoliaRpcUrl && "BASE_SEPOLIA_RPC_URL (backend/.env)",
    !config.minterPrivateKey && "MINTER_PRIVATE_KEY (backend/.env)",
    !config.couponDeployment && "shared/LogTripCoupon.json",
  ].filter(Boolean);
  if (!config.redeemerPrivateKey) {
    warnings.push("REDEEMER_PRIVATE_KEY (backend/.env)가 없어서 쿠폰 소각 큐를 켜지 못했어요. 가게 사용 처리는 되지만 온체인 기록은 밀려 있어요.");
  }
  if (missingCoupon.length > 0) {
    warnings.push(
      `쿠폰 발급 큐를 켜지 못했어요. 없는 설정: ${missingCoupon.join(", ")}. 쿠폰샵 목록은 보이지만 받기와 캠페인 온체인 등록은 멈춰 있어요.`
    );
  }

  if (!config.pinataJwt) {
    warnings.push("PINATA_JWT가 없어서 사진 체크인을 저장할 수 없어요. 사진 없는 체크인(도장만)은 동작해요.");
  }

  warnings.forEach(warn);
}
