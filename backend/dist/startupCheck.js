import { isAddressEqual, isAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { config, configOverrides, sharedSignerAddress } from "./config.js";
const isSet = (value) => (value && value.trim() ? "설정됨" : "비어있음");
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
        let derived = null;
        try {
            derived = privateKeyToAccount(config.signerPrivateKey).address;
        }
        catch {
            derived = null;
        }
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
    for (const override of configOverrides) {
        warnings.push(`환경변수가 shared/TravelLog.json 값을 덮어쓰고 있어요. ${override}`);
    }
    for (const warning of warnings) {
        console.warn(`\n[LogTrip Backend] !!!!!!!! 경고 !!!!!!!!\n[LogTrip Backend] ${warning}\n`);
    }
}
