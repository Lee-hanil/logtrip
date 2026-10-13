import { type FootprintReason } from "@/types";

// 발자국을 못 받은 이유 (체크인 결과, 여권 기록)
export const FOOTPRINT_REASON_TEXT: Record<FootprintReason, string> = {
  no_photo: "사진 없이 찍어서 발자국은 받지 못했어요.",
  photo_rejected: "이미 올라온 적 있는 사진이라 발자국은 받지 못했어요. 그 자리에서 새로 찍어야 받을 수 있어요.",
  revisit: "이 장소에서는 이미 발자국을 받았어요. 발자국은 장소마다 한 번이에요.",
  daily_limit: "오늘 받을 수 있는 발자국을 다 받았어요. 내일 다시 모을 수 있어요.",
};

// 여권 기록 옆에 붙는 짧은 표시
export const FOOTPRINT_REASON_SHORT: Record<FootprintReason, string> = {
  no_photo: "사진 없음",
  photo_rejected: "사진 중복",
  revisit: "다시 방문",
  daily_limit: "오늘 한도",
};
