"use client";

import { Check } from "lucide-react";
import { type PlaceItem } from "@/types";
import { FestivalBadge } from "@/components/map/FestivalBadge";
import { GenreTag, placeArea } from "@/components/map/GenreTag";
import { getGenreColor } from "@/theme/genres";

// 350m, 1.2km, 34km
export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)}m`;
  if (meters < 10000) return `${(meters / 1000).toFixed(1)}km`;
  return `${Math.round(meters / 1000)}km`;
}

export interface SpotView {
  loc: PlaceItem;
  visited: boolean;
  distance: number | null; // m, 내 위치가 없으면 null
}

// 로그인했을 때만 내 도장 여부를 보여줌
function VisitState({ spot, isLoggedIn }: { spot: SpotView; isLoggedIn: boolean }) {
  if (!isLoggedIn) return null;
  const { visited } = spot;
  return visited ? (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
      <Check className="w-3.5 h-3.5" strokeWidth={3} aria-hidden="true" />
      도장 받음
    </span>
  ) : (
    <span className="text-xs text-muted">아직 안 가봤어요</span>
  );
}

/** 시트 중간 단계의 가로 스크롤 카드 */
export function SpotCard({
  spot,
  selected,
  isLoggedIn,
  onOpen,
}: {
  spot: SpotView;
  selected: boolean;
  isLoggedIn: boolean;
  onOpen: () => void;
}) {
  const color = getGenreColor(spot.loc.genre);
  return (
    <button
      type="button"
      data-spot-id={spot.loc.id}
      onClick={onOpen}
      className="snap-center shrink-0 w-[220px] h-[128px] text-left rounded-card bg-card border p-4 flex flex-col justify-between"
      style={{
        borderColor: selected ? color.fill : "#E3E6EF",
        boxShadow: selected ? `0 0 0 3px ${color.tint}` : undefined,
      }}
    >
      <div className="space-y-1.5">
        <span className="flex items-center gap-1.5 min-w-0">
          <GenreTag genre={spot.loc.genre} />
          {spot.loc.festival && <FestivalBadge festival={spot.loc.festival} />}
          <span className="text-[11px] text-muted truncate">{placeArea(spot.loc)}</span>
        </span>
        <p className="text-lg font-extrabold text-ink leading-snug line-clamp-2">{spot.loc.name}</p>
      </div>
      <div className="flex items-center justify-between gap-2">
        <VisitState spot={spot} isLoggedIn={isLoggedIn} />
        {spot.distance !== null && (
          <span className="text-xs text-muted tabular-nums ml-auto">{formatDistance(spot.distance)}</span>
        )}
      </div>
    </button>
  );
}

// 목록 한 줄의 작은 대표 사진. 사진이 없으면 장르색 연한 칸
function Thumb({ loc }: { loc: SpotView["loc"] }) {
  const src = loc.thumbnailUrl ?? loc.imageUrl;
  const color = getGenreColor(loc.genre);
  if (!src) {
    return <span className="shrink-0 w-12 h-12 rounded-xl border border-line" style={{ backgroundColor: color.tint }} aria-hidden="true" />;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- TourAPI 썸네일, 목록이 길어 lazy만
    <img src={src} alt="" loading="lazy" decoding="async" className="shrink-0 w-12 h-12 rounded-xl border border-line object-cover bg-bg" />
  );
}

/** 시트 펼침 단계의 세로 목록 한 줄: 작은 사진, 이름, 장르, 지역 */
export function SpotRow({
  spot,
  selected,
  isLoggedIn,
  onOpen,
}: {
  spot: SpotView;
  selected: boolean;
  isLoggedIn: boolean;
  onOpen: () => void;
}) {
  const color = getGenreColor(spot.loc.genre);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full text-left flex items-center gap-3 px-3 py-2.5 rounded-btn"
      style={{ backgroundColor: selected ? color.tint : undefined }}
    >
      <Thumb loc={spot.loc} />
      <span className="flex-1 min-w-0 space-y-1">
        <span className="flex items-center gap-1.5 min-w-0">
          <span className="text-base font-extrabold text-ink truncate">{spot.loc.name}</span>
          {spot.loc.festival && <FestivalBadge festival={spot.loc.festival} />}
        </span>
        <span className="flex items-center gap-1.5 min-w-0">
          <GenreTag genre={spot.loc.genre} />
          <span className="text-xs text-muted truncate">{placeArea(spot.loc)}</span>
          <VisitState spot={spot} isLoggedIn={isLoggedIn} />
        </span>
      </span>
      {spot.distance !== null && (
        <span className="shrink-0 text-xs text-muted tabular-nums">{formatDistance(spot.distance)}</span>
      )}
    </button>
  );
}
