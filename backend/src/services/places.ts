import { Prisma } from "../generated/prisma/client.js";
import type { Db } from "../db.js";

export type PlaceKind = "attraction" | "festival";

// 장소 유형별 인증 반경 기본값(m). 수집 때만 넣고, 이후 갱신에서는 덮어쓰지 않음
export const DEFAULT_RADIUS_METER: Record<PlaceKind, number> = {
  attraction: 200,
  festival: 500,
};

// 지도에 "예정"으로 보여주는 축제: 오늘부터 이 일수 안에 시작
export const FESTIVAL_UPCOMING_DAYS = 30;

// GET /places 한 번에 돌려주는 최대 개수
export const MAX_PLACES = 300;

// 화면 범위를 이 격자로 나눠 칸마다 돌아가며 뽑음 (한쪽에 몰리지 않게)
const GRID = 16;

const DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 한국 날짜 "YYYY-MM-DD" (days만큼 더한 날) */
export function kstDate(nowMs: number, days = 0): string {
  return new Date(nowMs + KST_OFFSET_MS + days * DAY_MS).toISOString().slice(0, 10);
}

function toDateString(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

export type FestivalState = "ongoing" | "upcoming" | "ended";

export interface FestivalInfo {
  start: string;
  end: string;
  state: FestivalState;
  // 예정이면 시작까지 남은 날 (D-n), 아니면 0
  daysUntilStart: number;
}

export function getFestivalInfo(start: string | null, end: string | null, today: string): FestivalInfo | null {
  if (!start || !end) return null;
  if (today < start) {
    const days = Math.round((Date.parse(start) - Date.parse(today)) / DAY_MS);
    return { start, end, state: "upcoming", daysUntilStart: days };
  }
  return { start, end, state: today <= end ? "ongoing" : "ended", daysUntilStart: 0 };
}

export interface PlaceItem {
  id: number;
  name: string;
  type: PlaceKind;
  address: string | null;
  lat: number;
  lng: number;
  regionCode: string;
  regionName: string;
  imageUrl: string | null;
  thumbnailUrl: string | null;
  radiusMeter: number;
  festival: FestivalInfo | null;
  // v2 체크인과 연결된 명소 id (없으면 체크인 "준비 중")
  legacyLocationId: number | null;
  // 수집 기준에서 빠져 숨긴 장소 (상세·피드·여권으로만 보이고 새 체크인 불가)
  hidden: boolean;
}

interface PlaceRow {
  id: number;
  name: string;
  type: PlaceKind;
  address: string | null;
  lat: number;
  lng: number;
  region_code: string;
  short_name: string;
  image_url: string | null;
  thumbnail_url: string | null;
  radius_meter: number;
  event_start: Date | null;
  event_end: Date | null;
  legacy_location_id: number | null;
  hidden: boolean;
}

function toPlaceItem(row: PlaceRow, today: string): PlaceItem {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    regionCode: row.region_code,
    regionName: row.short_name,
    imageUrl: row.image_url,
    thumbnailUrl: row.thumbnail_url,
    radiusMeter: row.radius_meter,
    festival: row.type === "festival" ? getFestivalInfo(toDateString(row.event_start), toDateString(row.event_end), today) : null,
    legacyLocationId: row.legacy_location_id,
    hidden: row.hidden,
  };
}

const PLACE_COLUMNS = Prisma.sql`
  p.id, p.name, p.type::text AS type, p.address, p.lat, p.lng, p.region_code, r.short_name,
  p.image_url, p.thumbnail_url, p.radius_meter, p.event_start, p.event_end, p.legacy_location_id, p.hidden`;

// 지도에 보이는 장소: 숨기지 않은 관광지·문화시설 전부 + 끝나지 않았고 곧 시작하는 축제
function visibleCondition(today: string, horizon: string) {
  return Prisma.sql`(NOT p.hidden AND (p.type = 'attraction' OR (p.event_end >= ${today}::date AND p.event_start <= ${horizon}::date)))`;
}

export interface Bbox {
  swLat: number;
  swLng: number;
  neLat: number;
  neLng: number;
}

