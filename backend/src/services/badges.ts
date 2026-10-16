import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Db } from "../db.js";
import { Prisma } from "../generated/prisma/client.js";
import type { BadgeKind } from "../generated/prisma/client.js";
import { loadCurationConfig } from "./curation.js";
import { sigunguLabel } from "./places.js";

/**
 * 배지 (data/badges.json).
 * - 시·도: 첫발 → 탐험가 → 마스터(그중 S·A 등급 일정 비율). 기준은 그 시·도의 보이는 관광지 수로 계산.
 * - 시·군·구 마스터: 보이는 관광지가 minPlaces곳 이상인 시(구는 시로 묶음)만.
 * - 전국 일주: anyOf 중 하나 (마스터 n개 또는 탐험가 이상 n개).
 * 진행도는 보이는 관광지 도장만 셈 (축제·숨긴 장소 제외, 축제는 보너스로 따로 보여 줌).
 * 판정(awardBadges)은 체크인 트랜잭션 안과 npm run badges:backfill에서만. 여권 조회는 읽기만 함.
 * 받은 배지는 user_badges에 남고 규칙·장소가 바뀌어도 지우지 않음.
 */

const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data");

export type RegionTier = "starter" | "explorer" | "master";
const REGION_TIERS: RegionTier[] = ["starter", "explorer", "master"];
export const SIGUNGU_TIER = "master";
export const NATIONWIDE_TIER = "complete";

interface CountRule {
  ratio: number;
  min: number;
  max: number;
}

export interface RegionTierRule extends CountRule {
  tier: RegionTier;
  label: string;
  // 기준 곳 수 중 이 몫 이상이 topIds(S·A 등급) 장소여야 함
  topShare: number | null;
}

export interface BadgeRules {
  ruleVersion: number;
  regionTiers: RegionTierRule[];
  sigungu: CountRule & { label: string; minPlaces: number };
  nationwide: { label: string; anyOf: { tier: RegionTier; count: number }[] };
  // topGrade 등급(S·A)인 장소의 TourAPI contentId
  topIds: string[];
}

function parseShare(value: unknown): number | null {
  if (typeof value === "number" && value > 0 && value <= 1) return value;
  const m = typeof value === "string" ? /^(\d+)\/(\d+)$/.exec(value) : null;
  if (m && Number(m[2]) > 0 && Number(m[1]) > 0 && Number(m[1]) <= Number(m[2])) return Number(m[1]) / Number(m[2]);
  return null;
}

/** data/badges.json + place-grades.json. 틀리면 서버 시작 때 바로 알 수 있게 throw */
export function loadBadgeRules(dir = DATA_DIR): BadgeRules {
  const fail = (message: string): never => {
    throw new Error(`data/badges.json: ${message}`);
  };
  const file = JSON.parse(fs.readFileSync(path.join(dir, "badges.json"), "utf-8"));
  const countRule = (r: any, where: string): CountRule => {
    if (typeof r?.ratio !== "number" || r.ratio <= 0 || r.ratio > 1) fail(`${where}.ratio는 0보다 크고 1 이하여야 해요.`);
    if (!Number.isInteger(r.min) || !Number.isInteger(r.max) || r.min < 1 || r.max < r.min) fail(`${where}의 min·max는 1 이상 정수이고 min ≤ max여야 해요.`);
    return { ratio: r.ratio, min: r.min, max: r.max };
  };
  if (!Number.isInteger(file.ruleVersion) || file.ruleVersion < 1) fail("ruleVersion은 1 이상 정수여야 해요.");

  const tiers = file.region?.tiers;
  if (!Array.isArray(tiers) || tiers.map((t: any) => t?.tier).join() !== REGION_TIERS.join()) {
    fail(`region.tiers는 ${REGION_TIERS.join(", ")} 순서여야 해요.`);
  }
  const grades = loadCurationConfig(dir).grades;
  const topGradeNames = new Set<string>();
  const regionTiers = tiers.map((t: any, i: number): RegionTierRule => {
    if (typeof t.label !== "string" || !t.label) fail(`region.tiers[${i}].label이 비어 있어요.`);
    let topShare: number | null = null;
    if (t.topGrade !== undefined) {
      topShare = parseShare(t.topGrade.share);
      if (topShare === null) fail(`region.tiers[${i}].topGrade.share는 "1/3" 같은 분수나 0~1 숫자여야 해요.`);
      if (!Array.isArray(t.topGrade.grades) || t.topGrade.grades.length === 0) fail(`region.tiers[${i}].topGrade.grades가 비어 있어요.`);
      for (const g of t.topGrade.grades) topGradeNames.add(g);
    }
    return { tier: t.tier, label: t.label, topShare, ...countRule(t, `region.tiers[${i}]`) };
  });

  const s = file.sigungu;
  if (typeof s?.label !== "string" || !s.label.includes("{name}")) fail("sigungu.label에는 {name}이 들어가야 해요.");
  if (!Number.isInteger(s.minPlaces) || s.minPlaces < 1) fail("sigungu.minPlaces는 1 이상 정수여야 해요.");

  const n = file.nationwide;
  if (typeof n?.label !== "string" || !n.label) fail("nationwide.label이 비어 있어요.");
  if (!Array.isArray(n.anyOf) || n.anyOf.length === 0) fail("nationwide.anyOf가 비어 있어요.");
  for (const c of n.anyOf) {
    if (!REGION_TIERS.includes(c?.tier) || !Number.isInteger(c.count) || c.count < 1) fail("nationwide.anyOf는 { tier, count(1 이상) } 목록이어야 해요.");
  }

  return {
    ruleVersion: file.ruleVersion,
    regionTiers,
    sigungu: { label: s.label, minPlaces: s.minPlaces, ...countRule(s, "sigungu") },
    nationwide: { label: n.label, anyOf: n.anyOf.map((c: any) => ({ tier: c.tier, count: c.count })) },
    topIds: [...grades].filter(([, g]) => topGradeNames.has(g)).map(([id]) => id),
  };
}

