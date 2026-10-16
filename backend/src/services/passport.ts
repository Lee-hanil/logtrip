import type { Db } from "../db.js";
import { getBadgeProgress, type BadgeProgress, type BadgeRules } from "./badges.js";
import { footprintBalance, footprintHeld, footprintToday, type FootprintToday } from "./checkin.js";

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
  // 지금은 지도에 없는 장소 (도장은 남지만 배지 진행도에는 안 셈)
  hidden: boolean;
}

export interface Passport {
  places: PassportPlace[];
  // 시·도별 배지 단계와 진행도 (보이는 관광지 기준)
  regions: BadgeProgress["regions"];
  sigungus: BadgeProgress["sigungus"];
  nationwide: BadgeProgress["nationwide"];
  badges: BadgeProgress["badges"];
  totals: { stamps: number; places: number; masteredRegions: number };
  // balance: 사용 가능 잔액(홀드 제외), held: 쿠폰 받기 중 홀드, pending: 사진 확인 중이라 아직 적립 전
  footprints: { balance: number; held: number; pending: number; today: FootprintToday };
}

/** 여권: 장소별 도장, 받은 배지와 진행도, 발자국. 읽기만 함 (배지 판정은 체크인 때) */
export async function getPassport(db: Db, userId: number, nowMs: number, badgeRules: BadgeRules): Promise<Passport> {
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
      hidden: boolean;
    }[]
  >`
    SELECT p.id AS place_id, p.name, p.type::text AS type, p.region_code,
      count(*) AS visits, min(s.created_at) AS first_at, max(s.created_at) AS last_at,
      bool_or(s.footprint_status IN ('granted', 'pending')) AS footprint,
      (array_agg(s.photo_cid ORDER BY s.created_at DESC) FILTER (WHERE s.photo_cid IS NOT NULL))[1] AS latest_photo_cid,
      p.hidden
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
    hidden: row.hidden,
  }));
  const badges = await getBadgeProgress(db, userId, badgeRules);

  return {
    places,
    regions: badges.regions,
    sigungus: badges.sigungus,
    nationwide: badges.nationwide,
    badges: badges.badges,
    totals: {
      stamps: places.reduce((sum, p) => sum + p.visits, 0),
      places: places.length,
      masteredRegions: badges.regions.filter((r) => r.tier === "master").length,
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
