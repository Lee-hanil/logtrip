"use client";

import { type Genre, type MapFilters, type PlaceCounts, type Region } from "@/types";
import { GENRE_LABEL, GENRE_ORDER, getGenreColor } from "@/theme/genres";
import { getRegionColor } from "@/theme/regions";

// 칩 줄 공통: 가로 스크롤, 스크롤바 숨김 (모바일 폭에서 넘치지 않게)
const ROW_CLASS =
  "pointer-events-auto flex gap-1.5 overflow-x-auto px-3 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

function Count({ value }: { value: number | undefined }) {
  if (value === undefined) return null;
  return <span className="text-[11px] font-semibold opacity-70 tabular-nums">{value.toLocaleString()}</span>;
}

/**
 * 지도 위쪽 칩 세 줄.
 * 1. 장르 칩: 여러 개 선택. 색 점이 지도 핀 색의 범례. 아무것도 안 고르면 전체
 * 2. 시·도 칩: 선택된 칩은 그 지역색으로 채움. 다시 누르면 해제
 * 3. 시·군·구 칩: 시·도를 골랐고 시·군·구가 둘 이상일 때만. 다시 누르면 해제
 * 숫자는 GET /places/counts (전국 기준, 각 줄은 자기 축을 뺀 나머지 필터를 반영).
 */
export function FilterChips({
  regions,
  counts,
  sigungus: sigunguList,
  filters,
  onToggleGenre,
  onSelectRegion,
  onSelectSigungu,
  regionsError,
  retryingRegions,
  onRetryRegions,
  rootRef,
}: {
  regions: Region[];
  counts: PlaceCounts | null;
  // 지금 고른 시·도의 시·군·구 (부모가 시·도에 맞는 집계만 넘김)
  sigungus: PlaceCounts["sigungus"];
  filters: MapFilters;
  onToggleGenre: (genre: Genre) => void;
  // null이면 전체
  onSelectRegion: (region: Region | null) => void;
  onSelectSigungu: (code: string) => void;
  regionsError: boolean;
  retryingRegions: boolean;
  onRetryRegions: () => void;
  // 지도 맞춤 계산에서 칩 줄 아래 끝을 재기 위한 ref
  rootRef?: React.Ref<HTMLDivElement>;
}) {
  const genreCount = (genre: Genre) => counts?.genres.find((g) => g.genre === genre)?.count;
  const regionCount = (region: Region) => counts?.regions.find((r) => r.code === region.code)?.count;
  const totalCount = counts ? counts.regions.reduce((sum, r) => sum + r.count, 0) : undefined;
  // 시·군·구가 하나뿐인 시·도(세종)는 줄을 띄우지 않음
  const sigungus = filters.region && sigunguList && sigunguList.length > 1 ? sigunguList : null;

  return (
    <div ref={rootRef} className="absolute top-0 inset-x-0 z-20 pt-3 space-y-1.5 pointer-events-none">
      {/* 장르 */}
      <div className={ROW_CLASS} role="group" aria-label="장르">
        {GENRE_ORDER.map((genre) => {
          const active = filters.genres.includes(genre);
          const color = getGenreColor(genre);
          return (
            <button
              key={genre}
              type="button"
              onClick={() => onToggleGenre(genre)}
              aria-pressed={active}
              className={`shrink-0 h-8 pl-2.5 pr-3 rounded-full border flex items-center gap-1.5 text-xs ${
                active ? "font-extrabold" : "bg-card border-line text-ink font-semibold"
              }`}
              style={active ? { backgroundColor: color.fill, borderColor: color.fill, color: color.on } : undefined}
            >
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{
                  backgroundColor: color.fill,
                  // 레몬 점은 흰 칩·레몬 칩 위에서 잘 안 보여 얇은 잉크 테두리
                  boxShadow: genre === "festival" ? "inset 0 0 0 1px rgba(20, 25, 58, 0.35)" : active ? "0 0 0 1.5px #FFFFFF" : undefined,
                }}
                aria-hidden="true"
              />
              {GENRE_LABEL[genre]}
              <Count value={genreCount(genre)} />
            </button>
          );
        })}
      </div>

      {/* 시·도 */}
      <div className={ROW_CLASS} role="group" aria-label="시·도">
        <button
          type="button"
          onClick={() => onSelectRegion(null)}
          aria-pressed={filters.region === null}
          className={`shrink-0 h-9 px-3.5 rounded-full border flex items-center gap-1.5 text-sm ${
            filters.region === null ? "bg-ink border-ink text-white font-extrabold" : "bg-card border-line text-ink font-semibold"
          }`}
        >
          전체
          <Count value={totalCount} />
        </button>

        {regions.map((region) => {
          const active = filters.region === region.code;
          const color = getRegionColor(region.shortName);
          return (
            <button
              key={region.code}
              type="button"
              onClick={() => onSelectRegion(region)}
              aria-pressed={active}
              className={`shrink-0 h-9 px-3.5 rounded-full border flex items-center gap-1.5 text-sm ${
                active ? "font-extrabold" : "bg-card border-line text-ink font-semibold"
              }`}
              style={active ? { backgroundColor: color.fill, borderColor: color.fill, color: color.on } : undefined}
            >
              {!active && <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color.fill }} aria-hidden="true" />}
              {region.shortName}
              <Count value={regionCount(region)} />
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

      {/* 시·군·구 (시·도를 골랐을 때만) */}
      {sigungus && (
        <div className={ROW_CLASS} role="group" aria-label="시·군·구">
          {sigungus.map((sigungu) => {
            const active = filters.sigungu === sigungu.code;
            return (
              <button
                key={sigungu.code}
                type="button"
                onClick={() => onSelectSigungu(sigungu.code)}
                aria-pressed={active}
                className={`shrink-0 h-8 px-3 rounded-full border flex items-center gap-1.5 text-xs ${
                  active
                    ? "bg-ink border-ink text-white font-extrabold"
                    : `bg-card border-line font-semibold ${sigungu.count === 0 ? "text-muted" : "text-ink"}`
                }`}
              >
                {sigungu.name}
                <Count value={sigungu.count} />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
