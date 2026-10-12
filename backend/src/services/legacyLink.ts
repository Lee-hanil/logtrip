import type { Db } from "../db.js";
import type { LocationItem } from "../types.js";
import { calculateDistanceMeters } from "../utils/haversine.js";

// v2 명소와 같은 곳으로 볼 최대 거리. 궁·마을처럼 넓은 곳은 v2 좌표와 TourAPI 좌표가 400~500m 차이 남
export const LEGACY_MATCH_METERS = 600;

// 비교용 이름: 괄호 안 설명, 공백, 기호 제거
export function normalizeName(name: string): string {
  return name
    .replace(/\[[^\]]*\]|\([^)]*\)/g, "")
    .replace(/[\s·.,'"\-_/]/g, "")
    .toLowerCase();
}

function bigrams(value: string): Set<string> {
  const set = new Set<string>();
  for (let i = 0; i < value.length - 1; i++) set.add(value.slice(i, i + 2));
  return set;
}

/** 이름 유사도 0~1. 같으면 1, 한쪽이 다른 쪽을 포함하면 0.9("한복남 경복궁점"이 "경복궁"을 이기지 않게) */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.9;
  const bx = bigrams(x);
  const by = bigrams(y);
  if (bx.size === 0 || by.size === 0) return 0;
  let shared = 0;
  bx.forEach((g) => by.has(g) && (shared += 1));
  return (2 * shared) / (bx.size + by.size);
}

export interface LegacyLinkResult {
  linked: { locationId: number; locationName: string; placeId: number; placeName: string; meters: number }[];
  unmatched: { locationId: number; locationName: string }[];
}

/**
 * v2 locations.json 명소를 TourAPI 장소에 연결 (places.legacy_location_id).
 * 600m 안에서 이름이 비슷한(0.5 이상) 장소 중 가장 비슷하고 가까운 곳. 매번 기존 연결을 지우고 다시 계산.
 */
export async function linkLegacyLocations(db: Db, locations: LocationItem[]): Promise<LegacyLinkResult> {
  const result: LegacyLinkResult = { linked: [], unmatched: [] };
  const picks: { locationId: number; placeId: number }[] = [];
  const usedPlaces = new Set<number>();

  for (const loc of locations) {
    // 600m는 위도 약 0.0054°, 경도 약 0.0068° (넉넉히 0.008°)
    const candidates = await db.place.findMany({
      where: {
        lat: { gte: loc.lat - 0.008, lte: loc.lat + 0.008 },
        lng: { gte: loc.lng - 0.008, lte: loc.lng + 0.008 },
      },
      select: { id: true, name: true, lat: true, lng: true },
    });
    const scored = candidates
      .map((p) => ({
        ...p,
        meters: calculateDistanceMeters(loc.lat, loc.lng, p.lat, p.lng),
        similarity: nameSimilarity(loc.name, p.name),
      }))
      .filter((p) => p.meters <= LEGACY_MATCH_METERS && p.similarity >= 0.5 && !usedPlaces.has(p.id))
      .sort((a, b) => b.similarity - a.similarity || a.meters - b.meters);

    const best = scored[0];
    if (!best) {
      result.unmatched.push({ locationId: loc.id, locationName: loc.name });
      continue;
    }
    usedPlaces.add(best.id);
    picks.push({ locationId: loc.id, placeId: best.id });
    result.linked.push({
      locationId: loc.id,
      locationName: loc.name,
      placeId: best.id,
      placeName: best.name,
      meters: Math.round(best.meters),
    });
  }

  await db.$transaction([
    db.place.updateMany({ where: { legacyLocationId: { not: null } }, data: { legacyLocationId: null } }),
    ...picks.map((p) => db.place.update({ where: { id: p.placeId }, data: { legacyLocationId: p.locationId } })),
  ]);
  return result;
}
