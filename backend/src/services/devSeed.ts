import type { Db } from "../db.js";
import { createAnchorForDay } from "./anchor.js";
import { awardBadges, type BadgeRules, type BadgeView } from "./badges.js";
import { anchoredDaysOf, refuseProduction } from "./devReset.js";
import { kstDate } from "./places.js";

/**
 * 발표 시연용 도장 (npm run dev:seed-demo). production에서는 거부.
 * 시·도마다 S·A 등급 관광지를 골라 지난 날짜에 하루 2~3곳씩 넣음. 사진 없음, verify verified/dev_seed, 발자국 없음(원장 기록 없음).
 * anchors에 이미 있는 날은 피하고(루트 불일치 방지), 넣은 날은 pending 행을 만들어 서버 큐가 고정하게 함.
 * (사용자, 장소)에 dev_seed 도장이 이미 있으면 건너뛰어 두 번 돌려도 그대로.
 */

export const SEED_REASON = "dev_seed";
const DAY_MS = 24 * 60 * 60 * 1000;
// 시드 도장 시각: 그날 KST 11:00부터 40분 간격
const SEED_START_KST_HOUR = 11;

export interface SeedTarget {
  regionCode: string;
  count: number;
}

// 강원 5곳(첫발 달성), 서울 4곳(첫발 직전). 발표 때 서울 5번째를 직접 체크인
export const DEMO_TARGETS: SeedTarget[] = [
  { regionCode: "51", count: 5 },
  { regionCode: "11", count: 4 },
];

export type SeedGrade = "S" | "A";

export interface SeedPlace {
  id: number;
  name: string;
  regionCode: string;
  // 시 단위 시·군·구 (구가 있는 시의 구는 그 시)
  city: string | null;
  grade: SeedGrade;
  address: string | null;
  lat: number;
  lng: number;
}

/** 시·도의 보이는 관광지 중 S·A 등급 (S 먼저, 같은 등급은 id 순) */
export async function topGradePlaces(db: Db, regionCode: string, grades: Map<string, string>): Promise<SeedPlace[]> {
  const ids = [...grades].filter(([, g]) => g === "S" || g === "A").map(([id]) => id);
  const rows = await db.$queryRaw<
    { id: number; tourapi_id: string; name: string; region_code: string; city: string | null; address: string | null; lat: number; lng: number }[]
  >`
    SELECT p.id, p.tourapi_id, p.name, p.region_code, COALESCE(s.parent_code, p.sigungu_code) AS city, p.address, p.lat, p.lng
    FROM places p LEFT JOIN sigungus s ON s.region_code = p.region_code AND s.code = p.sigungu_code
    WHERE p.type = 'attraction' AND NOT p.hidden AND p.region_code = ${regionCode} AND p.tourapi_id = ANY(${ids}::text[])
    ORDER BY p.id`;
  const rank = (g: SeedGrade) => (g === "S" ? 0 : 1);
  return rows
    .map((r) => ({
      id: r.id,
      name: r.name,
      regionCode: r.region_code,
      city: r.city,
      grade: grades.get(r.tourapi_id) as SeedGrade,
      address: r.address,
      lat: r.lat,
      lng: r.lng,
    }))
    .sort((a, b) => rank(a.grade) - rank(b.grade) || a.id - b.id);
}

/**
 * 시가 겹치지 않게 count곳 고름 (시·군·구 마스터가 우연히 생기지 않게). 모자라면 겹쳐서 채움.
 * already: 이미 시드한 곳은 그대로 쓰고 남은 수만 고름
 */
export function pickSpread(candidates: SeedPlace[], count: number, already: SeedPlace[] = []): SeedPlace[] {
  const picked = [...already].slice(0, count);
  const cityOf = (p: SeedPlace) => p.city ?? `place:${p.id}`;
  const used = new Set(picked.map(cityOf));
  const ids = new Set(picked.map((p) => p.id));
  for (const p of candidates) {
    if (picked.length >= count) break;
    if (!ids.has(p.id) && !used.has(cityOf(p))) {
      picked.push(p);
      ids.add(p.id);
      used.add(cityOf(p));
    }
  }
  for (const p of candidates) {
    if (picked.length >= count) break;
    if (!ids.has(p.id)) {
      picked.push(p);
      ids.add(p.id);
    }
  }
  return picked;
}

/** 하루 2~3곳이 되게 나눔 (4곳이면 2·2, 5곳이면 3·2, 그 밖에는 3곳씩). 1곳뿐이면 1 */
export function chunkSizes(total: number): number[] {
  const sizes: number[] = [];
  let left = total;
  while (left > 0) {
    const size = left === 4 ? 2 : Math.min(3, left);
    sizes.push(size);
    left -= size;
  }
  return sizes;
}

/** 어제부터 거꾸로, anchors에 있는 날은 건너뛰고 하루 2~3곳씩 */
export function scheduleDays(nowMs: number, anchored: Set<string>, places: number): string[][] {
  const days: string[][] = [];
  let cursor = nowMs - DAY_MS;
  for (const size of chunkSizes(places)) {
    while (anchored.has(kstDate(cursor))) cursor -= DAY_MS;
    days.push(Array(size).fill(kstDate(cursor)));
    cursor -= DAY_MS;
  }
  // 오래된 날부터 넣도록 뒤집음
  return days.reverse();
}

