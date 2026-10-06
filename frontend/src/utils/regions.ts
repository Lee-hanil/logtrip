import { type LocationItem, type Region } from "@/types";

// 마스터 뱃지를 이만큼 모으면 "전국 일주" 뱃지
export const NATIONWIDE_TARGET = 3;

export interface RegionProgress {
  name: string;
  total: number; // /locations 응답에서 센 이 지역 명소 수
  visited: number; // 그중 방문한 서로 다른 명소 수
  complete: boolean;
}

/**
 * 지역 순서: /regions 순서를 따르고, /regions에 없거나 불러오지 못한 지역은
 * /locations에 처음 나오는 순서대로 뒤에 붙입니다.
 */
export function getRegionOrder(locations: LocationItem[], regions: Region[]): string[] {
  const order = regions.map((r) => r.name);
  locations.forEach((loc) => {
    if (loc.region && !order.includes(loc.region)) order.push(loc.region);
  });
  return order;
}

/**
 * 지역별 진행도. 명소 수는 /locations 응답에서 세고, 명소가 없는 지역은 뺍니다.
 */
export function buildRegionProgress(
  locations: LocationItem[],
  regionOrder: string[],
  visitedIds: Set<number>
): RegionProgress[] {
  return regionOrder
    .map((name) => {
      const spots = locations.filter((loc) => loc.region === name);
      const visited = spots.filter((loc) => visitedIds.has(loc.id)).length;
      return { name, total: spots.length, visited, complete: spots.length > 0 && visited === spots.length };
    })
    .filter((progress) => progress.total > 0);
}
