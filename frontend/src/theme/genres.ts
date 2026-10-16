// 지도 장르 색은 이 파일에서만 관리합니다. 장르 키와 순서는 백엔드 data/genres.json·services/genres.ts와 같습니다.
// 지도 핀, 장르 칩(범례 점), 시트 카드·목록이 모두 getGenreColor()로 같은 색을 씁니다.
// 지역색(theme/regions.ts)은 시·도 칩, 여권, 지역 마스터에만 씁니다.
//
// fill: 진한 색. 밝고 선명한 지역색 16개와 밝기부터 달라 헷갈리지 않게 고름
//       (지역색 16개 + 레몬 + 잉크 + 포인트와 CIEDE2000 ΔE 15.5 이상, 장르끼리 21 이상)
// tint: 연한 배경. fill을 흰색과 88% 섞은 색
// on:   fill 위 글자색. 다섯 장르는 흰 글자가 5.3:1 이상, 축제(레몬)는 잉크 네이비
// 색을 바꾸면 위 두 기준을 다시 확인하세요.

import { FESTIVAL_COLOR, type RegionColor } from "@/theme/regions";
import { type Genre } from "@/types";

export type GenreColor = RegionColor;

const WHITE = "#FFFFFF";

export const GENRE_ORDER: Genre[] = ["heritage", "nature", "exhibition", "experience", "landmark", "festival"];

export const GENRE_LABEL: Record<Genre, string> = {
  heritage: "역사·문화유산",
  nature: "자연·공원",
  exhibition: "전시·공연",
  experience: "체험·테마",
  landmark: "랜드마크·거리",
  festival: "축제",
};

const GENRE_COLORS: Record<Genre, GenreColor> = {
  heritage: { fill: "#9F1239", tint: "#F3E3E7", on: WHITE },
  nature: { fill: "#166534", tint: "#E3EDE7", on: WHITE },
  exhibition: { fill: "#7E22CE", tint: "#F0E4F9", on: WHITE },
  experience: { fill: "#B03F0A", tint: "#F6E8E2", on: WHITE },
  landmark: { fill: "#0E7490", tint: "#E2EEF2", on: WHITE },
  // 축제는 지금처럼 레몬
  festival: FESTIVAL_COLOR,
};

// 장르를 모를 때 (아직 계산되지 않은 장소)
export const DEFAULT_GENRE_COLOR: GenreColor = { fill: "#6B7088", tint: "#ECEEF3", on: WHITE };

export function isGenre(value: unknown): value is Genre {
  return typeof value === "string" && (GENRE_ORDER as string[]).includes(value);
}

export function getGenreColor(genre?: Genre | null): GenreColor {
  return genre ? GENRE_COLORS[genre] : DEFAULT_GENRE_COLOR;
}