export interface SeedResult {
  regions: { regionCode: string; places: SeedPlace[]; created: number }[];
  stamps: { placeId: number; name: string; date: string }[];
  // 발표 때 직접 찍을 다음 장소 후보 (마지막 시·도, 시드와 다른 시)
  nextCandidates: SeedPlace[];
  anchorsCreated: string[];
  newBadges: BadgeView[];
}

export async function seedDemo(
  db: Db,
  input: { userId: number; nowMs: number; nodeEnv: string | undefined; rules: BadgeRules; grades: Map<string, string>; targets?: SeedTarget[] }
): Promise<SeedResult> {
  refuseProduction(input.nodeEnv, "dev:seed-demo");
  const targets = input.targets ?? DEMO_TARGETS;

  const existing = await db.stamp.findMany({
    where: { userId: input.userId, verifyReason: SEED_REASON },
    select: { placeId: true },
  });
  const seededIds = new Set(existing.map((s) => s.placeId));
  // 시드가 아닌 도장이 이미 있는 장소는 고르지 않음 (진짜 도장과 섞이지 않게)
  const realStamped = new Set(
    (await db.stamp.findMany({ where: { userId: input.userId, NOT: { verifyReason: SEED_REASON } }, distinct: ["placeId"], select: { placeId: true } })).map(
      (s) => s.placeId
    )
  );

  const regions: SeedResult["regions"] = [];
  const toCreate: SeedPlace[] = [];
  let nextCandidates: SeedPlace[] = [];
  for (const t of targets) {
    const candidates = await topGradePlaces(db, t.regionCode, input.grades);
    const already = candidates.filter((p) => seededIds.has(p.id));
    const places = pickSpread(
      candidates.filter((p) => !realStamped.has(p.id)),
      t.count,
      already
    );
    const fresh = places.filter((p) => !seededIds.has(p.id));
    toCreate.push(...fresh);
    regions.push({ regionCode: t.regionCode, places, created: fresh.length });
    const usedCities = new Set(places.map((p) => p.city));
    const rest = candidates.filter((p) => !places.some((q) => q.id === p.id) && !realStamped.has(p.id));
    nextCandidates = [...rest.filter((p) => !usedCities.has(p.city)), ...rest.filter((p) => usedCities.has(p.city))].slice(0, 3);
  }

  const anchored = new Set((await db.anchor.findMany({ select: { date: true } })).map((a) => a.date.toISOString().slice(0, 10)));
  const dates = scheduleDays(input.nowMs, anchored, toCreate.length).flat();
  const stamps: SeedResult["stamps"] = toCreate.map((p, i) => ({ placeId: p.id, name: p.name, date: dates[i] }));

  const newBadges = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`;
    const perDay = new Map<string, number>();
    for (const s of stamps) {
      const n = perDay.get(s.date) ?? 0;
      perDay.set(s.date, n + 1);
      // KST 11:00 = UTC 02:00
      const createdAt = new Date(Date.parse(`${s.date}T00:00:00Z`) + (SEED_START_KST_HOUR - 9) * 3600_000 + n * 40 * 60_000);
      await tx.stamp.create({
        data: {
          userId: input.userId,
          placeId: s.placeId,
          createdAt,
          kstDate: new Date(`${s.date}T00:00:00Z`),
          distanceMeter: 0,
          verifyStatus: "verified",
          verifyReason: SEED_REASON,
          verification: { devSeed: true },
          footprintStatus: "none",
          memo: "",
        },
      });
    }
    return awardBadges(tx, input.userId, input.nowMs, input.rules);
  });

  const anchorsCreated: string[] = [];
  for (const day of [...new Set(stamps.map((s) => s.date))]) {
    if ((await createAnchorForDay(db, day))?.created) anchorsCreated.push(day);
  }
  return { regions, stamps, nextCandidates, anchorsCreated, newBadges };
}

/** --reset: 이 사용자의 dev_seed 도장을 지우고 배지는 남은(진짜) 도장으로 다시 판정. 원장은 건드리지 않음 */
export async function resetDemoSeed(db: Db, input: { userId: number; nowMs: number; nodeEnv: string | undefined; rules: BadgeRules }) {
  refuseProduction(input.nodeEnv, "dev:seed-demo --reset");
  const anchoredDays = await anchoredDaysOf(db, { userId: input.userId, verifyReason: SEED_REASON });
  const result = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`;
    const stamps = await tx.stamp.deleteMany({ where: { userId: input.userId, verifyReason: SEED_REASON, ledger: { is: null } } });
    // 배지에는 출처가 없어 모두 지운 뒤 남은 도장으로 다시 판정
    const removed = await tx.userBadge.deleteMany({ where: { userId: input.userId } });
    const rebuilt = await awardBadges(tx, input.userId, input.nowMs, input.rules);
    return { stamps: stamps.count, badgesRemoved: removed.count, badgesRebuilt: rebuilt };
  });
  return { ...result, anchoredDays };
}
