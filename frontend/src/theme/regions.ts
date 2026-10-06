// 지역 컬러는 이 파일에서만 관리합니다.
// 지역 순서와 이름은 GET /regions 응답을 따르고, 여기에는 색만 둡니다.
// 칩, 지도 마커, 진행도, 뱃지가 모두 getRegionColor()로 같은 색을 씁니다.
//
// fill: 스티커 채움색. 흰 테두리 위에서 서로 구분되도록 고른 채도 높은 파스텔
//       (지역끼리 CIEDE2000 ΔE 15 이상)
// tint: 연한 배경(칩 비활성, 진행 바 트랙)
// on:   fill 위 글자색. 모든 fill에서 잉크 네이비가 4.5:1 이상이라 하나로 씁니다.

export interface RegionColor {
  fill: string;
  tint: string;
  on: string;
}

const INK = "#14193A";

function make(fill: string, tint: string): RegionColor {
  return { fill, tint, on: INK };
}

const REGION_COLORS: Record<string, RegionColor> = {
  강원: make("#2FBF71", "#E3F6EC"),
  서울: make("#FF4F8B", "#FFE5EE"),
  "경기·인천": make("#8C6BFF", "#EEE9FF"),
  충청: make("#9CCB2E", "#F0F7DD"),
  전주: make("#FF6A3D", "#FFE8E1"),
  전남: make("#14B8A6", "#DFF5F2"),
  경주: make("#C9A227", "#F6F0D9"),
  대구: make("#D957D6", "#F9E6F9"),
  부산: make("#2FA8F5", "#E2F2FE"),
  경남: make("#5FD0E0", "#E3F7FA"),
  제주: make("#FF9A1F", "#FFF0DC"),
};

// 이름이 없거나 위 표에 없는 지역
export const DEFAULT_REGION_COLOR: RegionColor = make("#A3A9BA", "#ECEEF3");

export function getRegionColor(name?: string | null): RegionColor {
  if (!name) return DEFAULT_REGION_COLOR;
  return REGION_COLORS[name] ?? DEFAULT_REGION_COLOR;
}