let defaultRules: BadgeRules | null = null;
export function defaultBadgeRules(): BadgeRules {
  defaultRules ??= loadBadgeRules();
  return defaultRules;
}

// ── 기준 계산 (순수 함수) ──

/** ceil(places × ratio)를 [min, max]로, 그리고 places를 넘지 않게 */
export function countNeed(rule: CountRule, places: number): number {
  return Math.min(places, Math.min(rule.max, Math.max(rule.min, Math.ceil(places * rule.ratio - 1e-9))));
}

export interface TierNeed {
  tier: RegionTier;
  label: string;
  need: number;
  // 그중 S·A가 이만큼 (조건 없으면 0)
  needTop: number;
}

export function regionNeeds(rules: BadgeRules, places: number, topPlaces: number): TierNeed[] {
  if (places === 0) return [];
  return rules.regionTiers.map((t) => {
    const need = countNeed(t, places);
    const needTop = t.topShare === null ? 0 : Math.min(topPlaces, Math.ceil(need * t.topShare - 1e-9));
    return { tier: t.tier, label: t.label, need, needTop };
  });
}

const tierRank = (tier: string) => REGION_TIERS.indexOf(tier as RegionTier);

export function sigunguTitle(rules: BadgeRules, name: string) {
  return rules.sigungu.label.replace("{name}", name);
}

// ── 사용자 진행도 (DB) ──

type Client = Db | Prisma.TransactionClient;

export interface RegionStats {
  code: string;
  shortName: string;
  // 보이는 관광지 수와 그중 S·A
  places: number;
  topPlaces: number;
  // 도장 받은 보이는 관광지 수와 그중 S·A
  stamped: number;
  stampedTop: number;
  // 도장 받은 축제 수 (진행도에는 안 들어가는 보너스)
  festivalStamped: number;
}

export async function regionStats(db: Client, userId: number, topIds: string[]): Promise<RegionStats[]> {
  const rows = await db.$queryRaw<
    { code: string; short_name: string; places: bigint; top_places: bigint; stamped: bigint; stamped_top: bigint; festival_stamped: bigint }[]
  >`
    WITH mine AS (SELECT DISTINCT place_id FROM stamps WHERE user_id = ${userId}),
    p AS (
      SELECT p.region_code, p.type, p.hidden, p.tourapi_id = ANY(${topIds}::text[]) AS top, m.place_id IS NOT NULL AS stamped
      FROM places p LEFT JOIN mine m ON m.place_id = p.id
    )
    SELECT r.code, r.short_name,
      count(*) FILTER (WHERE p.type = 'attraction' AND NOT p.hidden) AS places,
      count(*) FILTER (WHERE p.type = 'attraction' AND NOT p.hidden AND p.top) AS top_places,
      count(*) FILTER (WHERE p.type = 'attraction' AND NOT p.hidden AND p.stamped) AS stamped,
      count(*) FILTER (WHERE p.type = 'attraction' AND NOT p.hidden AND p.stamped AND p.top) AS stamped_top,
      count(*) FILTER (WHERE p.type = 'festival' AND p.stamped) AS festival_stamped
    FROM regions r LEFT JOIN p ON p.region_code = r.code
    GROUP BY r.code, r.short_name, r.sort_order
    ORDER BY r.sort_order`;
  return rows.map((r) => ({
    code: r.code,
    shortName: r.short_name,
    places: Number(r.places),
    topPlaces: Number(r.top_places),
    stamped: Number(r.stamped),
    stampedTop: Number(r.stamped_top),
    festivalStamped: Number(r.festival_stamped),
  }));
}

