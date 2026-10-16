import { type FestivalInfo } from "@/types";

// "10월 16일"
function formatMonthDay(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${m}월 ${d}일`;
}

/** 축제 기간 "10월 16일 ~ 10월 18일" (하루면 하루만) */
export function formatFestivalPeriod(festival: FestivalInfo): string {
  return festival.start === festival.end
    ? formatMonthDay(festival.start)
    : `${formatMonthDay(festival.start)} ~ ${formatMonthDay(festival.end)}`;
}

/** 축제 상태 배지: 진행 중 / D-n / 끝났어요. 레몬 스티커 pill */
export function FestivalBadge({ festival, className = "" }: { festival: FestivalInfo; className?: string }) {
  const label =
    festival.state === "ongoing" ? "진행 중" : festival.state === "upcoming" ? `D-${festival.daysUntilStart}` : "끝났어요";
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-extrabold leading-4 tabular-nums ${
        festival.state === "ended" ? "bg-line text-muted" : "bg-lemon text-ink"
      } ${className}`}
    >
      {label}
    </span>
  );
}
