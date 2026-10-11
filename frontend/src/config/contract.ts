import travelLogMetadata from "../../../shared/TravelLog.json";

export const TRAVEL_LOG_ADDRESS = (
  process.env.NEXT_PUBLIC_CONTRACT_ADDRESS ||
  travelLogMetadata.address ||
  "0x5cc7312f0a38422A93240D35f31b200066b92771"
) as `0x${string}`;

export const TRAVEL_LOG_ABI = travelLogMetadata.abi;

// Sepolia에 배포된 트랜잭션의 블록 번호 (이벤트 필터링 fromBlock용). 새로 배포하면 함께 바꿔야 함
export const DEPLOYMENT_BLOCK: bigint | null = 11825509n;

export const SEPOLIA_CHAIN_ID = 11155111;
