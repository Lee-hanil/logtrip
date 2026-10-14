"use client";

import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/utils/api";
import { type AnchorItem, type StampProof, type StampVerifyResult } from "@/types";

/** 내 도장의 블록체인 증명 (펼쳤을 때만 받음) */
export function useStampProof(stampId: number, enabled: boolean) {
  return useQuery({
    queryKey: ["stampProof", stampId],
    queryFn: () => api<StampProof>(`/me/stamps/${stampId}/proof`),
    enabled,
    staleTime: 60 * 1000,
    retry: 1,
  });
}

/** 검증하기: 서버가 증명을 만들어 컨트랙트 verify를 부름 */
export function useVerifyStamp(stampId: number) {
  return useMutation({
    mutationFn: () => api<StampVerifyResult>(`/me/stamps/${stampId}/verify`, { method: "POST", json: {} }),
  });
}

/** 운영자: 날짜별 고정 기록 (최근 날짜부터) */
export function useAdminAnchors(enabled = true) {
  return useInfiniteQuery({
    queryKey: ["admin", "anchors"],
    queryFn: ({ pageParam }) =>
      api<{ items: AnchorItem[]; nextCursor: number | null }>(`/admin/anchors${pageParam ? `?cursor=${pageParam}` : ""}`),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
    retry: 1,
  });
}