export interface SigunguStats {
  regionCode: string;
  code: string;
  name: string;
  places: number;
  stamped: number;
}

/** 보이는 관광지가 minPlaces곳 이상인 시(구는 시로 묶음)별 진행도 */
export async function sigunguStats(db: Client, userId: number, minPlaces: number): Promise<SigunguStats[]> {
  const rows = await db.$queryRaw<{ region_code: string; code: string; name: string | null; places: bigint; stamped: bigint }[]>`
    WITH mine AS (SELECT DISTINCT place_id FROM stamps WHERE user_id = ${userId})
    SELECT p.region_code, COALESCE(s.parent_code, p.sigungu_code) AS code, min(COALESCE(sp.name, s.name)) AS name,
      count(*) AS places, count(m.place_id) AS stamped
    FROM places p
      LEFT JOIN sigungus s ON s.region_code = p.region_code AND s.code = p.sigungu_code
      LEFT JOIN sigungus sp ON sp.region_code = s.region_code AND sp.code = s.parent_code
      LEFT JOIN mine m ON m.place_id = p.id
    WHERE p.type = 'attraction' AND NOT p.hidden AND p.sigungu_code IS NOT NULL
    GROUP BY 1, 2
    HAVING count(*) >= ${minPlaces}
    ORDER BY 1, 2`;
  return rows.map((r) => ({
    regionCode: r.region_code,
    code: r.code,
    name: sigunguLabel(r.region_code, r.code, r.name ?? r.code),
    places: Number(r.places),
    stamped: Number(r.stamped),
  }));
}

// ── 판정 ──

export interface BadgeView {
  kind: BadgeKind;
  regionCode: string | null;
  sigunguCode: string | null;
  tier: string;
  // 화면에 보여 줄 이름: "서울 탐험가", "수원시 마스터", "전국 일주"
  title: string;
  earnedAt: string;
}

type BadgeRow = { kind: BadgeKind; regionCode: string; sigunguCode: string; tier: string; earnedAt: Date };
const badgeKey = (b: Pick<BadgeRow, "kind" | "regionCode" | "sigunguCode" | "tier">) => `${b.kind}:${b.regionCode}:${b.sigunguCode}:${b.tier}`;

export interface BadgeNames {
  regions: Map<string, string>;
  sigungus: Map<string, string>;
}

export function badgeTitle(rules: BadgeRules, b: Pick<BadgeRow, "kind" | "regionCode" | "sigunguCode" | "tier">, names: BadgeNames): string {
  if (b.kind === "nationwide") return rules.nationwide.label;
  if (b.kind === "sigungu") return sigunguTitle(rules, names.sigungus.get(`${b.regionCode}:${b.sigunguCode}`) ?? b.sigunguCode);
  const label = rules.regionTiers.find((t) => t.tier === b.tier)?.label ?? b.tier;
  return `${names.regions.get(b.regionCode) ?? b.regionCode} ${label}`;
}

/** 시·군·구 이름 (진행도에 없는 곳, 예: 지금은 관광지가 줄어든 곳도 배지 이름이 나오게) */
async function sigunguNames(db: Client, keys: { regionCode: string; sigunguCode: string }[]): Promise<Map<string, string>> {
  if (keys.length === 0) return new Map();
  const rows = await db.sigungu.findMany({
    where: { OR: keys.map((k) => ({ regionCode: k.regionCode, code: k.sigunguCode })) },
    select: { regionCode: true, code: true, name: true },
  });
  return new Map(rows.map((r) => [`${r.regionCode}:${r.code}`, sigunguLabel(r.regionCode, r.code, r.name)]));
}

