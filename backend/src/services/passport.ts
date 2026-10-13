import type { Db } from "../db.js";
import { footprintBalance, footprintHeld, footprintToday, type FootprintToday } from "./checkin.js";

export interface RegionMastery {
  code: string;
  shortName: string;
  // 도장을 받은 서로 다른 장소 수
  stampedPlaces: number;
  // 마스터 기준: min(REGION_MASTER_COUNT, 지역 장소 수)
  target: number;
  mastered: boolean;
}

/**
 * 지역 마스터: 한 지역에서 서로 다른 장소(관광지·축제) masterCount곳에 도장을 받으면 마스터.
 * 장소가 masterCount보다 적은 지역은 전부. 목표 수는 숨기지 않은 장소 기준, 이미 받은 도장은 숨긴 장소여도 셈. 쿠폰 SPECIAL 조건도 이 함수로 계산합니다.
 */
export async function getRegionMastery(db: Db, userId: number, masterCount: number): Promise<RegionMastery[]> {
  const rows = await db.$queryRaw<{ code: string; short_name: string; place_count: bigint; stamped: bigint }[]>`
    SELECT r.code, r.short_name,
      (SELECT count(*) FROM places p WHERE p.region_code = r.code AND NOT p.hidden) AS place_count,
      (SELECT count(DISTINCT s.place_id) FROM stamps s JOIN places p ON p.id = s.place_id
        WHERE s.user_id = ${userId} AND p.region_code = r.code) AS stamped
    FROM regions r
    ORDER BY r.sort_order`;
  return rows.map((row) => {
    const target = Math.min(masterCount, Number(row.place_count));
    const stampedPlaces = Number(row.stamped);
    return { code: row.code, shortName: row.short_name, stampedPlaces, target, mastered: target > 0 && stampedPlaces >= target };
  });
}

export interface PassportPlace {
  placeId: number;
  name: string;
  type: "attraction" | "festival";
  regionCode: string;
  visits: number;
  firstStampedAt: string;
  lastStampedAt: string;
  // 이 장소에서 발자국을 받았는지 (평생 1개)
  footprint: boolean;
  // 가장 최근에 올라간 사진 (스티커 배경)
  latestPhotoCid: string | null;
}

export interface Passport {
  places: PassportPlace[];
  regions: RegionMastery[];
  totals: { stamps: number; places: number; masteredRegions: number };
  // balance: 사용 가능 잔액(홀드 제외), held: 쿠폰 받기 중 홀드, pending: 사진 확인 중이라 아직 적립 전
  footprints: { balance: number; held: number; pending: number; today: FootprintToday };
}

export async function getPassport(db: Db, userId: number, nowMs: number, masterCount: number): Promise<Passport> {
  const rows = await db.$queryRaw<
    {
      place_id: number;
      name: string;
      type: "attraction" | "festival";
      region_code: string;
      visits: bigint;
      first_at: Date;
      last_at: Date;
      footprint: boolean;
      latest_photo_cid: string | null;
    }[]
  >`
    SELECT p.id AS place_id, p.name, p.type::text AS type, p.region_code,
      count(*) AS visits, min(s.created_at) AS first_at, max(s.created_at) AS last_at,
      bool_or(s.footprint_status IN ('granted', 'pending')) AS footprint,
      (array_agg(s.photo_cid ORDER BY s.created_at DESC) FILTER (WHERE s.photo_cid IS NOT NULL))[1] AS latest_photo_cid
    FROM stamps s JOIN places p ON p.id = s.place_id
    WHERE s.user_id = ${userId}
    GROUP BY p.id
    ORDER BY max(s.created_at) DESC`;

  const places = rows.map((row) => ({
    placeId: row.place_id,
    name: row.name,
    type: row.type,
    regionCode: row.region_code,
    visits: Number(row.visits),
    firstStampedAt: row.first_at.toISOString(),
    lastStampedAt: row.last_at.toISOString(),
    footprint: row.footprint,
    latestPhotoCid: row.latest_photo_cid,
  }));
  const regions = await getRegionMastery(db, userId, masterCount);

  return {
    places,
    regions,
    totals: {
      stamps: places.reduce((sum, p) => sum + p.visits, 0),
      places: places.length,
      masteredRegions: regions.filter((r) => r.mastered).length,
    },
    footprints: {
      balance: await footprintBalance(db, userId),
      held: await footprintHeld(db, userId),
      // 사진 확인 중(자동 재검사)이라 아직 잔액에 없는 발자국
      pending: await db.stamp.count({ where: { userId, footprintStatus: "pending" } }),
      today: await footprintToday(db, userId, nowMs),
    },
  };
}
