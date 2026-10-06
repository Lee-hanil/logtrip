"use client";

import { type Region } from "@/types";
import { getRegionColor } from "@/theme/regions";

export interface ChipProgress {
  visited: number;
  total: number;
}

/**
 * 지도 위쪽에 띄우는 전체 진행 바 + 지역 칩 줄(가로 스크롤).
 * 칩은 흰 pill, 선택된 칩은 그 지역 컬러로 채웁니다.
 */
export function RegionChips({
  regions,
  selectedRegion,
  onSelect,
  progressOf,
  overall,
  isConnected,
  regionsError,
  retryingRegions,
  onRetryRegions,
  rootRef,
}: {
  regions: Region[];
  selectedRegion: string | null;
  onSelect: (region: Region | null) => void;
  progressOf: (regionName: string | null) => ChipProgress;
  overall: ChipProgress;
  isConnected: boolean;
  regionsError: boolean;
  retryingRegions: boolean;
  onRetryRegions: () => void;
  // 지도 맞춤 계산에서 칩 줄 아래 끝을 재기 위한 ref
  rootRef?: React.Ref<HTMLDivElement>;
}) {
  const formatChip = ({ visited, total }: ChipProgress) =>
    isConnected ? `${visited}/${total}` : `${total}곳`;

  const ratio = overall.total > 0 ? overall.visited / overall.total : 0;

  return (
    <div ref={rootRef} className="absolute top-0 inset-x-0 z-20 pt-3 space-y-2 pointer-events-none">
      {/* 전체 진행 바 */}
      <div className="px-3">
        <div className="pointer-events-auto inline-flex items-center gap-2.5 h-7 pl-3 pr-3.5 rounded-full bg-card border border-line text-xs">
          {isConnected ? (
            <>
              <span className="font-semibold text-ink tabular-nums">
                도장 {overall.visited}/{overall.total}
              </span>
              <span className="relative w-20 h-1.5 rounded-full bg-line overflow-hidden" aria-hidden="true">
                <span
                  className="absolute inset-y-0 left-0 rounded-full bg-point"
                  style={{ width: `${Math.round(ratio * 100)}%` }}
                />
              </span>
            </>
          ) : (
            <span className="text-muted font-semibold">지갑을 연결하면 모은 도장이 보여요</span>
          )}
        </div>
      </div>

      {/* 지역 칩 */}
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
          <span className="text-[11px] font-semibold opacity-70 tabular-nums">{formatChip(progressOf(null))}</span>
        </button>

        {regions.map((region) => {
          const active = selectedRegion === region.name;
          const color = getRegionColor(region.name);
          return (
            <button
              key={region.name}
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
              {region.name}
              <span className="text-[11px] font-semibold opacity-70 tabular-nums">
                {formatChip(progressOf(region.name))}
              </span>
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
