import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Db } from "../db.js";
import { notFeaturedReason, type FeaturedRules } from "./featured.js";
import { GENRES } from "./genres.js";

const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data");

export const GRADES = ["S", "A", "B", "C"] as const;
export type Grade = (typeof GRADES)[number];

const isGrade = (v: unknown): v is Grade => typeof v === "string" && (GRADES as readonly string[]).includes(v);

/**
 * 대표 명소 선별 (설정 파일, 코드 아님):
 * - data/curation.json: 전국 목표 수, 시·도 최소, 시·군·구 상한 비율, 채우는 등급, 등급 파일에 없는 곳의 등급
 * - data/place-grades.json: contentId → 유명도 등급 (S/A/B/C)과 근거
 * 관광지·문화시설만 대상이고 축제는 개수와 상관없이 그대로. 필수 명소(featured-places.json)는 항상 포함.
 */
export interface CurationConfig {
  target: number;
  minPerRegion: number;
  maxSigunguShare: number;
  // 이 순서로 채움 (필수 명소 다음). 시·도 최소를 못 채우면 나머지 등급도 씀
  fillGrades: Grade[];
  // 등급 파일에 없는 장소 (새로 수집된 곳 등)
  defaultGrade: Grade;
  grades: Map<string, Grade>;
}

export function loadCurationConfig(dir = DATA_DIR): CurationConfig {
  const read = (file: string) => JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8"));
  const fail = (message: string): never => {
    throw new Error(`data/curation.json·place-grades.json: ${message}`);
  };
  const settings = read("curation.json");
  const { target, minPerRegion, maxSigunguShare, fillGrades, defaultGrade } = settings;
  if (!Number.isInteger(target) || target < 1) fail("target은 1 이상 정수여야 해요.");
  if (!Number.isInteger(minPerRegion) || minPerRegion < 0) fail("minPerRegion은 0 이상 정수여야 해요.");
  if (typeof maxSigunguShare !== "number" || maxSigunguShare <= 0 || maxSigunguShare > 1) fail("maxSigunguShare는 0보다 크고 1 이하여야 해요.");
  if (!Array.isArray(fillGrades) || fillGrades.length === 0 || !fillGrades.every(isGrade) || new Set(fillGrades).size !== fillGrades.length) {
    fail("fillGrades는 S, A, B, C 중 겹치지 않는 목록이어야 해요.");
  }
  if (!isGrade(defaultGrade)) fail("defaultGrade는 S, A, B, C 중 하나여야 해요.");

  const entries = read("place-grades.json").grades;
  if (!Array.isArray(entries)) fail("place-grades.json의 grades는 { contentId, grade, reason } 목록이어야 해요.");
  const grades = new Map<string, Grade>();
  for (const e of entries) {
    if (typeof e?.contentId !== "string" || !/^\d+$/.test(e.contentId)) fail(`contentId가 올바르지 않아요: ${JSON.stringify(e?.contentId)}`);
    if (!isGrade(e.grade)) fail(`${e.contentId}의 grade가 올바르지 않아요: ${JSON.stringify(e.grade)}`);
    if (grades.has(e.contentId)) fail(`${e.contentId}가 두 번 있어요.`);
    grades.set(e.contentId, e.grade);
  }
  return { target, minPerRegion, maxSigunguShare, fillGrades, defaultGrade, grades };
}

/** 선별 후보 한 곳 (보이는 관광지·문화시설, 또는 선별로 숨긴 곳) */
export interface CurationCandidate {
  id: number;
  tourapiId: string;
  regionCode: string;
  // 시 단위 시·군·구 (구가 있는 시의 구는 그 시). 모르면 null
  sigungu: string | null;
  genre: string | null;
  hasImage: boolean;
}

export interface RegionPlan {
  regionCode: string;
  candidates: number;
  quota: number;
  selected: number;
  must: number;
  // 선택된 곳의 등급별 수 (필수 명소는 must로 따로 셈)
  byGrade: Record<Grade, number>;
  // 후보 전체의 등급별 수
  candidatesByGrade: Record<Grade, number>;
  // 시·군·구 상한(한 곳당 최대 수)
  sigunguCap: number;
  // 상한 때문에 몫을 못 채워 상한을 풀고 채운 수 (시·군·구가 적은 시·도)
  capRelaxed: number;
}

export interface CurationPlan {
  selected: Set<number>;
  regions: RegionPlan[];
}

const emptyByGrade = (): Record<Grade, number> => ({ S: 0, A: 0, B: 0, C: 0 });

/**
 * 시·도별 몫: 먼저 각 시·도에 min(최소, 후보 수)(필수 명소가 더 많으면 그 수)를 주고,
 * 남은 수를 후보 수 비율로 나눔. 한 시·도가 채울 수 있는 수(필수 + fillGrades 등급 후보, 최소 이상)를 넘으면
 * 넘친 몫은 아직 여유 있는 시·도에 다시 비율대로 나눔 (정수는 큰 나머지 순).
 */
