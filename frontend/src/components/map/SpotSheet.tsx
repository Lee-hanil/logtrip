"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, ChevronLeft } from "lucide-react";
import { SpotCard, SpotRow, formatDistance, type SpotView } from "@/components/map/SpotCard";
import { FestivalBadge, formatFestivalPeriod } from "@/components/map/FestivalBadge";
import { GenreTag, placeArea } from "@/components/map/GenreTag";

export type SheetSnap = "collapsed" | "middle" | "expanded";

// 시트가 보이는 높이(px). 펼침은 지도 영역 높이의 85%.
export const SHEET_COLLAPSED_H = 76;
const SHEET_MIDDLE_H = 236;
const SHEET_DETAIL_H = 364; // 축제 기간 한 줄까지
const EXPANDED_RATIO = 0.85;

export function getSheetHeights(containerHeight: number, hasDetail: boolean) {
  const middle = hasDetail ? SHEET_DETAIL_H : SHEET_MIDDLE_H;
  const expanded = Math.max(middle + 40, Math.round(containerHeight * EXPANDED_RATIO));
  return { collapsed: SHEET_COLLAPSED_H, middle, expanded };
}

// 축제는 기간 안에서만 도장을 받을 수 있음 (서버도 같은 기준으로 막음)
function CheckInButton({ spot }: { spot: SpotView }) {
  const festival = spot.loc.festival;
  const closedText =
    festival?.state === "upcoming"
      ? `D-${festival.daysUntilStart}부터 도장을 받을 수 있어요`
      : festival?.state === "ended"
        ? "끝난 축제예요"
        : null;
  if (closedText) {
    return (
      <button
        type="button"
        disabled
        className="block w-full py-4 rounded-btn bg-line text-muted text-center text-base font-extrabold"
      >
        {closedText}
      </button>
    );
  }
  return (
    <Link
      href={`/check-in/${spot.loc.id}`}
      className="block w-full py-4 rounded-btn bg-point text-white text-center text-base font-extrabold"
    >
      도장 찍기
    </Link>
  );
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * 3단계 스냅 하단 시트.
 * 접힘: 요약 한 줄 / 중간: 명소 카드 가로 스크롤 / 펼침: 세로 목록. 카드를 누르면 시트 안에서 상세로 바뀜.
 * 손잡이와 머리 부분을 드래그하면 따라오고, 놓으면 가까운 단계로 스프링처럼 붙습니다.
 */
export function SpotSheet({
  snap,
  onSnapChange,
  containerHeight,
  summary,
  spots,
  emptyText,
  selectedId,
  detail,
  isLoggedIn,
  scrollRequest,
  onFocusSpot,
  onOpenDetail,
  onCloseDetail,
}: {
  snap: SheetSnap;
  onSnapChange: (snap: SheetSnap) => void;
  containerHeight: number;
  summary: string;
  spots: SpotView[];
  emptyText: string;
  selectedId: number | null;
  detail: SpotView | null;
  // 로그인했으면 "도장 찍기"와 내 도장 여부, 아니면 "로그인하고 도장 모으기"
  isLoggedIn: boolean;
  // 마커를 눌렀을 때 부모가 보내는 "이 카드로 스크롤" 요청 (nonce가 바뀌면 실행)
  scrollRequest: { id: number; nonce: number } | null;
  // 카드를 넘겨 가운데 온 명소
  onFocusSpot: (id: number) => void;
  onOpenDetail: (id: number) => void;
  onCloseDetail: () => void;
}) {
  const heights = getSheetHeights(containerHeight, detail !== null);
  const snapHeight = heights[snap];

  // 드래그 중에는 손가락을 따라가는 높이, 아니면 null
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const dragRef = useRef<{ startY: number; startH: number; lastY: number; lastT: number; velocity: number } | null>(
    null
  );

  const visibleHeight = dragHeight ?? snapHeight;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // 머리 안의 버튼(목록으로 등)은 드래그로 가로채지 않음
    if ((e.target as HTMLElement).closest("button, a")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startY: e.clientY, startH: snapHeight, lastY: e.clientY, lastT: e.timeStamp, velocity: 0 };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dt = e.timeStamp - drag.lastT;
    if (dt > 0) drag.velocity = (e.clientY - drag.lastY) / dt; // px/ms, 아래로 +
    drag.lastY = e.clientY;
    drag.lastT = e.timeStamp;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dy) < 4 && dragHeight === null) return;
    setDragHeight(Math.min(heights.expanded, Math.max(heights.collapsed, drag.startH - dy)));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    const dy = e.clientY - drag.startY;

    // 거의 안 움직였으면 탭: 접힘 → 중간 → 펼침 → 중간
    if (Math.abs(dy) < 6) {
      setDragHeight(null);
      onSnapChange(snap === "collapsed" ? "middle" : snap === "middle" ? "expanded" : "middle");
      return;
    }

    // 놓는 순간의 속도를 반영해 가장 가까운 단계로
    const projected = drag.startH - dy - drag.velocity * 180;
    const order: SheetSnap[] = ["collapsed", "middle", "expanded"];
    const next = order.reduce((best, s) =>
      Math.abs(heights[s] - projected) < Math.abs(heights[best] - projected) ? s : best
    );
    setDragHeight(null);
    onSnapChange(next);
  };

  // 카드 가로 스크롤 ↔ 선택 동기화
  const scrollerRef = useRef<HTMLDivElement>(null);
  const programmaticScrollRef = useRef(false);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scrollToCard = (id: number, smooth: boolean) => {
    const scroller = scrollerRef.current;
    const card = scroller?.querySelector<HTMLElement>(`[data-spot-id="${id}"]`);
    if (!scroller || !card) return;
    const left = card.offsetLeft - (scroller.clientWidth - card.offsetWidth) / 2;
    if (Math.abs(scroller.scrollLeft - left) < 2) return;
    programmaticScrollRef.current = true;
    scroller.scrollTo({ left, behavior: smooth && !prefersReducedMotion() ? "smooth" : "auto" });
  };

  const handleCardsScroll = () => {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      if (programmaticScrollRef.current) {
        programmaticScrollRef.current = false;
        return;
      }
      const scroller = scrollerRef.current;
      if (!scroller) return;
      const center = scroller.scrollLeft + scroller.clientWidth / 2;
      let bestId: number | null = null;
      let bestDiff = Infinity;
      scroller.querySelectorAll<HTMLElement>("[data-spot-id]").forEach((card) => {
        const diff = Math.abs(card.offsetLeft + card.offsetWidth / 2 - center);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestId = Number(card.dataset.spotId);
        }
      });
      if (bestId !== null && bestId !== selectedId) onFocusSpot(bestId);
    }, 140);
  };

  useEffect(() => () => {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
  }, []);

  // 마커를 누르면 해당 카드로 스크롤
  useEffect(() => {
    if (scrollRequest) scrollToCard(scrollRequest.id, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollRequest]);

  // 목록이 바뀌어도(지도 이동, 지역 변경) 선택된 카드가 가운데 오도록
  const spotKey = spots.map((s) => s.loc.id).join(",");
  const showCards = snap === "middle" && !detail;
  useEffect(() => {
    if (!showCards) return;
    if (selectedId !== null) scrollToCard(selectedId, false);
    else if (scrollerRef.current) scrollerRef.current.scrollLeft = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spotKey, showCards]);

  return (
    // 펼침 높이만큼의 투명한 틀 안에서 시트를 아래로 밀어 내려 보이는 높이를 조절합니다.
    // 틀이 넘치는 부분을 잘라서, 넓은 화면의 떠 있는 패널도 아래 모서리가 둥글게 끝납니다.
    <div
      className="absolute z-30 inset-x-0 bottom-0 sm:inset-x-auto sm:left-4 sm:bottom-24 sm:w-[400px] overflow-hidden sm:rounded-b-sheet pointer-events-none"
      style={{ height: heights.expanded }}
    >
      <section
        aria-label="명소 목록"
        className={`pointer-events-auto h-full flex flex-col bg-card border-t border-line sm:border rounded-t-sheet shadow-sheet ${
          dragHeight === null ? "sheet-spring" : ""
        }`}
        style={{ transform: `translateY(${heights.expanded - visibleHeight}px)` }}
      >
        {/* 머리: 손잡이 + 요약 한 줄 (드래그 영역) */}
        <div
          className="shrink-0 h-[76px] px-5 pt-2.5 touch-none cursor-grab active:cursor-grabbing select-none"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          <div className="mx-auto h-1 w-10 rounded-full bg-line" aria-hidden="true" />
          <div className="h-[56px] flex items-center">
            {detail ? (
              <button
                type="button"
                onClick={onCloseDetail}
                className="-ml-2 h-9 pl-1 pr-3 rounded-full flex items-center gap-0.5 text-sm font-semibold text-muted"
              >
                <ChevronLeft className="w-5 h-5" aria-hidden="true" />
                목록으로
              </button>
            ) : (
              <p className="text-base font-extrabold text-ink truncate">{summary}</p>
            )}
          </div>
        </div>

        {/* 몸통 */}
        <div className="flex-1 min-h-0 flex flex-col">
          {detail ? (
            <div className="px-5 pb-5 space-y-4">
              <div className="space-y-2">
                <span className="flex items-center gap-1.5 min-w-0">
                  <GenreTag genre={detail.loc.genre} />
                  {detail.loc.festival && <FestivalBadge festival={detail.loc.festival} />}
                  <span className="text-xs text-muted truncate">{placeArea(detail.loc)}</span>
                </span>
                <h2 className="text-2xl font-extrabold text-ink leading-tight">{detail.loc.name}</h2>
                {detail.loc.festival && (
                  <p className="text-sm font-semibold text-ink tabular-nums">{formatFestivalPeriod(detail.loc.festival)}</p>
                )}
                {detail.loc.address && (
                  <p className="text-sm text-muted leading-relaxed line-clamp-2">{detail.loc.address}</p>
                )}
              </div>
              <div className="flex items-center justify-between text-sm min-h-5">
                {isLoggedIn ? (
                  detail.visited ? (
                    <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                      <Check className="w-4 h-4" strokeWidth={3} aria-hidden="true" />
                      도장 받았어요
                    </span>
                  ) : (
                    <span className="text-muted">아직 안 가봤어요</span>
                  )
                ) : (
                  <span />
                )}
                {detail.distance !== null && (
                  <span className="text-muted tabular-nums">여기서 {formatDistance(detail.distance)}</span>
                )}
              </div>
              {isLoggedIn ? (
                <CheckInButton spot={detail} />
              ) : (
                <Link
                  href="/login"
                  className="block w-full py-4 rounded-btn bg-point text-white text-center text-base font-extrabold"
                >
                  로그인하고 도장 모으기
                </Link>
              )}
            </div>
          ) : spots.length === 0 ? (
            <p className="px-5 text-sm text-muted">{emptyText}</p>
          ) : snap === "expanded" ? (
            <ul className="flex-1 min-h-0 overflow-y-auto px-2 pb-6">
              {spots.map((spot) => (
                <li key={spot.loc.id}>
                  <SpotRow
                    spot={spot}
                    selected={spot.loc.id === selectedId}
                    isLoggedIn={isLoggedIn}
                    onOpen={() => onOpenDetail(spot.loc.id)}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <div
              ref={scrollerRef}
              onScroll={handleCardsScroll}
              className="flex gap-3 overflow-x-auto snap-x snap-mandatory px-[calc(50%-110px)] pb-4 pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {spots.map((spot) => (
                <SpotCard
                  key={spot.loc.id}
                  spot={spot}
                  selected={spot.loc.id === selectedId}
                  isLoggedIn={isLoggedIn}
                  onOpen={() => onOpenDetail(spot.loc.id)}
                />
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
