import { getRegionColor } from "@/theme/regions";

/**
 * 명소 이름 옆에 붙는 작은 지역 pill (지역색 점 + 이름). 지역을 모르면 아무것도 그리지 않습니다.
 */
export function RegionTag({ region, className = "" }: { region?: string | null; className?: string }) {
  if (!region) return null;
  const color = getRegionColor(region);
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-4 ${className}`}
      style={{ backgroundColor: color.tint, color: color.on }}
    >
      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: color.fill }} aria-hidden="true" />
      {region}
    </span>
  );
}
