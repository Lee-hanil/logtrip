"use client";

import { Sparkles } from "lucide-react";
import { type Region } from "@/types";
import { getRegionColor } from "@/theme/regions";

/**
 * 지도 위쪽에 띄우는 "축제만 보기" 토글 + 시·도 칩 줄(가로 스크롤).
 * 칩은 흰 pill, 선택된 칩은 그 지역 컬러로 채웁니다. 숫자는 지도에 보이는 장소 수(축제만 보기면 축제 수).
 */
export function RegionChips({
  regions,
  selectedRegion,
  onSelect,
  festivalOnly,
  onToggleFestivalOnly,
  regionsError,
  retryingRegions,
  onRetryRegions,
  rootRef,
}: {
  regions: Region[];
  // 시·도 코드, null이면 전체
  selectedRegion: string | null;
  onSelect: (region: Region | null) => void;
  festivalOnly: boolean;
  onToggleFestivalOnly: () => void;
  regionsError: boolean;
  retryingRegions: boolean;
  onRetryRegions: () => void;
  // 지도 맞춤 계산에서 칩 줄 아래 끝을 재기 위한 ref
  rootRef?: React.Ref<HTMLDivElement>;
}) {
  const countOf = (region: Region) =>
    festivalOnly ? region.festivals.ongoing + region.festivals.upcoming : region.placeCount;
  const totalCount = regions.reduce((sum, region) => sum + countOf(region), 0);
  const ongoingTotal = regions.reduce((sum, region) => sum + region.festivals.ongoing, 0);

  return (
    <div ref={rootRef} className="absolute top-0 inset-x-0 z-20 pt-3 space-y-2 pointer-events-none">
      {/* 축제만 보기 */}
      <div className="px-3">
        <button
          type="button"
          onClick={onToggleFestivalOnly}
          aria-pressed={festivalOnly}
          className={`pointer-events-auto inline-flex items-center gap-1.5 h-8 pl-2.5 pr-3 rounded-full border text-xs font-semibold ${
            festivalOnly ? "bg-lemon border-lemon text-ink font-extrabold" : "bg-card border-line text-ink"
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
          축제만 보기
          {ongoingTotal > 0 && <span className="tabular-nums opacity-70">지금 {ongoingTotal}곳</span>}
        </button>
      </div>

      {/* 시·도 칩 */}
      <div className="pointer-events-auto flex gap-1.5 overflow-x-auto px-3 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button
          type="button"
          onClick={() => onSelect(null)}
          aria-pressed={selectedRegion === null}
          className={`shrink-0 h-9 px-3.5 rounded-full border flex items-center gap-1.5 text-sm ${
            selectedRegion === null
              ? "bg-ink border-ink text-white font-extrabold"
              : "bg-card border-line text-ink font-semibold"
          }`}
        >
          전체
          {regions.length > 0 && (
            <span className="text-[11px] font-semibold opacity-70 tabular-nums">{totalCount.toLocaleString()}</span>
          )}
        </button>

        {regions.map((region) => {
          const active = selectedRegion === region.code;
          const color = getRegionColor(region.shortName);
          return (
            <button
              key={region.code}
              type="button"
              onClick={() => onSelect(region)}
              aria-pressed={active}
              className={`shrink-0 h-9 px-3.5 rounded-full border flex items-center gap-1.5 text-sm ${
                active ? "font-extrabold" : "bg-card border-line text-ink font-semibold"
              }`}
              style={active ? { backgroundColor: color.fill, borderColor: color.fill, color: color.on } : undefined}
            >
              {!active && (
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color.fill }} aria-hidden="true" />
              )}
              {region.shortName}
              <span className="text-[11px] font-semibold opacity-70 tabular-nums">{countOf(region).toLocaleString()}</span>
            </button>
          );
        })}

        {regionsError && (
          <button
            type="button"
            onClick={onRetryRegions}
            disabled={retryingRegions}
            className="shrink-0 h-9 px-3.5 rounded-full border border-danger bg-card text-danger text-sm font-semibold disabled:opacity-50"
          >
            {retryingRegions ? "지역 목록을 불러오는 중" : "지역 목록을 불러오지 못했어요. 눌러서 다시 시도"}
          </button>
        )}
      </div>
    </div>
  );
}
