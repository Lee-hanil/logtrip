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
export function useSession() {
  const query = useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: fetchMe,
    staleTime: 60 * 1000,
    retry: 1,
  });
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
    onSettled: () => {
      queryClient.setQueryData(SESSION_QUERY_KEY, null);
      void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["merchant", "me"] });
      // 다른 계정으로 로그인했을 때 이전 사용자의 도장·발자국이 보이지 않게
      queryClient.removeQueries({ queryKey: ["passport"] });
    },
  });
}

export const ROLE_LABEL: Record<SessionUser["role"], string> = {
  traveler: "여행자",
  merchant: "가게",
  admin: "운영자",
};
