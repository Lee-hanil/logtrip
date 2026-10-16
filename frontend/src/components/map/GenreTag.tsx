import { type Genre } from "@/types";
import { GENRE_LABEL, getGenreColor } from "@/theme/genres";

const INK = "#14193A";

/**
 * 지도 시트의 장소 이름 옆 작은 장르 pill (장르색 점 + 이름). 장르를 모르면 아무것도 그리지 않습니다.
 * 글자는 연한 배경 위 진한 장르색 (축제는 잉크 네이비)
 */
export function GenreTag({ genre, className = "" }: { genre: Genre | null; className?: string }) {
  if (!genre) return null;
  const color = getGenreColor(genre);
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-4 ${className}`}
      style={{ backgroundColor: color.tint, color: genre === "festival" ? INK : color.fill }}
    >
      <span
        className="w-1.5 h-1.5 rounded-full"
        style={{ backgroundColor: color.fill, boxShadow: genre === "festival" ? `inset 0 0 0 1px rgba(20, 25, 58, 0.35)` : undefined }}
        aria-hidden="true"
      />
      {GENRE_LABEL[genre]}
    </span>
  );
}

/** "서울 종로구"처럼 시·도 + 시·군·구 (시·군·구를 모르면 시·도만) */
export function placeArea(loc: { regionName: string; sigunguName: string | null }): string {
  return loc.sigunguName ? `${loc.regionName} ${loc.sigunguName}` : loc.regionName;
}
