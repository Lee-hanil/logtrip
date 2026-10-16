"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { filterParams } from "@/hooks/usePlaces";
import { type MapFilters, type PlaceCounts } from "@/types";

async function fetchPlaceCounts(filters: MapFilters): Promise<PlaceCounts> {
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000";
  const res = await fetch(`${backendUrl}/places/counts?${filterParams(filters)}`);
  if (!res.ok) throw new Error(`GET /places/counts failed: ${res.status}`);
  const data = (await res.json()) as PlaceCounts;
  if (!Array.isArray(data?.genres) || !Array.isArray(data?.regions)) throw new Error("GET /places/counts returned no counts");
  return data;
}

/**
 * 칩 개수 (GET /places/counts). 화면 범위와 상관없는 전국 집계라 필터가 바뀔 때만 새로 받음.
 * 받는 동안은 이전 숫자를 그대로 보여줌. 실패하면 null (칩은 숫자 없이 보임)
 */
export function usePlaceCounts(filters: MapFilters) {
  const query = useQuery({
    queryKey: ["placeCounts", filterParams(filters).toString()],
    queryFn: () => fetchPlaceCounts(filters),
    placeholderData: keepPreviousData,
    staleTime: 10 * 60 * 1000,
    retry: 1,
  });
  return {
    counts: query.data ?? null,
    // 지금 필터의 결과인지 (이전 필터의 숫자를 잠시 보여주는 중이면 false)
    isCurrent: query.data !== undefined && !query.isPlaceholderData,
  };
}
