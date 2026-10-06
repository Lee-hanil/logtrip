// 지도용 도장 마커 이미지(SVG data URL)와 클러스터 스타일.
// kakao.maps.MarkerClusterer는 공식적으로 kakao.maps.Marker만 받으므로
// 도장 모양을 Marker 이미지로 그립니다.

// 도장 잉크 4색 (locationId를 시드로 결정론적 배정)
const STAMP_INK_COLORS = ["#5B3FA8", "#C23A2B", "#1F7A7A", "#1B1B1F"] as const;

export function getSpotInkColor(locationId: number): string {
  return STAMP_INK_COLORS[locationId % STAMP_INK_COLORS.length];
}

// 도장 기울기 (-8° ~ +8°)
export function getSpotRotation(locationId: number): number {
  return ((locationId * 7) % 17) - 8;
}

export const STAMP_MARKER_SIZE = 40;
export const STAMP_MARKER_SELECTED_SIZE = 48;

// <img>로 그려지는 SVG는 웹폰트를 못 불러오므로 시스템 한글 폰트를 지정
const MARKER_FONT_FAMILY = "'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif";

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * 방문한 곳: 잉크색 채움 + 안쪽 종이색 링
 * 안 가본 곳: 종이색 바탕 + 점선 테두리
 * 선택된 곳: 크기를 키우고 바깥에 네이비 링
 */
export function getStampMarkerSvg(
  loc: { id: number; name: string },
  { visited, selected }: { visited: boolean; selected: boolean }
): string {
  const size = selected ? STAMP_MARKER_SELECTED_SIZE : STAMP_MARKER_SIZE;
  const c = size / 2;
  const ink = getSpotInkColor(loc.id);
  const r = selected ? c - 4 : c - 1.5;
  const label = escapeXml(loc.name.slice(0, 3));
  const fontSize = selected ? 12 : 10.5;

  const selectionRing = selected
    ? `<circle cx="${c}" cy="${c}" r="${c - 1}" fill="none" stroke="#0F1E3C" stroke-width="2"/>`
    : "";

  const body = visited
    ? `<circle cx="${c}" cy="${c}" r="${r}" fill="${ink}"/>` +
      `<circle cx="${c}" cy="${c}" r="${r - 3}" fill="none" stroke="#E3EAE6" stroke-width="1.5"/>`
    : `<circle cx="${c}" cy="${c}" r="${r - 0.5}" fill="#E3EAE6" fill-opacity="0.92" stroke="#1B1B1F" stroke-width="2" stroke-dasharray="4 2.5"/>`;

  const text =
    `<text x="${c}" y="${c}" dy="0.36em" text-anchor="middle" ` +
    `font-family="${MARKER_FONT_FAMILY}" font-size="${fontSize}" font-weight="800" ` +
    `letter-spacing="-0.4" fill="${visited ? "#E3EAE6" : "#1B1B1F"}">${label}</text>`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    selectionRing +
    `<g transform="rotate(${getSpotRotation(loc.id)} ${c} ${c})">${body}${text}</g>` +
    `</svg>`
  );
}

export function getStampMarkerDataUrl(
  loc: { id: number; name: string },
  state: { visited: boolean; selected: boolean }
): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(getStampMarkerSvg(loc, state))}`;
}

// 클러스터: 네이비 원 + 금박 테두리 + 종이색 바깥 링, 금색 mono 숫자 (5개 미만 / 15개 미만 / 그 이상)
export const CLUSTER_CALCULATOR = [5, 15];

export const CLUSTER_STYLES = [36, 44, 52].map((size) => ({
  width: `${size}px`,
  height: `${size}px`,
  lineHeight: `${size - 4}px`,
  borderRadius: "9999px",
  background: "#0F1E3C",
  border: "2px solid #C9A24B",
  boxShadow: "0 0 0 2px #E3EAE6",
  color: "#C9A24B",
  textAlign: "center",
  fontFamily: "var(--font-mono), monospace",
  fontSize: size >= 52 ? "14px" : "12px",
  fontWeight: "600",
}));
