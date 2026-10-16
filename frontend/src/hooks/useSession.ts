"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BACKEND_URL } from "@/config/backend";
import { type SessionUser } from "@/types";

export const SESSION_QUERY_KEY = ["me"] as const;

async function fetchMe(): Promise<SessionUser | null> {
  const res = await fetch(`${BACKEND_URL}/auth/me`, { credentials: "include" });
  if (!res.ok) throw new Error(`GET /auth/me failed: ${res.status}`);
  const data = (await res.json()) as { user: SessionUser | null };
  return data.user;
}

/**
 * 로그인 상태의 유일한 출처. 세션은 백엔드 httpOnly 쿠키라 프론트는 /auth/me로만 확인합니다.
 * status: loading(확인 중) / error(서버에 못 물어봄) / guest / user
 */
const sessionQuery = {
  queryKey: SESSION_QUERY_KEY,
  queryFn: fetchMe,
  staleTime: 60 * 1000,
  retry: 1,
};

export function useSession() {
  const query = useQuery(sessionQuery);
  const user = query.data ?? null;
  const status = query.isPending ? "loading" : query.isError ? "error" : user ? "user" : "guest";
  return {
    user,
    status,
    refetch: () => {
      void query.refetch();
    },
  } as const;
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      // JSON으로 보내야 서버가 받음 (CSRF 방어)
      const res = await fetch(`${BACKEND_URL}/auth/logout`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!res.ok) throw new Error(`POST /auth/logout failed: ${res.status}`);
    },
    // 이전 사용자의 여권·쿠폰·가게 정보가 남지 않게 캐시를 모두 비우고 세션만 다시 받음.
    // 화면에 떠 있던 useSession은 다음 렌더(메뉴 닫기·이동)에서 새로 받은 세션을 읽음
    onSettled: async () => {
      queryClient.clear();
      await queryClient.fetchQuery({ ...sessionQuery, staleTime: 0 }).catch(() => undefined);
    },
  });
}

export const ROLE_LABEL: Record<SessionUser["role"], string> = {
  traveler: "여행자",
  merchant: "가게",
  admin: "운영자",
};
