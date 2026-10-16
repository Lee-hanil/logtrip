import { type FootprintReason, type FootprintStatus, type VerifyReason } from "@/types";

// 발자국을 못 받은 이유 (체크인 결과)
export const FOOTPRINT_REASON_TEXT: Record<FootprintReason, string> = {
  no_photo: "사진 없이 찍어서 발자국은 받지 못했어요.",
  photo_rejected: "사진 확인을 통과하지 못해 발자국은 받지 못했어요.",
  revisit: "이 장소에서는 이미 발자국을 받았어요. 발자국은 장소마다 한 번이에요.",
  daily_limit: "오늘 받을 수 있는 발자국을 다 받았어요. 내일 다시 모을 수 있어요.",
};

// 사진 판정으로 발자국을 못 받은 이유 (footprint_reason이 photo_rejected일 때 더 구체적으로)
export const PHOTO_REJECT_TEXT: Partial<Record<VerifyReason, string>> = {
  duplicate_exact: "이미 올라온 적 있는 사진이라 발자국은 받지 못했어요. 그 자리에서 새로 찍어야 받을 수 있어요.",
  duplicate_near: "이미 올라온 사진과 거의 같아서 발자국은 받지 못했어요. 그 자리에서 새로 찍어야 받을 수 있어요.",
  low_similarity: "사진에서 장소를 알아보기 어려워 발자국은 받지 못했어요. 다음에 다시 찍으면 받을 수 있어요.",
  screen_suspect: "화면을 찍은 사진 같아서 발자국은 받지 못했어요. 다음에 장소를 직접 찍으면 받을 수 있어요.",
};

export const FOOTPRINT_PENDING_TEXT = "사진 확인 중이에요. 확인되면 발자국이 들어와요.";

/** 발자국을 못 받았거나 보류된 이유 한 문장 (지급됐으면 null) */
export function footprintMessage(
  status: FootprintStatus,
  reason: FootprintReason | null,
  verifyReason: VerifyReason | null
): string | null {
  if (status === "granted") return null;
  if (status === "pending") return FOOTPRINT_PENDING_TEXT;
  if (reason === "photo_rejected" && verifyReason && PHOTO_REJECT_TEXT[verifyReason]) return PHOTO_REJECT_TEXT[verifyReason]!;
  return reason ? FOOTPRINT_REASON_TEXT[reason] : null;
}

// 여권 기록 옆에 붙는 짧은 표시
export const FOOTPRINT_REASON_SHORT: Record<FootprintReason, string> = {
  no_photo: "사진 없음",
  photo_rejected: "발자국 미지급",
  revisit: "다시 방문",
  daily_limit: "오늘 한도",
};

// 운영자 화면의 사유 이름
export const VERIFY_REASON_LABEL: Record<VerifyReason, string> = {
  duplicate_exact: "같은 사진",
  duplicate_near: "거의 같은 사진",
  low_similarity: "유사도 낮음",
  screen_suspect: "화면 촬영 의심",
  no_reference: "기준 사진 없음",
  analysis_failed: "분석 실패(재검사 중)",
  analysis_unavailable: "분석 불가로 지급",
};
