// 지도용 스티커 마커 이미지(SVG data URL)와 클러스터 스타일.
// kakao.maps.MarkerClusterer는 공식적으로 kakao.maps.Marker만 받으므로
// 스티커 모양을 Marker 이미지로 그립니다. 색은 theme/regions.ts의 지역색.

import { getRegionColor } from "@/theme/regions";

const INK = "#14193A";

// 스티커 기울기 (-8° ~ +8°)
export function getSpotRotation(locationId: number): number {
  return ((locationId * 7) % 17) - 8;
}

export const STAMP_MARKER_SIZE = 40;
export const STAMP_MARKER_SELECTED_SIZE = 48;

// <img>로 그려지는 SVG는 웹폰트를 못 불러오므로 시스템 한글 폰트를 지정
const MARKER_FONT_FAMILY = "'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif";

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * 방문한 곳: 지역색 채움 + 두꺼운 흰 테두리 (스티커)
 * 안 가본 곳: 흰 바탕 + 안쪽 지역색 링
 * 선택된 곳: 크기를 키우고 바깥에 잉크 네이비 링
 * 아래로 짧은 그림자를 깔아 붙인 스티커처럼 보이게 합니다.
 */
export function getStampMarkerSvg(
  loc: { id: number; name: string; region?: string },
  { visited, selected }: { visited: boolean; selected: boolean }
): string {
  const size = selected ? STAMP_MARKER_SELECTED_SIZE : STAMP_MARKER_SIZE;
  const c = size / 2;
  const color = getRegionColor(loc.region);
  // 바깥 링/그림자 자리를 남긴 스티커 반지름
  const r = selected ? c - 5 : c - 3;
  const label = escapeXml(loc.name.slice(0, 3));
  const fontSize = selected ? 12 : 10.5;

  const selectionRing = selected
    ? `<circle cx="${c}" cy="${c}" r="${c - 1.25}" fill="none" stroke="${INK}" stroke-width="2.5"/>`
    : "";

  const shadow = `<circle cx="${c}" cy="${c + 1.5}" r="${r}" fill="${INK}" fill-opacity="0.16"/>`;

  const body = visited
    ? `<circle cx="${c}" cy="${c}" r="${r}" fill="${color.fill}" stroke="#FFFFFF" stroke-width="3"/>`
    : `<circle cx="${c}" cy="${c}" r="${r}" fill="#FFFFFF"/>` +
      `<circle cx="${c}" cy="${c}" r="${r - 3.5}" fill="none" stroke="${color.fill}" stroke-width="2.5"/>`;

  const text =
    `<text x="${c}" y="${c}" dy="0.36em" text-anchor="middle" ` +
    `font-family="${MARKER_FONT_FAMILY}" font-size="${fontSize}" font-weight="800" ` +
    `letter-spacing="-0.4" fill="${color.on}">${label}</text>`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    selectionRing +
    `<g transform="rotate(${getSpotRotation(loc.id)} ${c} ${c})">${shadow}${body}${text}</g>` +
    `</svg>`
  );
}

export function getStampMarkerDataUrl(
  loc: { id: number; name: string; region?: string },
  state: { visited: boolean; selected: boolean }
): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(getStampMarkerSvg(loc, state))}`;
}

// 클러스터: 잉크 네이비 원 + 두꺼운 흰 테두리, 흰 숫자 (5개 미만 / 15개 미만 / 그 이상)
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
  fontFamily: "inherit",
  fontVariantNumeric: "tabular-nums",
  fontSize: size >= 54 ? "15px" : "13px",
  fontWeight: "800",
}));