export function toBadgeView(rules: BadgeRules, b: BadgeRow, names: BadgeNames): BadgeView {
  return {
    kind: b.kind,
    regionCode: b.regionCode || null,
    sigunguCode: b.sigunguCode || null,
    tier: b.tier,
    title: badgeTitle(rules, b, names),
    earnedAt: b.earnedAt.toISOString(),
  };
}

/**
 * 지금 도장으로 받을 수 있는 배지를 모두 저장하고 새로 받은 것만 돌려줌.
 * 체크인 트랜잭션(사용자 행 락) 안에서 부르므로 같은 사용자 판정이 겹치지 않음. 이미 받은 배지는 건드리지 않음.
 */
export async function awardBadges(tx: Prisma.TransactionClient, userId: number, nowMs: number, rules: BadgeRules): Promise<BadgeView[]> {
  const [regions, sigungus, existing] = await Promise.all([
    regionStats(tx, userId, rules.topIds),
    sigunguStats(tx, userId, rules.sigungu.minPlaces),
    tx.userBadge.findMany({ where: { userId }, select: { kind: true, regionCode: true, sigunguCode: true, tier: true, earnedAt: true } }),
  ]);
  const have = new Set(existing.map(badgeKey));
  const earned: Omit<BadgeRow, "earnedAt">[] = [];

  for (const r of regions) {
    for (const t of regionNeeds(rules, r.places, r.topPlaces)) {
      if (r.stamped >= t.need && r.stampedTop >= t.needTop) earned.push({ kind: "region", regionCode: r.code, sigunguCode: "", tier: t.tier });
    }
  }
  for (const s of sigungus) {
    if (s.stamped >= countNeed(rules.sigungu, s.places)) {
      earned.push({ kind: "sigungu", regionCode: s.regionCode, sigunguCode: s.code, tier: SIGUNGU_TIER });
    }
  }

  // 전국 일주는 이미 받은 시·도 배지 + 이번에 받을 것 기준 (시·도별 최고 단계)
  const best = new Map<string, number>();
  for (const b of [...existing, ...earned]) {
    if (b.kind === "region") best.set(b.regionCode, Math.max(best.get(b.regionCode) ?? -1, tierRank(b.tier)));
  }
  const reached = (tier: RegionTier) => [...best.values()].filter((rank) => rank >= tierRank(tier)).length;
  if (rules.nationwide.anyOf.some((c) => reached(c.tier) >= c.count)) {
    earned.push({ kind: "nationwide", regionCode: "", sigunguCode: "", tier: NATIONWIDE_TIER });
  }

  const fresh = earned.filter((b) => !have.has(badgeKey(b)));
  if (fresh.length === 0) return [];
  const earnedAt = new Date(nowMs);
  await tx.userBadge.createMany({
    data: fresh.map((b) => ({ ...b, userId, earnedAt, ruleVersion: rules.ruleVersion })),
    skipDuplicates: true,
  });
  const names: BadgeNames = {
    regions: new Map(regions.map((r) => [r.code, r.shortName])),
    sigungus: new Map(sigungus.map((s) => [`${s.regionCode}:${s.code}`, s.name])),
  };
  return fresh.map((b) => toBadgeView(rules, { ...b, earnedAt }, names));
}

// ── 여권 화면용 (읽기만) ──

export interface RegionProgress extends RegionStats {
  tiers: TierNeed[];
  // 받은 최고 단계 (없으면 null)
  tier: RegionTier | null;
  // 다음 단계와 남은 곳 수 (마스터를 받았으면 null)
  next: { tier: RegionTier; label: string; remaining: number; remainingTop: number } | null;
}

export interface SigunguProgress extends SigunguStats {
  title: string;
  need: number;
  earnedAt: string | null;
}

export interface BadgeProgress {
  regions: RegionProgress[];
  // 도장이 있거나 배지를 받은 시·군·구만
  sigungus: SigunguProgress[];
  nationwide: { title: string; earnedAt: string | null; anyOf: { tier: RegionTier; label: string; count: number; reached: number }[] };
  badges: BadgeView[];
}

