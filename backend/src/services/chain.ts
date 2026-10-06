import { createPublicClient, http, parseAbi } from "viem";

const HAS_VISITED_ABI = parseAbi([
  "function hasVisited(address user, uint256 locationId) view returns (bool)",
]);

export type HasVisitedFn = (user: `0x${string}`, locationId: number) => Promise<boolean>;

/**
 * TravelLog.hasVisited(user, locationId)를 RPC로 조회하는 함수를 만든다.
 */
export function createHasVisitedReader(params: {
  rpcUrl: string;
  contractAddress: `0x${string}`;
}): HasVisitedFn {
  const client = createPublicClient({ transport: http(params.rpcUrl) });

  return async (user, locationId) => {
    return client.readContract({
      address: params.contractAddress,
      abi: HAS_VISITED_ABI,
      functionName: "hasVisited",
      args: [user, BigInt(locationId)],
    });
  };
}
