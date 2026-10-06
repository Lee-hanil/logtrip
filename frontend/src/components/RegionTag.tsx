/**
 * 명소 이름 옆에 붙는 작은 지역 표시. 지역을 모르면 아무것도 그리지 않습니다.
 */
export function RegionTag({ region, className = "" }: { region?: string | null; className?: string }) {
  if (!region) return null;
  return (
    <span
      className={`inline-block shrink-0 font-mono text-[11px] leading-none px-1.5 py-1 border border-guilloche text-ink-black/70 rounded-[2px] ${className}`}
    >
      {region}
    </span>
  );
}