export async function getBadgeProgress(db: Db, userId: number, rules: BadgeRules): Promise<BadgeProgress> {
  const [stats, sigungus, rows] = await Promise.all([
    regionStats(db, userId, rules.topIds),
    sigunguStats(db, userId, rules.sigungu.minPlaces),
    db.userBadge.findMany({
      where: { userId },
      orderBy: [{ earnedAt: "asc" }, { id: "asc" }],
      select: { kind: true, regionCode: true, sigunguCode: true, tier: true, earnedAt: true },
    }),
  ]);

  const regions = stats.map((r): RegionProgress => {
    const tiers = regionNeeds(rules, r.places, r.topPlaces);
    const rank = Math.max(-1, ...rows.filter((b) => b.kind === "region" && b.regionCode === r.code).map((b) => tierRank(b.tier)));
    const nextTier = tiers[rank + 1];
    return {
      ...r,
      tiers,
      tier: rank >= 0 ? REGION_TIERS[rank] : null,
      next: nextTier
        ? {
            tier: nextTier.tier,
            label: nextTier.label,
            remaining: Math.max(0, nextTier.need - r.stamped),
            remainingTop: Math.max(0, nextTier.needTop - r.stampedTop),
          }
        : null,
    };
  });

  const sigunguBadges = rows.filter((b) => b.kind === "sigungu");
  const progressKeys = new Set(sigungus.map((s) => `${s.regionCode}:${s.code}`));
  const missing = sigunguBadges.filter((b) => !progressKeys.has(`${b.regionCode}:${b.sigunguCode}`));
  const names: BadgeNames = {
    regions: new Map(stats.map((r) => [r.code, r.shortName])),
    sigungus: new Map([
      ...(await sigunguNames(db, missing)),
      ...sigungus.map((s): [string, string] => [`${s.regionCode}:${s.code}`, s.name]),
    ]),
  };
  const earnedAtOf = (regionCode: string, code: string) =>
    sigunguBadges.find((b) => b.regionCode === regionCode && b.sigunguCode === code)?.earnedAt.toISOString() ?? null;
  const sigunguList: SigunguProgress[] = [
    ...sigungus
      .map((s) => ({ ...s, title: sigunguTitle(rules, s.name), need: countNeed(rules.sigungu, s.places), earnedAt: earnedAtOf(s.regionCode, s.code) }))
      .filter((s) => s.stamped > 0 || s.earnedAt),
    // 받은 뒤 관광지가 줄어 지금은 대상이 아닌 곳: 배지는 그대로
    ...missing.map((b) => {
      const name = names.sigungus.get(`${b.regionCode}:${b.sigunguCode}`) ?? b.sigunguCode;
      return { regionCode: b.regionCode, code: b.sigunguCode, name, places: 0, stamped: 0, title: sigunguTitle(rules, name), need: 0, earnedAt: b.earnedAt.toISOString() };
    }),
  ];

  const nationwide = rows.find((b) => b.kind === "nationwide");
  return {
    regions,
    sigungus: sigunguList,
    nationwide: {
      title: rules.nationwide.label,
      earnedAt: nationwide?.earnedAt.toISOString() ?? null,
      anyOf: rules.nationwide.anyOf.map((c) => ({
        tier: c.tier,
        label: rules.regionTiers.find((t) => t.tier === c.tier)!.label,
        count: c.count,
        reached: regions.filter((r) => r.tier !== null && tierRank(r.tier) >= tierRank(c.tier)).length,
      })),
    },
    badges: rows.map((b) => toBadgeView(rules, b, names)),
  };
}

/** 쿠폰 SPECIAL 조건(region_master): 그 시·도 마스터 배지를 받았는지 */
export async function masteredRegionCodes(db: Client, userId: number): Promise<Set<string>> {
  const rows = await db.userBadge.findMany({ where: { userId, kind: "region", tier: "master" }, select: { regionCode: true } });
  return new Set(rows.map((r) => r.regionCode));
}

/**
 * 기존 도장으로 배지를 다시 판정해 저장 (npm run badges:backfill). 이미 받은 배지는 그대로 두고 빠진 것만 추가.
 * 사용자마다 체크인과 같은 사용자 행 락 안에서 판정하므로 동시에 체크인이 들어와도 겹치지 않음. 몇 번 돌려도 결과가 같음.
 * earned_at은 실행 시각 (과거 도장 시각을 추정하지 않음).
 */
export async function backfillBadges(db: Db, nowMs: number, rules: BadgeRules): Promise<{ users: number; awarded: BadgeView[] }> {
  const users = await db.stamp.findMany({ distinct: ["userId"], select: { userId: true }, orderBy: { userId: "asc" } });
  const awarded: BadgeView[] = [];
  for (const { userId } of users) {
    const fresh = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      return awardBadges(tx, userId, nowMs, rules);
    });
    awarded.push(...fresh);
  }
  return { users: users.length, awarded };
}
