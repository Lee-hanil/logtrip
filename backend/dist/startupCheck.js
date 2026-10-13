import { createPublicClient, http, isAddressEqual, isAddress, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { config, configOverrides, sharedSignerAddress } from "./config.js";
import { parseAdminEmails } from "./services/auth.js";
import { parseMasterKey } from "./services/wallet.js";
import { loadData, toRegionId } from "./data.js";
const isSet = (value) => (value && value.trim() ? "설정됨" : "비어있음");
const warn = (message) => console.warn(`\n[LogTrip Backend] !!!!!!!! 경고 !!!!!!!!\n[LogTrip Backend] ${message}\n`);
// SIGNER_PRIVATE_KEY의 공개 주소 (비었거나 형식이 틀리면 null)
function signerKeyAddress() {
    if (!config.signerPrivateKey)
        return null;
    try {
        return privateKeyToAccount(config.signerPrivateKey).address;
    }
    catch {
        return null;
    }
}
/**
 * 서버 시작 시 설정 자가 점검. 비밀 값은 출력하지 않고 상태만 남깁니다.
 * 서명 로직과 무관하게 시작할 때 한 번만 실행됩니다.
 */
export function logStartupCheck() {
    const warnings = [];
    let signerStatus;
    if (!config.signerPrivateKey) {
        signerStatus = "확인 불가 (SIGNER_PRIVATE_KEY 비어있음)";
        warnings.push("SIGNER_PRIVATE_KEY가 비어 있어요. 체크인 서명을 발급할 수 없어요.");
    }
    else if (!sharedSignerAddress || !isAddress(sharedSignerAddress)) {
        signerStatus = "확인 불가 (shared/TravelLog.json에 signer 없음)";
        warnings.push("shared/TravelLog.json에 signer 주소가 없어 서명 키를 비교하지 못했어요.");
    }
    else {
        const derived = signerKeyAddress();
        if (!derived) {
            signerStatus = "확인 불가 (SIGNER_PRIVATE_KEY 형식 오류)";
            warnings.push("SIGNER_PRIVATE_KEY 형식이 올바르지 않아요. 0x로 시작하는 64자리 hex인지 확인하세요.");
        }
        else if (isAddressEqual(derived, sharedSignerAddress)) {
            signerStatus = "같음";
        }
        else {
            signerStatus = "다름";
            warnings.push("SIGNER_PRIVATE_KEY의 주소가 컨트랙트 signer와 달라요. 이대로면 모든 체크인이 Invalid signature로 실패해요.");
        }
    }
    console.log("[LogTrip Backend] ── 시작 점검 ──");
    console.log(`[LogTrip Backend] 서명 키 ↔ shared signer: ${signerStatus}`);
    console.log(`[LogTrip Backend] Contract Address: ${config.contractAddress}`);
    console.log(`[LogTrip Backend] Chain ID: ${config.chainId}`);
    console.log(`[LogTrip Backend] PINATA_JWT: ${isSet(process.env.PINATA_JWT)}`);
    console.log(`[LogTrip Backend] PINATA_GATEWAY: ${isSet(process.env.PINATA_GATEWAY)}`);
    console.log(`[LogTrip Backend] CORS_ORIGIN: ${isSet(process.env.CORS_ORIGIN)}`);
    // v3: 값은 출력하지 않고 설정 여부만
    console.log(`[LogTrip Backend] DATABASE_URL: ${isSet(process.env.DATABASE_URL)}`);
    console.log(`[LogTrip Backend] KAKAO_CLIENT_ID/SECRET: ${isSet(config.kakaoClientId && config.kakaoClientSecret)}`);
    console.log(`[LogTrip Backend] GOOGLE_CLIENT_ID/SECRET: ${isSet(config.googleClientId && config.googleClientSecret)}`);
    console.log(`[LogTrip Backend] ADMIN_EMAILS: ${parseAdminEmails(config.adminEmails).size}개`);
    const masterKeyOk = parseMasterKey(config.walletMasterKey) !== null;
    console.log(`[LogTrip Backend] WALLET_MASTER_KEY: ${masterKeyOk ? "설정됨" : "없음"}`);
    if (!masterKeyOk) {
        warnings.push(config.walletMasterKey
            ? "WALLET_MASTER_KEY가 base64 32바이트가 아니에요. openssl rand -base64 32 로 다시 만드세요. 그전까지 로그인할 수 없어요."
            : "WALLET_MASTER_KEY가 없어서 로그인할 수 없어요. openssl rand -base64 32 로 만들어 backend/.env에 넣으세요.");
    }
    for (const override of configOverrides) {
        warnings.push(`환경변수가 shared/TravelLog.json 값을 덮어쓰고 있어요. ${override}`);
    }
    warnings.forEach(warn);
}
const TRAVEL_LOG_V2_ABI = parseAbi([
    "function signer() view returns (address)",
    "function regionMask(uint8 regionId) view returns (uint256)",
]);
function popcount(x) {
    let count = 0;
    while (x !== 0n) {
        x &= x - 1n;
        count++;
    }
    return count;
}
/**
 * 온체인 v2 점검 (RPC 조회라 서버 시작을 막지 않음). 주소 값과 결과만 출력하고 비밀 값은 출력하지 않습니다.
 * - 온체인 signer()와 SIGNER_PRIVATE_KEY 주소가 같은지
 * - 지역별 regionMask가 locations.json(regionId = regions.json 순서 + 1)과 같은지
 */
export async function logOnchainCheck() {
    const client = createPublicClient({ transport: http(config.rpcUrl, { timeout: 10_000 }) });
    const contract = { address: config.contractAddress, abi: TRAVEL_LOG_V2_ABI };
    // 1. 온체인 signer ↔ 서명 키
    try {
        const onchainSigner = await client.readContract({ ...contract, functionName: "signer" });
        const derived = signerKeyAddress();
        const status = !derived ? "확인 불가 (서명 키 없음)" : isAddressEqual(derived, onchainSigner) ? "같음" : "다름";
        console.log(`[LogTrip Backend] 서명 키 ↔ 온체인 signer: ${status}`);
        if (derived && status === "다름") {
            warn(`온체인 signer(${onchainSigner})와 SIGNER_PRIVATE_KEY 주소가 달라요. 이대로면 모든 체크인이 InvalidSignature로 실패해요.`);
        }
    }
    catch {
        warn(`온체인 signer를 읽지 못했어요. RPC_URL과 컨트랙트 주소(${config.contractAddress})를 확인하세요.`);
        return;
    }
    // 2. 등록된 명소 ↔ locations.json
    const { locations, regions } = loadData();
    const mismatches = [];
    let registered = 0;
    try {
        for (const [index, region] of regions.entries()) {
            const regionId = toRegionId(index);
            const expected = locations
                .filter((loc) => loc.region === region.name)
                .reduce((mask, loc) => mask | (1n << BigInt(loc.id)), 0n);
            const onchain = await client.readContract({ ...contract, functionName: "regionMask", args: [regionId] });
            registered += popcount(onchain);
            if (onchain !== expected) {
                mismatches.push(`${region.name}(${regionId}): 온체인 ${popcount(onchain)}곳, locations.json ${popcount(expected)}곳`);
            }
        }
    }
    catch {
        warn("regionMask를 읽지 못했어요. 컨트랙트가 v2가 아니면(아직 v1을 가리키면) contracts에서 npm run export:shared 후 재시작하세요.");
        return;
    }
    console.log(`[LogTrip Backend] 등록된 명소: 온체인 ${registered}곳 / locations.json ${locations.length}곳`);
    if (mismatches.length > 0) {
        warn(`온체인 명소 등록이 locations.json과 달라요. contracts에서 npm run register:sepolia 를 실행하세요.\n  ${mismatches.join("\n  ")}`);
    }
}