export async function findPlacesInBbox(
  db: Db,
  { bbox, type, region, limit, nowMs }: { bbox: Bbox; type?: PlaceKind; region?: string; limit: number; nowMs: number }
): Promise<{ places: PlaceItem[]; total: number; truncated: boolean }> {
  const today = kstDate(nowMs);
  const horizon = kstDate(nowMs, FESTIVAL_UPCOMING_DAYS);
  const cellLat = (bbox.neLat - bbox.swLat) / GRID || 1;
  const cellLng = (bbox.neLng - bbox.swLng) / GRID || 1;
  const typeFilter = type ? Prisma.sql`AND p.type = ${type}::"PlaceType"` : Prisma.empty;
  const regionFilter = region ? Prisma.sql`AND p.region_code = ${region}` : Prisma.empty;

  // 칸마다 축제 → v2 연결 명소 → 사진 있는 곳 순으로 번호를 매기고, 1번들 → 2번들 … 순서로 자름
  const rows = await db.$queryRaw<(PlaceRow & { total: bigint })[]>`
    WITH filtered AS (
      SELECT ${PLACE_COLUMNS},
        row_number() OVER (
          PARTITION BY floor((p.lat - ${bbox.swLat}) / ${cellLat}), floor((p.lng - ${bbox.swLng}) / ${cellLng})
          ORDER BY (p.type = 'festival') DESC, (p.legacy_location_id IS NOT NULL) DESC, (p.image_url IS NOT NULL) DESC, p.id
        ) AS rn,
        count(*) OVER () AS total
      FROM places p JOIN regions r ON r.code = p.region_code
      WHERE p.lat BETWEEN ${bbox.swLat} AND ${bbox.neLat}
        AND p.lng BETWEEN ${bbox.swLng} AND ${bbox.neLng}
        AND ${visibleCondition(today, horizon)}
        ${typeFilter} ${regionFilter}
    )
    SELECT * FROM filtered ORDER BY rn, id LIMIT ${limit}`;

  const total = rows.length > 0 ? Number(rows[0].total) : 0;
  return { places: rows.map((row) => toPlaceItem(row, today)), total, truncated: total > rows.length };
}

export async function findPlaceById(db: Db, id: number, nowMs: number): Promise<PlaceItem | null> {
  const rows = await db.$queryRaw<PlaceRow[]>`
    SELECT ${PLACE_COLUMNS}
    FROM places p JOIN regions r ON r.code = p.region_code
    WHERE p.id = ${id}`;
  return rows[0] ? toPlaceItem(rows[0], kstDate(nowMs)) : null;
}

export interface RegionSummary {
  code: string;
  name: string;
  shortName: string;
  center: { lat: number; lng: number };
  level: number;
  // 지도에 보이는 장소 수 (관광지 + 진행 중·예정 축제)
  placeCount: number;
  festivals: { ongoing: number; upcoming: number };
  // 보이는 장소를 모두 담는 범위 (지역 칩을 누르면 여기에 맞춤). 장소가 없으면 null
  bounds: { swLat: number; swLng: number; neLat: number; neLng: number } | null;
}

interface RegionRow {
  code: string;
  name: string;
  short_name: string;
  center_lat: number;
  center_lng: number;
  level: number;
  visible: bigint;
  ongoing: bigint;
  upcoming: bigint;
  min_lat: number | null;
  min_lng: number | null;
  max_lat: number | null;
  max_lng: number | null;
}

export async function listRegionSummaries(db: Db, nowMs: number): Promise<RegionSummary[]> {
  const today = kstDate(nowMs);
  const horizon = kstDate(nowMs, FESTIVAL_UPCOMING_DAYS);
  const visible = visibleCondition(today, horizon);
  const rows = await db.$queryRaw<RegionRow[]>`
    SELECT r.code, r.name, r.short_name, r.center_lat, r.center_lng, r.level,
      count(p.id) FILTER (WHERE ${visible}) AS visible,
      count(p.id) FILTER (WHERE NOT p.hidden AND p.type = 'festival' AND p.event_start <= ${today}::date AND p.event_end >= ${today}::date) AS ongoing,
      count(p.id) FILTER (WHERE NOT p.hidden AND p.type = 'festival' AND p.event_start > ${today}::date AND p.event_start <= ${horizon}::date) AS upcoming,
      min(p.lat) FILTER (WHERE ${visible}) AS min_lat,
      min(p.lng) FILTER (WHERE ${visible}) AS min_lng,
      max(p.lat) FILTER (WHERE ${visible}) AS max_lat,
      max(p.lng) FILTER (WHERE ${visible}) AS max_lng
    FROM regions r LEFT JOIN places p ON p.region_code = r.code
    GROUP BY r.code
    ORDER BY r.sort_order`;

  return rows.map((row) => ({
    code: row.code,
    name: row.name,
    shortName: row.short_name,
    center: { lat: row.center_lat, lng: row.center_lng },
    level: row.level,
    placeCount: Number(row.visible),
    festivals: { ongoing: Number(row.ongoing), upcoming: Number(row.upcoming) },
    bounds:
      row.min_lat !== null && row.min_lng !== null && row.max_lat !== null && row.max_lng !== null
        ? { swLat: row.min_lat, swLng: row.min_lng, neLat: row.max_lat, neLng: row.max_lng }
        : null,
  }));
}
