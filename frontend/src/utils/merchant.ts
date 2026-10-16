import {
  type CampaignChainStatus,
  type CampaignStatus,
  type CouponTier,
  type MerchantCategory,
  type MerchantStatus,
  type ShopReason,
} from "@/types";

export const MERCHANT_CATEGORY_LABEL: Record<MerchantCategory, string> = {
  cafe: "카페",
  restaurant: "식당",
  stay: "숙소",
  activity: "체험",
  etc: "기타",
};

export const MERCHANT_STATUS_TEXT: Record<MerchantStatus, { title: string; body: string }> = {
  pending: { title: "승인을 기다리고 있어요", body: "운영자가 확인하면 가게 화면을 쓸 수 있어요." },
  approved: { title: "승인된 가게예요", body: "내 캠페인에서 쿠폰 캠페인을 신청할 수 있어요." },
  rejected: { title: "신청이 반려됐어요", body: "내용을 고쳐 다시 신청할 수 있어요." },
};


export const TIER_LABEL: Record<CouponTier, string> = {
  LIGHT: "가벼운 혜택",
  MEAL: "식사 혜택",
  STAY: "숙소 혜택",
  SPECIAL: "특별 혜택",
};

export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatus, string> = {
  pending: "승인 대기",
  approved: "승인됨",
  rejected: "반려됨",
};

export const CHAIN_STATUS_LABEL: Record<CampaignChainStatus, string> = {
  none: "준비 전",
  queued: "등록 대기",
  submitted: "등록 중",
  created: "받기 가능",
  failed: "등록 실패",
};

export const SHOP_REASON_TEXT: Record<ShopReason, string> = {
  LOGIN_REQUIRED: "로그인하면 받을 수 있어요",
  INSUFFICIENT_FOOTPRINTS: "발자국이 모자라요",
  CONDITION_NOT_MET: "조건을 채우면 받을 수 있어요",
  SOLD_OUT: "남은 쿠폰이 없어요",
  CAMPAIGN_NOT_AVAILABLE: "아직 받을 수 없어요",
  CAMPAIGN_NOT_STARTED: "아직 받을 수 있는 기간이 아니에요",
  CAMPAIGN_ENDED: "받을 수 있는 기간이 끝났어요",
};

export const BASESCAN_TX = (hash: string) => `https://sepolia.basescan.org/tx/${hash}`;

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" });
}

export const SWAP_BLOCKED_TEXT: Record<"COUPON_NOT_ACTIVE" | "COUPON_LOCKED" | "SWAP_PERIOD_ENDED", string> = {
  COUPON_NOT_ACTIVE: "이미 쓰거나 바꿨거나 사용 기간이 끝난 쿠폰이에요.",
  COUPON_LOCKED: "지금 바꾸는 중이에요.",
  SWAP_PERIOD_ENDED: "받기 기간이 끝난 쿠폰은 바꿀 수 없어요. 사용 마감 전까지 그대로 쓸 수 있어요.",
};

/** 카카오맵 링크: 좌표가 있으면 그 지점, 없으면 주소 검색 */
export function kakaoMapUrl(merchant: { name: string; address: string; lat: number | null; lng: number | null }): string {
  if (merchant.lat !== null && merchant.lng !== null) {
    return `https://map.kakao.com/link/map/${encodeURIComponent(merchant.name)},${merchant.lat},${merchant.lng}`;
  }
  return `https://map.kakao.com/link/search/${encodeURIComponent(merchant.address)}`;
}

/** tel: 링크용 (숫자와 +만) */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^0-9+]/g, "")}`;
}
