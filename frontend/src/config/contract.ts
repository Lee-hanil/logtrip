import { type Abi } from "viem";
import { sepolia } from "wagmi/chains";
import travelLogMetadata from "../../../shared/TravelLog.json";

// shared/TravelLog.json이 주소, 배포 블록, 체인, ABI의 단일 기준 (contracts의 npm run export:shared가 생성).
// 아래 환경변수는 지정됐을 때만 덮어쓰고, 덮어쓰면 콘솔에 경고를 남깁니다.

const envAddress = process.env.NEXT_PUBLIC_CONTRACT_ADDRESS?.trim();
const envDeployBlock = process.env.NEXT_PUBLIC_DEPLOY_BLOCK?.trim();

// 같은 값이어도 경고: 다음 export로 shared가 바뀌어도 이 값이 남아 옛 배포를 계속 가리키게 됨
const PINNED_HINT = "shared가 바뀌어도 이 값이 남으니, 필요 없으면 .env.local에서 지우세요.";

if (envAddress) {
  console.warn(
    envAddress.toLowerCase() === travelLogMetadata.address.toLowerCase()
      ? `[LogTrip] NEXT_PUBLIC_CONTRACT_ADDRESS가 shared 주소와 같은 값으로 고정돼 있어요. ${PINNED_HINT}`
      : `[LogTrip] NEXT_PUBLIC_CONTRACT_ADDRESS가 shared 주소(${travelLogMetadata.address}) 대신 ${envAddress}를 써요.`
  );
}

export const TRAVEL_LOG_ADDRESS = (envAddress || travelLogMetadata.address) as `0x${string}`;

// JSON에서 읽어 리터럴 타입이 없으므로 Abi로 지정 (결과 타입은 호출하는 쪽에서 맞춤)
export const TRAVEL_LOG_ABI = travelLogMetadata.abi as Abi;

// 피드 이벤트 조회 시작 블록. 숫자가 아니면 null (피드에 "시작 블록이 설정되지 않았어요")
function resolveDeployBlock(): bigint | null {
  if (envDeployBlock) {
    if (/^\d+$/.test(envDeployBlock)) {
      console.warn(
        envDeployBlock === String(travelLogMetadata.deployBlock)
          ? `[LogTrip] NEXT_PUBLIC_DEPLOY_BLOCK이 shared 배포 블록과 같은 값으로 고정돼 있어요. ${PINNED_HINT}`
          : `[LogTrip] NEXT_PUBLIC_DEPLOY_BLOCK이 shared 배포 블록(${travelLogMetadata.deployBlock}) 대신 ${envDeployBlock}을 써요.`
      );
      return BigInt(envDeployBlock);
    }
    console.warn(`[LogTrip] NEXT_PUBLIC_DEPLOY_BLOCK(${envDeployBlock})이 숫자가 아니라 무시해요.`);
  }
  const shared: unknown = travelLogMetadata.deployBlock;
  return typeof shared === "number" && Number.isInteger(shared) && shared >= 0 ? BigInt(shared) : null;
}

export const DEPLOYMENT_BLOCK: bigint | null = resolveDeployBlock();

// 앱은 wagmi 설정상 Sepolia만 지원. shared의 체인이 다르면 경고
export const SEPOLIA_CHAIN_ID = sepolia.id;
if (travelLogMetadata.chainId !== SEPOLIA_CHAIN_ID) {
  console.warn(
    `[LogTrip] shared/TravelLog.json의 chainId(${travelLogMetadata.chainId})가 Sepolia(${SEPOLIA_CHAIN_ID})가 아니에요.`
  );
}
