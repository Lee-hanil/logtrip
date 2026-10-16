"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { type FeedItem, type Page, type PlaceItem } from "@/types";
import { ApiError, api } from "@/utils/api";

/** 장소 하나 (GET /places/:id). 없는 장소면 data가 null */
export function usePlace(id: number) {
  return useQuery({
    queryKey: ["place", id],
    queryFn: async () => {
      try {
        return await api<PlaceItem>(`/places/${id}`);
      } catch (err) {
        if (err instanceof ApiError && (err.status === 404 || err.status === 400)) return null;
        throw err;
      }
    },
    enabled: Number.isInteger(id) && id > 0,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}

/** 장소별 피드: 공개한 도장만 최신순 (로그인 없이 볼 수 있음) */
export function usePlaceFeed(placeId: number) {
  return useInfiniteQuery({
    queryKey: ["feed", placeId],
    queryFn: ({ pageParam }) =>
      api<Page<FeedItem>>(`/places/${placeId}/feed?limit=20${pageParam ? `&cursor=${pageParam}` : ""}`),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: Number.isInteger(placeId) && placeId > 0,
    retry: 1,
  });
}
