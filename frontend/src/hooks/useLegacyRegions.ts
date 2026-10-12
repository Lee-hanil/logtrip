"use client";

import { useQuery } from "@tanstack/react-query";
import { type LegacyRegion } from "@/types";

export const LEGACY_REGIONS_QUERY_KEY = ["regions", "v2"] as const;

const EMPTY_REGIONS: LegacyRegion[] = [];

async function fetchLegacyRegions(): Promise<LegacyRegion[]> {
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000";
  const res = await fetch(`${backendUrl}/v2/regions`);
  if (!res.ok) throw new Error(`GET /v2/regions failed: ${res.status}`);

  const data: unknown = await res.json();
  if (!Array.isArray(data)) throw new Error("GET /v2/regions returned non-array");

  return data as LegacyRegion[];
}

/**
 * v2 지역 목록(온체인 regionId). v2 여권·체크인·혜택 전용이며 7단계에서 제거합니다.
 * useLocations와 같은 캐시 정책을 쓰고, 실패 시 예비 목록 없이 에러 상태와 retry를 돌려줍니다.
 */
export function useLegacyRegions() {
  const query = useQuery({
    queryKey: LEGACY_REGIONS_QUERY_KEY,
    queryFn: fetchLegacyRegions,
    staleTime: Infinity,
    retry: 1,
  });

  return {
    regions: query.data ?? EMPTY_REGIONS,
    isError: query.isError,
    isRetrying: query.isFetching && query.isError,
    retry: () => {
      void query.refetch();
    },
  };
}
