"use client";

import { useMemo } from "react";
import { useAccount, useReadContracts } from "wagmi";
import { TRAVEL_LOG_ADDRESS, TRAVEL_LOG_ABI } from "@/config/contract";
import { useLegacyRegions } from "@/hooks/useLegacyRegions";

export interface OnchainRegionProgress {
  regionId: number;
  name: string;
  visited: number; // 방문한 서로 다른 명소 수 (컨트랙트 getRegionProgress)
  total: number; // 온체인에 등록된 이 지역 명소 수
  isMaster: boolean; // 컨트랙트 isRegionMaster
}

export type RegionProgressStatus = "disconnected" | "loading" | "error" | "ready";

const EMPTY: OnchainRegionProgress[] = [];

/**
 * 지역 진행도와 마스터 여부의 유일한 출처: 컨트랙트의 getRegionProgress, isRegionMaster.
 * 지역 목록과 regionId는 GET /v2/regions를 따르고, 프론트에서 대신 계산하지 않습니다.
 */
export function useRegionProgress() {
  const { address, isConnected } = useAccount();
  const { regions, isError: regionsError, retry: retryRegions } = useLegacyRegions();

  const contracts = useMemo(() => {
    if (!address) return [];
    return regions.flatMap((region) => [
      {
        address: TRAVEL_LOG_ADDRESS,
        abi: TRAVEL_LOG_ABI,
        functionName: "getRegionProgress",
        args: [address, region.regionId],
      },
      {
        address: TRAVEL_LOG_ADDRESS,
        abi: TRAVEL_LOG_ABI,
        functionName: "isRegionMaster",
        args: [address, region.regionId],
      },
    ]);
  }, [address, regions]);

  const { data, isLoading, isError, refetch } = useReadContracts({
    contracts,
    query: { enabled: Boolean(isConnected && address && contracts.length > 0) },
  });

  const failed = isError || regionsError || Boolean(data?.some((r) => r.status !== "success"));

  const status: RegionProgressStatus = !isConnected || !address
    ? "disconnected"
    : failed
      ? "error"
      : isLoading || regions.length === 0 || !data
        ? "loading"
        : "ready";

  const progress = useMemo(() => {
    if (status !== "ready" || !data) return EMPTY;
    return regions.map((region, index) => {
      const [visited, total] = data[index * 2].result as readonly [bigint, bigint];
      return {
        regionId: region.regionId,
        name: region.name,
        visited: Number(visited),
        total: Number(total),
        isMaster: Boolean(data[index * 2 + 1].result),
      };
    });
  }, [status, data, regions]);

  return {
    status,
    progress,
    retry: () => {
      if (regionsError) retryRegions();
      void refetch();
    },
    refetch: () => {
      void refetch();
    },
  };
}
