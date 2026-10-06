// 스티커 핀 크기 계산. 다른 모듈을 import하지 않아 점검 스크립트에서도 그대로 씁니다.

// 핀 머리 반지름
export const PIN_RADIUS = 11;
export const PIN_SELECTED_RADIUS = 13.5;
// 기울기, 그림자, 선택 후광이 잘리지 않도록 둘레에 남기는 여백
export const PIN_PAD = 10;
// 지역을 고르면 그 지역 핀을 키우는 배율
export const REGION_PIN_SCALE = 1.25;

export interface PinGeometry {
  r: number; // 머리 반지름
  width: number; // 이미지 크기
  height: number;
  cx: number; // 머리 중심
  cy: number;
  tipY: number; // 핀 끝(좌표가 가리키는 점)
}

export function getPinGeometry(selected: boolean, scale = 1): PinGeometry {
  const r = (selected ? PIN_SELECTED_RADIUS : PIN_RADIUS) * scale;
  const width = Math.round(2 * (r + PIN_PAD));
  const cx = width / 2;
  const cy = r + PIN_PAD;
  const tipY = cy + r * 1.6;
  const height = Math.ceil(tipY + 4);
  return { r, width, height, cx, cy, tipY };
}

/** 핀 끝을 기준으로 눈에 보이는 핀이 차지하는 범위(px): 위로 얼마나 솟고, 좌우로 얼마나 퍼지는지 */
export function getPinExtent(selected: boolean, scale = 1): { above: number; halfWidth: number } {
  const { r } = getPinGeometry(selected, scale);
  // 머리 꼭대기(흰 테두리 포함)까지 2.6r + 1.5, 기울기 6°만큼 약간 더
  return { above: Math.ceil(r * 2.6 + 3), halfWidth: Math.ceil(r + 3) };
}
