"use client";

import { Check } from "lucide-react";
import { type PlaceItem } from "@/types";
import { RegionTag } from "@/components/RegionTag";
import { FestivalBadge } from "@/components/map/FestivalBadge";
import { getRegionColor } from "@/theme/regions";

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

// v2 체크인과 연결된 장소만 방문 여부를 보여줌 (나머지는 v2 도장이 없음)
function VisitState({ spot, isConnected }: { spot: SpotView; isConnected: boolean }) {
  if (!isConnected || spot.loc.legacyLocationId === null) return null;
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
  isConnected,
  onOpen,
}: {
  spot: SpotView;
  selected: boolean;
  isConnected: boolean;
  onOpen: () => void;
}) {
  const color = getRegionColor(spot.loc.regionName);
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
        <span className="flex items-center gap-1.5">
          <RegionTag region={spot.loc.regionName} />
          {spot.loc.festival && <FestivalBadge festival={spot.loc.festival} />}
        </span>
        <p className="text-lg font-extrabold text-ink leading-snug line-clamp-2">{spot.loc.name}</p>
      </div>
      <div className="flex items-center justify-between gap-2">
        <VisitState spot={spot} isConnected={isConnected} />
        {spot.distance !== null && (
          <span className="text-xs text-muted tabular-nums ml-auto">{formatDistance(spot.distance)}</span>
        )}
      </div>
    </button>
  );
}

/** 시트 펼침 단계의 세로 목록 한 줄 */
export function SpotRow({
  spot,
  selected,
  isConnected,
  onOpen,
}: {
  spot: SpotView;
  selected: boolean;
  isConnected: boolean;
  onOpen: () => void;
}) {
  const color = getRegionColor(spot.loc.regionName);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full text-left flex items-center gap-3 px-4 py-3.5 rounded-btn"
      style={{ backgroundColor: selected ? color.tint : undefined }}
    >
      <span
        className="shrink-0 w-3 h-3 rounded-full border-2 border-white"
        style={{ backgroundColor: color.fill, boxShadow: `0 0 0 1px ${color.fill}` }}
        aria-hidden="true"
      />
      <span className="flex-1 min-w-0 space-y-0.5">
        <span className="flex items-center gap-1.5 min-w-0">
          <span className="text-base font-extrabold text-ink truncate">{spot.loc.name}</span>
          {spot.loc.festival && <FestivalBadge festival={spot.loc.festival} />}
        </span>
        <VisitState spot={spot} isConnected={isConnected} />
      </span>
      {spot.distance !== null && (
        <span className="shrink-0 text-xs text-muted tabular-nums">{formatDistance(spot.distance)}</span>
      )}
    </button>
  );
}
