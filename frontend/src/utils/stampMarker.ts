// 지도용 스티커 핀 이미지(SVG data URL)와 클러스터 스타일.
// kakao.maps.MarkerClusterer는 공식적으로 kakao.maps.Marker만 받으므로
// 핀 모양을 Marker 이미지로 그립니다. 색은 theme/genres.ts의 장르색 (축제는 레몬).
// 시·도·구를 고르면 화면 안이 다 같은 지역이라, 지역색 대신 장르색으로 구분합니다.

import { getGenreColor } from "@/theme/genres";
import { type Genre } from "@/types";
import { getPinGeometry } from "@/utils/pinGeometry";

const INK = "#14193A";

// 핀 기울기 (-6° ~ +6°). 핀 끝을 축으로 돌려 좌표는 그대로 둡니다.
export function getSpotRotation(locationId: number): number {
  return ((locationId * 7) % 13) - 6;
}

export interface PinMarker {
  url: string;
  width: number;
  height: number;
  // 핀 끝(좌표가 가리키는 점)의 이미지 내 위치
  anchorX: number;
  anchorY: number;
}

/**
 * 글자 없는 물방울 모양 스티커 핀. 몸통은 장르색으로 채워 멀리서도 장르가 보이게 함.
 * 방문한 곳: 장르색 + 흰 테두리 + 체크
 * 안 가본 곳: 장르색 + 흰 테두리 + 안쪽 점선 링
 * 축제: 레몬 + 흰 테두리 + 안쪽 잉크 반짝임 (방문하면 체크)
 * 선택된 곳: 조금 크게 + 장르색 반투명 후광 (튀는 모션 없음)
 * scale: 시·도를 골랐을 때 핀을 키우는 배율 (REGION_PIN_SCALE)
 */
export function getPinMarker(
  loc: { id: number; genre: Genre | null },
  { visited, selected, scale = 1 }: { visited: boolean; selected: boolean; scale?: number }
): PinMarker {
  const color = getGenreColor(loc.genre);
  const festival = loc.genre === "festival";
  const { r, width, height, cx, cy, tipY } = getPinGeometry(selected, scale);

  const pinPath = (dy = 0) =>
    `M ${cx} ${tipY + dy} ` +
    `C ${cx - r * 0.35} ${tipY - r * 0.45 + dy}, ${cx - r} ${cy + r * 0.55 + dy}, ${cx - r} ${cy + dy} ` +
    `A ${r} ${r} 0 1 1 ${cx + r} ${cy + dy} ` +
    `C ${cx + r} ${cy + r * 0.55 + dy}, ${cx + r * 0.35} ${tipY - r * 0.45 + dy}, ${cx} ${tipY + dy} Z`;

  const halo = selected
    ? `<circle cx="${cx}" cy="${cy}" r="${r + 6 * scale}" fill="${color.fill}" fill-opacity="0.28"/>`
    : "";

  const shadow = `<path d="${pinPath(1.5)}" fill="${INK}" fill-opacity="0.16"/>`;

  const body = `<path d="${pinPath()}" fill="${color.fill}" stroke="#FFFFFF" stroke-width="3" stroke-linejoin="round"/>`;

  // 네 갈래 반짝임 (축제)
  const s = r * 0.5;
  const sparkle =
    `<path d="M ${cx} ${cy - s} Q ${cx} ${cy} ${cx + s} ${cy} Q ${cx} ${cy} ${cx} ${cy + s} Q ${cx} ${cy} ${cx - s} ${cy} Q ${cx} ${cy} ${cx} ${cy - s} Z" ` +
    `fill="${color.on}"/>`;

  const mark = festival && !visited
    ? sparkle
    : visited
    ? `<path d="M ${cx - r * 0.42} ${cy + r * 0.02} L ${cx - r * 0.1} ${cy + r * 0.34} L ${cx + r * 0.45} ${cy - r * 0.3}" ` +
      `fill="none" stroke="${color.on}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`
    : `<circle cx="${cx}" cy="${cy}" r="${r - 4.5}" fill="none" stroke="${color.on}" stroke-width="2" stroke-dasharray="3 2.4" stroke-opacity="0.85"/>`;

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<g transform="rotate(${getSpotRotation(loc.id)} ${cx} ${tipY})">${halo}${shadow}${body}${mark}</g>` +
    `</svg>`;

  return {
    url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    width,
    height,
    anchorX: cx,
    anchorY: tipY,
  };
}

// 클러스터: 잉크 네이비 원 + 두꺼운 흰 테두리, Pretendard 굵은 흰 숫자 (5개 미만 / 15개 미만 / 그 이상)
export const CLUSTER_CALCULATOR = [5, 15];

export const CLUSTER_STYLES = [38, 46, 54].map((size) => ({
  width: `${size}px`,
  height: `${size}px`,
  lineHeight: `${size - 6}px`,
  borderRadius: "9999px",
  background: INK,
  border: "3px solid #FFFFFF",
  boxShadow: "0 2px 0 rgba(20, 25, 58, 0.16)",
  color: "#FFFFFF",
  textAlign: "center",
  fontFamily: "'Pretendard Variable', Pretendard, sans-serif",
  fontVariantNumeric: "tabular-nums",
  fontSize: size >= 54 ? "15px" : "13px",
  fontWeight: "800",
}));