export function allocateQuotas(
  regions: { regionCode: string; candidates: number; must: number; fillable: number }[],
  { target, minPerRegion }: { target: number; minPerRegion: number }
): Map<string, number> {
  const quota = new Map<string, number>();
  const cap = new Map<string, number>();
  for (const r of regions) {
    const floor = Math.max(Math.min(minPerRegion, r.candidates), r.must);
    quota.set(r.regionCode, floor);
    cap.set(r.regionCode, Math.max(floor, Math.min(r.candidates, r.fillable)));
  }
  let remaining = target - [...quota.values()].reduce((a, b) => a + b, 0);
  while (remaining > 0) {
    const open = regions.filter((r) => quota.get(r.regionCode)! < cap.get(r.regionCode)!);
    if (open.length === 0) break;
    const weight = open.reduce((a, r) => a + r.candidates, 0);
    const shares = open.map((r) => {
      const exact = (remaining * r.candidates) / weight;
      const room = cap.get(r.regionCode)! - quota.get(r.regionCode)!;
      return { r, whole: Math.min(Math.floor(exact), room), frac: exact - Math.floor(exact), room };
    });
    let given = shares.reduce((a, s) => a + s.whole, 0);
    // 큰 나머지 순으로 1씩 (여유가 있는 곳만)
    for (const s of [...shares].sort((a, b) => b.frac - a.frac || a.r.regionCode.localeCompare(b.r.regionCode))) {
      if (given >= remaining) break;
      if (s.whole < s.room) {
        s.whole += 1;
        given += 1;
      }
    }
    if (given === 0) break;
    for (const s of shares) quota.set(s.r.regionCode, quota.get(s.r.regionCode)! + s.whole);
    remaining -= given;
  }
  return quota;
}

/**
 * 선별 계획 (DB에 쓰지 않음). 시·도마다 필수 명소 → fillGrades 등급 순으로 채우고,
 * 같은 등급 안에서는 지금까지 고른 수가 가장 적은 장르부터 한 곳씩(장르가 고르게 섞이도록).
 * 같은 장르 안에서는 대표 사진이 있는 곳, 그다음 id 순. 시·군·구 한 곳이 몫의 maxSigunguShare를 넘지 않게 하되,
 * 그것 때문에 몫을 못 채우면 상한을 풀고 채움. 시·도 최소를 못 채우면 나머지 등급도 씀.
 */
export function planCuration(candidates: CurationCandidate[], config: CurationConfig, mustIds: Set<string>): CurationPlan {
  const gradeOf = (c: CurationCandidate): Grade => config.grades.get(c.tourapiId) ?? config.defaultGrade;
  const byRegion = new Map<string, CurationCandidate[]>();
  for (const c of candidates) byRegion.set(c.regionCode, [...(byRegion.get(c.regionCode) ?? []), c]);

  const summaries = [...byRegion.entries()].map(([regionCode, list]) => {
    const must = list.filter((c) => mustIds.has(c.tourapiId)).length;
    const fillable = list.filter((c) => mustIds.has(c.tourapiId) || config.fillGrades.includes(gradeOf(c))).length;
    return { regionCode, candidates: list.length, must, fillable };
  });
  const quotas = allocateQuotas(summaries, config);

  const selected = new Set<number>();
  const regions: RegionPlan[] = [];
  const genreRank = (g: string | null) => (g ? (GENRES as readonly string[]).indexOf(g) : GENRES.length);
  const better = (a: CurationCandidate, b: CurationCandidate) => Number(b.hasImage) - Number(a.hasImage) || a.id - b.id;

  for (const [regionCode, list] of byRegion) {
    const quota = quotas.get(regionCode)!;
    const sigunguCap = Math.max(1, Math.ceil(quota * config.maxSigunguShare));
    const picked = new Set<number>();
    const perSigungu = new Map<string, number>();
    const perGenre = new Map<string, number>();
    const byGrade = emptyByGrade();
    const candidatesByGrade = emptyByGrade();
    list.forEach((c) => (candidatesByGrade[gradeOf(c)] += 1));
    let capRelaxed = 0;

    const take = (c: CurationCandidate) => {
      picked.add(c.id);
      const sg = c.sigungu ?? `?${c.id}`;
      perSigungu.set(sg, (perSigungu.get(sg) ?? 0) + 1);
      perGenre.set(c.genre ?? "", (perGenre.get(c.genre ?? "") ?? 0) + 1);
    };
    const underCap = (c: CurationCandidate) => c.sigungu === null || (perSigungu.get(c.sigungu) ?? 0) < sigunguCap;

    // 1. 필수 명소 (상한에 세지만 빼지 않음)
    const must = list.filter((c) => mustIds.has(c.tourapiId));
    must.forEach(take);

    // 2. 등급 순, 등급 안에서는 장르 라운드로빈
    const fillGrade = (grade: Grade, limit: number, respectCap: boolean) => {
      const pool = new Map<string, CurationCandidate[]>();
      for (const c of list) {
        if (picked.has(c.id) || gradeOf(c) !== grade) continue;
        pool.set(c.genre ?? "", [...(pool.get(c.genre ?? "") ?? []), c]);
      }
      pool.forEach((arr) => arr.sort(better));
      while (picked.size < limit) {
        const genres = [...pool.entries()]
          .map(([g, arr]) => ({ g, arr: arr.filter((c) => !picked.has(c.id) && (!respectCap || underCap(c))) }))
          .filter((e) => e.arr.length > 0)
          .sort((a, b) => (perGenre.get(a.g) ?? 0) - (perGenre.get(b.g) ?? 0) || genreRank(a.g || null) - genreRank(b.g || null));
        if (genres.length === 0) break;
        const c = genres[0].arr[0];
        take(c);
        byGrade[grade] += 1;
        if (!respectCap) capRelaxed += 1;
      }
    };
    const order = [...config.fillGrades, ...GRADES.filter((g) => !config.fillGrades.includes(g))];
    const floor = Math.max(Math.min(config.minPerRegion, list.length), must.length);
    for (const grade of order) {
      // fillGrades 밖의 등급은 시·도 최소까지만
      const limit = config.fillGrades.includes(grade) ? quota : Math.min(quota, floor);
      fillGrade(grade, limit, true);
    }
    for (const grade of order) {
      const limit = config.fillGrades.includes(grade) ? quota : Math.min(quota, floor);
      fillGrade(grade, limit, false);
    }

    picked.forEach((id) => selected.add(id));
    regions.push({
      regionCode,
      candidates: list.length,
      quota,
      selected: picked.size,
      must: must.length,
      byGrade,
      candidatesByGrade,
      sigunguCap,
      capRelaxed,
    });
  }
  return { selected, regions };
}

