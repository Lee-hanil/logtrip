"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type AdminMerchant,
  type AdminRedemption,
  type Campaign,
  type CouponOp,
  type MerchantRedemption,
  type MerchantStatus,
  type MyCoupons,
  type RedeemResult,
  type ShopResponse,
  type SwapOptions,
} from "@/types";
import { api } from "@/utils/api";
import { PASSPORT_QUERY_KEY } from "@/hooks/usePassport";

export const SHOP_QUERY_KEY = ["coupons", "shop"] as const;
export const MY_COUPONS_QUERY_KEY = ["coupons", "mine"] as const;

/** 쿠폰샵: 로그인 안 해도 목록은 보임 (받을 수 있는지는 로그인해야 계산) */
export function useCouponShop() {
  return useQuery({ queryKey: SHOP_QUERY_KEY, queryFn: () => api<ShopResponse>("/coupons/shop"), retry: 1 });
}

/** 쿠폰함. 처리 중인 받기가 있으면 3초마다 다시 봄 */
export function useMyCoupons(enabled = true) {
  return useQuery({
    queryKey: MY_COUPONS_QUERY_KEY,
    queryFn: () => api<MyCoupons>("/me/coupons"),
    enabled,
    retry: 1,
    refetchInterval: (query) => ((query.state.data?.processing.length ?? 0) > 0 ? 3000 : false),
  });
}

/**
 * 쿠폰 받기: 클릭 한 번에 멱등 키 하나 (같은 키로 다시 보내면 서버가 같은 작업을 돌려줌)
 */
export function useClaimCoupon() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ campaignId, idempotencyKey }: { campaignId: number; idempotencyKey: string }) =>
      api<{ op: CouponOp }>("/coupons/claim", {
        method: "POST",
        json: { campaignId },
        headers: { "Idempotency-Key": idempotencyKey },
      }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SHOP_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: PASSPORT_QUERY_KEY });
    },
  });
}

/** 받기 진행 상태: 끝날 때까지 2초마다 */
export function useCouponOp(id: number | null) {
  return useQuery({
    queryKey: ["coupons", "op", id],
    queryFn: () => api<{ op: CouponOp }>(`/coupons/ops/${id}`).then((r) => r.op),
    enabled: id !== null,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "confirmed" || status === "refunded" || status === "failed" ? false : 2000;
    },
  });
}

// ── 가게·운영자 ──

export function useMerchantCampaigns(enabled = true) {
  return useQuery({
    queryKey: ["campaigns", "mine"],
    queryFn: () => api<{ campaigns: Campaign[]; costs: { LIGHT: number; MEAL: number; STAY: number } }>("/merchant/campaigns"),
    enabled,
    retry: 1,
  });
}

export function useAdminMerchants(status: MerchantStatus, enabled = true) {
  return useQuery({
    queryKey: ["admin", "merchants", status],
    queryFn: () => api<{ merchants: AdminMerchant[] }>(`/admin/merchants?status=${status}`),
    enabled,
    retry: 1,
  });
}

export function useAdminCampaigns(status: Campaign["status"], enabled = true) {
  return useQuery({
    queryKey: ["admin", "campaigns", status],
    queryFn: () => api<{ campaigns: Campaign[] }>(`/admin/campaigns?status=${status}`),
    enabled,
    retry: 1,
    // 승인 뒤 온체인 등록이 끝날 때까지 다시 봄
    refetchInterval: (query) =>
      query.state.data?.campaigns.some((c) => c.chainStatus === "queued" || c.chainStatus === "submitted") ? 4000 : false,
  });
}

/** 운영자 승인·거절 (가게·캠페인 공통) */
export function useReview(kind: "merchants" | "campaigns") {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision, note }: { id: number; decision: "approve" | "reject"; note?: string }) =>
      api(`/admin/${kind}/${id}/${decision}`, { method: "POST", json: note ? { note } : {} }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["admin", kind] }),
  });
}

// ── 바꾸기·쓰기 (5b) ──

export function useSwapOptions(couponId: number | null) {
  return useQuery({
    queryKey: ["coupons", "swap-options", couponId],
    queryFn: () => api<SwapOptions>(`/coupons/${couponId}/swap-options`),
    enabled: couponId !== null,
    retry: 1,
  });
}

export function useSwapCoupon() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ couponId, toCampaignId, idempotencyKey }: { couponId: number; toCampaignId: number; idempotencyKey: string }) =>
      api<{ op: CouponOp }>(`/coupons/${couponId}/swap`, { method: "POST", json: { toCampaignId }, headers: { "Idempotency-Key": idempotencyKey } }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["coupons"] }),
  });
}

/** QR 일회용 토큰 (새로 받으면 이전 것은 무효) */
export function useRedeemToken() {
  return useMutation({
    mutationFn: (couponId: number) => api<{ token: string; expiresAt: string }>(`/coupons/${couponId}/redeem-token`, { method: "POST", json: {} }),
  });
}

/** QR 화면에서 사용 처리됐는지 2초마다 확인 */
export function useCouponStatus(couponId: number | null, enabled: boolean) {
  return useQuery({
    queryKey: ["coupons", "status", couponId],
    queryFn: () => api<{ status: MyCoupons["coupons"][number]["status"]; locked: boolean; redeemedAt: string | null }>(`/coupons/${couponId}/status`),
    enabled: enabled && couponId !== null,
    refetchInterval: (query) => (query.state.data?.status === "redeemed" ? false : 2000),
  });
}

export function useMerchantRedeem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (token: string) => api<{ redeemed: RedeemResult }>("/merchant/redeem", { method: "POST", json: { token } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["merchant", "redemptions"] }),
  });
}

export function useMerchantRedemptions(enabled = true) {
  return useQuery({
    queryKey: ["merchant", "redemptions"],
    queryFn: () => api<{ redemptions: MerchantRedemption[] }>("/merchant/redemptions"),
    enabled,
    retry: 1,
    refetchInterval: (query) => (query.state.data?.redemptions.some((r) => r.chain === "recording") ? 5000 : false),
  });
}

export function useAdminRedemptions(all: boolean, enabled = true) {
  return useQuery({
    queryKey: ["admin", "redemptions", all],
    queryFn: () => api<{ redemptions: AdminRedemption[] }>(`/admin/redemptions${all ? "?status=all" : ""}`),
    enabled,
    retry: 1,
  });
}

export function useRetryRedemption() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (opId: number) => api(`/admin/redemptions/${opId}/retry`, { method: "POST", json: {} }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["admin", "redemptions"] }),
  });
}
