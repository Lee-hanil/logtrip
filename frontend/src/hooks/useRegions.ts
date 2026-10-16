"use client";

import { useQuery } from "@tanstack/react-query";
import { type Region } from "@/types";

export const REGIONS_QUERY_KEY = ["regions"] as const;

const EMPTY_REGIONS: Region[] = [];

async function fetchRegions(): Promise<Region[]> {
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000";
  const res = await fetch(`${backendUrl}/regions`);
  if (!res.ok) throw new Error(`GET /regions failed: ${res.status}`);

  const data: unknown = await res.json();
  if (!Array.isArray(data)) throw new Error("GET /regions returned non-array");

  return data as Region[];
}

/**
 * 시·도 목록(지도 칩 순서, 장소 수, 진행 중·예정 축제 수, 범위). 축제 수가 날짜에 따라 바뀌므로 10분마다 새로 받음.
 * 실패 시 예비 목록 없이 에러 상태와 retry를 돌려줍니다.
 */
export function useRegions() {
  const query = useQuery({
    queryKey: REGIONS_QUERY_KEY,
    queryFn: fetchRegions,
    staleTime: 10 * 60 * 1000,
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