/**
 * 선별 후보: 관광지·문화시설 중 보이는 곳과 선별로 숨긴 곳, 그리고 필수 명소(숨김 사유와 상관없이).
 * 대표 명소 기준·이미지로 숨긴 일반 장소는 제외.
 */
export async function loadCurationCandidates(db: Db, featured: FeaturedRules): Promise<CurationCandidate[]> {
  const must = [...featured.places];
  const rows = await db.$queryRaw<
    { id: number; tourapi_id: string; region_code: string; sigungu: string | null; genre: string | null; image_url: string | null; lcls_systm3: string | null }[]
  >`
    SELECT p.id, p.tourapi_id, p.region_code, COALESCE(s.parent_code, p.sigungu_code) AS sigungu, p.genre, p.image_url, p.lcls_systm3
    FROM places p
    LEFT JOIN sigungus s ON s.region_code = p.region_code AND s.code = p.sigungu_code
    WHERE p.type = 'attraction'
      AND (NOT p.hidden OR p.hidden_reason = 'not_curated' OR p.tourapi_id = ANY(${must}::text[]))
    ORDER BY p.id`;
  return rows
    .filter((r) => featured.places.has(r.tourapi_id) || (r.image_url !== null && notFeaturedReason({ type: "attraction", tourapiId: r.tourapi_id, lclsSystm3: r.lcls_systm3 }, featured) === null))
    .map((r) => ({
      id: r.id,
      tourapiId: r.tourapi_id,
      regionCode: r.region_code,
      sigungu: r.sigungu,
      genre: r.genre,
      hasImage: r.image_url !== null,
    }));
}

export interface ApplyCurationResult {
  plan: CurationPlan;
  hidden: number;
  shown: number;
}

/**
 * 선별을 DB에 반영: 뽑히지 않은 후보는 숨김(not_curated, 지우지 않음: 도장 기록 보존), 뽑혔는데 not_curated면 다시 보임.
 * 필수 명소는 not_featured·no_image로 숨겨져 있어도 보이게 함 (대표 이미지가 없으면 사진 판정은 no_reference).
 * dryRun이면 계획만 돌려줌.
 */
export async function applyCuration(
  db: Db,
  config: CurationConfig,
  featured: FeaturedRules,
  { dryRun = false }: { dryRun?: boolean } = {}
): Promise<ApplyCurationResult> {
  const candidates = await loadCurationCandidates(db, featured);
  const plan = planCuration(candidates, config, featured.places);
  if (dryRun) return { plan, hidden: 0, shown: 0 };
  const selected = [...plan.selected];
  const dropped = candidates.filter((c) => !plan.selected.has(c.id)).map((c) => c.id);
  return db.$transaction(async (tx) => {
    const hidden = await tx.place.updateMany({
      where: { id: { in: dropped }, hidden: false },
      data: { hidden: true, hiddenReason: "not_curated" },
    });
    const shown = await tx.place.updateMany({
      where: { id: { in: selected }, hiddenReason: { in: ["not_curated", "not_featured", "no_image"] } },
      data: { hidden: false, hiddenReason: null },
    });
    return { plan, hidden: hidden.count, shown: shown.count };
  });
}
