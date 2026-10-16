"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FootprintEntry, type MyStamp, type Page, type Passport } from "@/types";
import { api } from "@/utils/api";

export const PASSPORT_QUERY_KEY = ["passport"] as const;

/**
 * 내 여권: 장소별 도장, 지역 마스터 진행률, 발자국 잔액·오늘 남은 수. 로그인했을 때만 부름.
 * 체크인하면 PASSPORT_QUERY_KEY를 무효화합니다.
 */
export function usePassport(enabled = true) {
  return useQuery({
    queryKey: PASSPORT_QUERY_KEY,
    queryFn: () => api<Passport>("/me/passport"),
    enabled,
    staleTime: 30 * 1000,
    retry: 1,
  });
}

/** 한 장소의 내 도장 기록 (최신순, 최대 50개) */
export function useMyPlaceStamps(placeId: number | null) {
  return useQuery({
    queryKey: [...PASSPORT_QUERY_KEY, "stamps", placeId],
    queryFn: () => api<Page<MyStamp>>(`/me/stamps?placeId=${placeId}&limit=50`),
    enabled: placeId !== null,
    retry: 1,
  });
}

/** 발자국 원장 내역 (최신순, 더 보기) */
export function useFootprintHistory(enabled = true) {
  return useInfiniteQuery({
    queryKey: [...PASSPORT_QUERY_KEY, "footprints"],
    queryFn: ({ pageParam }) =>
      api<Page<FootprintEntry> & { balance: number }>(`/me/footprints?limit=20${pageParam ? `&cursor=${pageParam}` : ""}`),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
    retry: 1,
  });
}

/** 피드 공개 켜기/끄기 */
export function useToggleShare() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, shared }: { id: number; shared: boolean }) =>
      api<{ id: number; shared: boolean }>(`/stamps/${id}`, { method: "PATCH", json: { shared } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [...PASSPORT_QUERY_KEY, "stamps"] });
      void queryClient.invalidateQueries({ queryKey: ["feed"] });
    },
  });
}
