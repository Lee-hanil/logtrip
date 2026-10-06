"use client";

import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { type LocationItem } from "@/types";

export const LOCATIONS_QUERY_KEY = ["locations"] as const;

// 로딩/에러 중에도 같은 참조를 돌려줘 useMemo/useEffect 의존성이 매 렌더 바뀌지 않게 함
const EMPTY_LOCATIONS: LocationItem[] = [];

async function fetchLocations(): Promise<LocationItem[]> {
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000";
  const res = await fetch(`${backendUrl}/locations`);
  if (!res.ok) throw new Error(`GET /locations failed: ${res.status}`);

  const data: unknown = await res.json();
  if (!Array.isArray(data)) throw new Error("GET /locations returned non-array");

  // 응답을 가공하지 않고 그대로 전달 (region 등 백엔드가 추가하는 필드 유지)
  return data as LocationItem[];
}

/**
 * 명소 목록의 유일한 출처. 모든 페이지가 같은 React Query 캐시를 공유하고,
 * 실패 시 예비 목록 없이 에러 상태와 retry를 돌려줍니다.
 */
export function useLocations() {
  const query = useQuery({
    queryKey: LOCATIONS_QUERY_KEY,
    queryFn: fetchLocations,
    staleTime: Infinity,
    retry: 1,
  });

  const locations = query.data;

  const getLocation = useCallback(
    (id: number) => locations?.find((loc) => loc.id === id),
    [locations]
  );

  return {
    locations: locations ?? EMPTY_LOCATIONS,
    isLoading: query.isPending,
    isError: query.isError,
    isRetrying: query.isFetching && query.isError,
    retry: () => {
      void query.refetch();
    },
    getLocation,
  };
}
