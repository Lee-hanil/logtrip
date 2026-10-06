// 지역 맞춤과 명소 중심 이동 계산.
// 칩 줄과 하단 시트에 가리지 않는 "보이는 영역" 안에 핀과 라벨이 모두 들어오는 가장 가까운 레벨을 고릅니다.
// 카카오 지도는 레벨이 하나 오를 때마다 픽셀 배율이 정확히 절반이 되므로,
// 한 레벨에서 잰 화면 좌표만 있으면 다른 레벨의 좌표를 계산할 수 있습니다.
// 다른 모듈을 import하지 않아(상대 경로 제외) 점검 스크립트에서도 그대로 씁니다.

import { getPinExtent, REGION_PIN_SCALE } from "./pinGeometry";
import { LABEL_GAP, LABEL_HEIGHT, estimateLabelWidth } from "./mapLabels";

// 이보다 가깝게(작은 레벨) 확대하지 않음
export const MIN_FIT_LEVEL = 5;
export const MAX_FIT_LEVEL = 14;
// 카드·마커로 명소에 다가갈 때의 레벨
export const SPOT_FOCUS_LEVEL = 5;

const EDGE_GAP = 24;
// 시트를 펼쳐 둔 경우에도 지도가 너무 좁아지지 않도록, 아래 가림은 지도 높이의 이 비율까지만 반영
const MAX_BOTTOM_COVER_RATIO = 0.55;
// 넓은 화면에서 시트는 떠 있는 탭바 위(바닥에서 96px)에 있음
const DESKTOP_SHEET_BOTTOM = 96;
export const DESKTOP_MIN_WIDTH = 640;

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * 지도 컨테이너 기준 보이는 영역.
 * 위: 진행 바·칩 줄 아래 + 24px / 아래: 시트(현재 스냅 높이) 위 + 24px / 좌우: 24px
 */
export function getVisibleRect({
  width,
  height,
  chipsBottom,
  sheetHeight,
}: {
  width: number;
  height: number;
  chipsBottom: number; // 컨테이너 위에서 칩 줄 아래 끝까지
  sheetHeight: number; // 지금 스냅 상태에서 시트가 보이는 높이
}): Rect {
  const sheetBottom = width >= DESKTOP_MIN_WIDTH ? DESKTOP_SHEET_BOTTOM : 0;
  const bottomCover = Math.min(sheetBottom + sheetHeight, height * MAX_BOTTOM_COVER_RATIO);
  return {
    left: EDGE_GAP,
    top: chipsBottom + EDGE_GAP,
    right: width - EDGE_GAP,
    bottom: height - bottomCover - EDGE_GAP,
  };
}

export interface FitItem {
  // 기준 레벨에서의 화면 좌표(핀 끝)
  x: number;
  y: number;
  name: string;
  selected: boolean;
  labelWidth?: number; // 실제로 잰 라벨 너비가 있으면
}

/** 핀 끝을 기준으로 핀 + 아래 라벨이 차지하는 상자 (지역 선택 상태 크기) */
export function getItemExtent(item: FitItem) {
  const pin = getPinExtent(item.selected, REGION_PIN_SCALE);
  const halfLabel = (item.labelWidth ?? estimateLabelWidth(item.name)) / 2;
  const half = Math.max(pin.halfWidth, halfLabel);
  return { left: half, right: half, top: pin.above, bottom: LABEL_GAP + LABEL_HEIGHT };
}

export interface FitResult {
  level: number;
  // 기준 레벨 화면 좌표로 나타낸 새 지도 중심 (coordsFromContainerPoint에 넘김)
  centerX: number;
  centerY: number;
  // 고른 레벨에서 모든 상자를 감싼 범위가 보이는 영역 안에 남기는 여백(px). 음수면 넘침
  slack: { left: number; top: number; right: number; bottom: number };
}

/**
 * 모든 핀과 라벨이 보이는 영역 안에 들어가는 가장 가까운 레벨(MIN_FIT_LEVEL 이상)과, 그 범위를 영역 가운데에 놓는 지도 중심.
 * 다 들어가는 레벨이 없으면 MAX_FIT_LEVEL을 씁니다.
 */
export function fitItems({
  items,
  refLevel,
  viewport,
  rect,
}: {
  items: FitItem[];
  refLevel: number;
  viewport: { width: number; height: number };
  rect: Rect;
}): FitResult {
  const rectW = rect.right - rect.left;
  const rectH = rect.bottom - rect.top;
  const extents = items.map(getItemExtent);

  const measure = (level: number) => {
    // 기준 레벨 1px이 이 레벨에서 몇 px인지
    const s = Math.pow(2, refLevel - level);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    items.forEach((item, i) => {
      const e = extents[i];
      minX = Math.min(minX, item.x * s - e.left);
      maxX = Math.max(maxX, item.x * s + e.right);
      minY = Math.min(minY, item.y * s - e.top);
      maxY = Math.max(maxY, item.y * s + e.bottom);
    });
    return { s, minX, maxX, minY, maxY };
  };

  let level = MAX_FIT_LEVEL;
  for (let l = MIN_FIT_LEVEL; l <= MAX_FIT_LEVEL; l++) {
    const m = measure(l);
    if (m.maxX - m.minX <= rectW && m.maxY - m.minY <= rectH) {
      level = l;
      break;
    }
  }

  const { s, minX, maxX, minY, maxY } = measure(level);
  // 상자 범위의 가운데가 보이는 영역의 가운데에 오도록 화면 이동량을 정함
  const shiftX = (rect.left + rect.right) / 2 - (minX + maxX) / 2;
  const shiftY = (rect.top + rect.bottom) / 2 - (minY + maxY) / 2;
  // 새 레벨에서 화면 가운데에 오는 점을 기준 레벨 좌표로 되돌림
  const centerX = (viewport.width / 2 - shiftX) / s;
  const centerY = (viewport.height / 2 - shiftY) / s;

  const slackX = (rectW - (maxX - minX)) / 2;
  const slackY = (rectH - (maxY - minY)) / 2;
  return { level, centerX, centerY, slack: { left: slackX, right: slackX, top: slackY, bottom: slackY } };
}

/**
 * 한 명소를 targetLevel에서 보이는 영역의 가운데에 놓는 지도 중심(기준 레벨 화면 좌표).
 * point: 기준 레벨에서 그 명소의 화면 좌표
 */
export function centerOnPoint({
  point,
  refLevel,
  targetLevel,
  viewport,
  rect,
}: {
  point: { x: number; y: number };
  refLevel: number;
  targetLevel: number;
  viewport: { width: number; height: number };
  rect: Rect;
}): { centerX: number; centerY: number } {
  // 목표 레벨 1px이 기준 레벨에서 몇 px인지
  const k = Math.pow(2, targetLevel - refLevel);
  const targetX = (rect.left + rect.right) / 2;
  const targetY = (rect.top + rect.bottom) / 2;
  return {
    centerX: point.x + (viewport.width / 2 - targetX) * k,
    centerY: point.y + (viewport.height / 2 - targetY) * k,
  };
}
