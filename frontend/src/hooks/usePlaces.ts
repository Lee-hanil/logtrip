"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { type MapBbox, type MapFilters, type PlacesResponse } from "@/types";

const EMPTY: PlacesResponse = { places: [], total: 0, truncated: false };

// 지도를 조금만 움직였을 때 같은 요청이 되도록 범위를 바깥쪽으로 반올림 (소수 셋째 자리, 약 100m)
function roundBbox(b: MapBbox): MapBbox {
  const floor = (v: number) => Math.floor(v * 1000) / 1000;
  const ceil = (v: number) => Math.ceil(v * 1000) / 1000;
  return { swLat: floor(b.swLat), swLng: floor(b.swLng), neLat: ceil(b.neLat), neLng: ceil(b.neLng) };
}

/** 장르·시·도·시·군·구 필터 → 쿼리 (GET /places, GET /places/counts 공통) */
export function filterParams({ genres, region, sigungu }: MapFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (genres.length > 0) params.set("genre", genres.join(","));
  if (region) {
    params.set("region", region);
    if (sigungu) params.set("sigungu", sigungu);
  }
  return params;
}

async function fetchPlaces(bbox: MapBbox, filters: MapFilters): Promise<PlacesResponse> {
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000";
  const params = filterParams(filters);
  params.set("bbox", [bbox.swLat, bbox.swLng, bbox.neLat, bbox.neLng].join(","));
  const res = await fetch(`${backendUrl}/places?${params}`);
  if (!res.ok) throw new Error(`GET /places failed: ${res.status}`);
  const data = (await res.json()) as PlacesResponse;
  if (!Array.isArray(data?.places)) throw new Error("GET /places returned no places");
  return data;
}

/**
 * 지도 범위 안의 장소 (GET /places). 범위·필터가 바뀌면 새로 받고, 받는 동안은 이전 결과를 그대로 보여줌.
 * bbox가 null이면(지도가 아직 없음) 요청하지 않음.
 */
export function usePlaces(bbox: MapBbox | null, filters: MapFilters) {
  const rounded = bbox ? roundBbox(bbox) : null;
  const query = useQuery({
    queryKey: ["places", rounded, filterParams(filters).toString()],
    queryFn: () => fetchPlaces(rounded!, filters),
    enabled: rounded !== null,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  return {
    ...(query.data ?? EMPTY),
    // 처음 한 번 받기 전
    isLoading: query.isPending && rounded !== null,
    isFetching: query.isFetching,
    // 이전 결과도 없이 실패
    isError: query.isError && !query.data,
    isRetrying: query.isFetching && query.isError,
    retry: () => {
      void query.refetch();
    },
  };
}
