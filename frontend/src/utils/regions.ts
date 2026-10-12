import { type LegacyRegion, type LocationItem } from "@/types";

// 지역 진행도와 마스터 여부는 컨트랙트에서 읽습니다 (hooks/useRegionProgress.ts)

// 마스터 뱃지를 이만큼 모으면 "전국 일주" 뱃지
export const NATIONWIDE_TARGET = 3;

/**
 * 지역 순서: /v2/regions 순서를 따르고, /v2/regions에 없거나 불러오지 못한 지역은
 * /locations에 처음 나오는 순서대로 뒤에 붙입니다.
 */
export function getRegionOrder(locations: LocationItem[], regions: LegacyRegion[]): string[] {
  const order = regions.map((r) => r.name);
  locations.forEach((loc) => {
    if (loc.region && !order.includes(loc.region)) order.push(loc.region);
  });
  return order;
}
