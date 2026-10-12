// 지역 컬러는 이 파일에서만 관리합니다.
// 지역 순서와 이름은 GET /regions 응답(shortName)을 따르고, 여기에는 색만 둡니다.
// 칩, 지도 마커, 진행도, 뱃지가 모두 getRegionColor()로 같은 색을 씁니다.
//
// fill: 스티커 채움색. 흰 테두리 위에서 서로 구분되도록 고른 채도 높은 색
//       (시·도 16곳 + 축제 레몬 사이 CIEDE2000 ΔE 14 이상)
// tint: 연한 배경(칩 비활성, 진행 바 트랙). fill을 흰색과 86% 섞은 색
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

// v3 시·도 (TourAPI 법정동 코드 기준, 키는 /regions의 shortName)
const REGION_COLORS: Record<string, RegionColor> = {
  서울: make("#F224A0", "#FDE0F2"),
  인천: make("#1D9FBF", "#DFF2F6"),
  경기: make("#A26DF2", "#F2EBFD"),
  강원: make("#1DBF6E", "#DFF6EB"),
  충북: make("#7EBF1D", "#EDF6DF"),
  충남: make("#39BFB2", "#E3F6F4"),
  대전: make("#F2A26D", "#FDF2EB"),
  세종: make("#C9F224", "#F7FDE0"),
  전북: make("#BF9739", "#F6F0E3"),
  전남광주: make("#24F24E", "#E0FDE6"),
  경북: make("#418DD9", "#E4EFFA"),
  대구: make("#F26DF2", "#FDEBFD"),
  울산: make("#6DF2BD", "#EBFDF6"),
  부산: make("#6DD8F2", "#EBFAFD"),
  경남: make("#F26D6D", "#FDEBEB"),
  제주: make("#D96A21", "#FAEAE0"),
};

// v2 지역 중 v3에 같은 이름이 없는 것 (v2 여권·혜택 화면용). 7단계에서 제거
const LEGACY_REGION_COLORS: Record<string, RegionColor> = {
  "경기·인천": make("#8C6BFF", "#EEE9FF"),
  충청: make("#9CCB2E", "#F0F7DD"),
  전주: make("#FF6A3D", "#FFE8E1"),
  전남: make("#14B8A6", "#DFF5F2"),
  경주: make("#C9A227", "#F6F0D9"),
};

// 축제 핀과 "진행 중"/"D-n" 배지: 레몬(하이라이트 색). 지역색과 겹치지 않음
export const FESTIVAL_COLOR: RegionColor = make("#FFE14D", "#FFFBE6");

// 이름이 없거나 위 표에 없는 지역
export const DEFAULT_REGION_COLOR: RegionColor = make("#A3A9BA", "#ECEEF3");

export function getRegionColor(name?: string | null): RegionColor {
  if (!name) return DEFAULT_REGION_COLOR;
  return REGION_COLORS[name] ?? LEGACY_REGION_COLORS[name] ?? DEFAULT_REGION_COLOR;
}
