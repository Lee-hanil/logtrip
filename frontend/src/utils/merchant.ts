import { type MerchantCategory, type MerchantStatus } from "@/types";

export const MERCHANT_CATEGORY_LABEL: Record<MerchantCategory, string> = {
  cafe: "카페",
  restaurant: "식당",
  stay: "숙소",
  activity: "체험",
  etc: "기타",
};

export const MERCHANT_STATUS_TEXT: Record<MerchantStatus, { title: string; body: string }> = {
  pending: { title: "승인을 기다리고 있어요", body: "운영자가 확인하면 가게 화면을 쓸 수 있어요." },
  approved: { title: "승인된 가게예요", body: "다음에 로그인하면 가게 계정으로 바뀌어요." },
  rejected: { title: "신청이 반려됐어요", body: "내용을 고쳐 다시 신청할 수 있어요." },
};
