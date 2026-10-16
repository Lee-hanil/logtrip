import type { Db } from "../db.js";
import { Prisma } from "../generated/prisma/client.js";
import { loadFeaturedRules, notFeaturedReason, type FeaturedRules } from "./featured.js";
import { genreOf, loadGenreRules, type GenreRules } from "./genres.js";
import { DEFAULT_RADIUS_METER, kstDate, type PlaceKind } from "./places.js";
import { sleep, type FetchPageFn, type TourApiItem } from "./tourapi.js";

// 축제는 이만큼 지난 날부터 시작한 것까지 가져옴 (긴 축제가 아직 진행 중일 수 있음)
export const FESTIVAL_LOOKBACK_DAYS = 90;

// 한국 영역 밖 좌표(0,0 등)는 버림
const KOREA = { minLat: 32.5, maxLat: 39, minLng: 124, maxLng: 132 };

/**
 * 수집 대상. 관광지(12)·문화시설(14)은 지도에서 같은 "명소"(attraction)로 다루고 contentTypeId로만 구분.
 * 음식점·숙박은 받지 않음 (가게 등록으로 들어옴)
 */
export const SYNC_TARGETS = {
  attraction: { kind: "attraction", contentTypeId: 12, label: "관광지" },
  culture: { kind: "attraction", contentTypeId: 14, label: "문화시설" },
  festival: { kind: "festival", contentTypeId: 15, label: "축제" },
} as const satisfies Record<string, { kind: PlaceKind; contentTypeId: number; label: string }>;

export type SyncTargetKey = keyof typeof SYNC_TARGETS;
export const SYNC_TARGET_KEYS = Object.keys(SYNC_TARGETS) as SyncTargetKey[];

// 제외 사유
export type SkipReason = "no_image" | "no_coords" | "unknown_region" | "no_period" | "invalid";
export type SkipCounts = Partial<Record<SkipReason, number>>;

function toHttps(url: string | undefined): string | null {
  if (!url?.trim()) return null;
  return url.trim().replace(/^http:\/\//, "https://");
}

// "20261016" → Date(UTC 자정). 형식이 틀리면 null
function parseYmd(value: string | undefined): Date | null {
  if (!value || !/^\d{8}$/.test(value)) return null;
  const date = new Date(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export interface PlaceFields {
  tourapiId: string;
  contentTypeId: number;
  type: PlaceKind;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  regionCode: string;
  sigunguCode: string | null;
  imageUrl: string | null;
  thumbnailUrl: string | null;
  imageCopyright: string | null;
  eventStart: Date | null;
  eventEnd: Date | null;
  tourapiModifiedAt: string | null;
  lclsSystm1: string | null;
  lclsSystm2: string | null;
  lclsSystm3: string | null;
}

export type MapResult = { row: PlaceFields } | { skip: SkipReason; tourapiId: string | null };

/**
 * TourAPI item → places 행, 또는 제외 사유.
 * 관광지·문화시설은 대표 이미지가 있어야 함 (사진 인증 기준 이미지). 축제와 필수 명소(featuredIds)는 이미지가 없어도 받음.
 */
export function mapTourApiItem(
  item: TourApiItem,
  kind: PlaceKind,
  regionCodes: Set<string>,
  featuredIds: Set<string> = new Set()
): MapResult {
  const tourapiId = item.contentid?.trim() || null;
  const name = item.title?.trim();
  if (!tourapiId || !name) return { skip: "invalid", tourapiId };
  const lat = Number(item.mapy);
  const lng = Number(item.mapx);
  if (!item.mapx?.trim() || !item.mapy?.trim() || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { skip: "no_coords", tourapiId };
  }
  if (lat < KOREA.minLat || lat > KOREA.maxLat || lng < KOREA.minLng || lng > KOREA.maxLng) return { skip: "no_coords", tourapiId };
  const regionCode = item.lDongRegnCd?.trim();
  if (!regionCode || !regionCodes.has(regionCode)) return { skip: "unknown_region", tourapiId };

  const eventStart = kind === "festival" ? parseYmd(item.eventstartdate) : null;
  const eventEnd = kind === "festival" ? parseYmd(item.eventenddate) : null;
  if (kind === "festival" && (!eventStart || !eventEnd)) return { skip: "no_period", tourapiId };

  const imageUrl = toHttps(item.firstimage);
  if (kind === "attraction" && !imageUrl && !featuredIds.has(tourapiId)) return { skip: "no_image", tourapiId };

  const address = [item.addr1, item.addr2].map((v) => v?.trim()).filter(Boolean).join(" ");
  return {
    row: {
      tourapiId,
      contentTypeId: Number(item.contenttypeid),
      type: kind,
      name,
      address: address || null,
      lat,
      lng,
      regionCode,
      sigunguCode: item.lDongSignguCd?.trim() || null,
      imageUrl,
      thumbnailUrl: toHttps(item.firstimage2),
      imageCopyright: item.cpyrhtDivCd?.trim() || null,
      eventStart,
      eventEnd,
      tourapiModifiedAt: item.modifiedtime?.trim() || null,
      lclsSystm1: item.lclsSystm1?.trim() || null,
      lclsSystm2: item.lclsSystm2?.trim() || null,
      lclsSystm3: item.lclsSystm3?.trim() || null,
    },
  };
}

/**
 * 저장하면서 대표 명소 기준도 적용: 기준 밖 관광지·문화시설은 숨긴 채로 넣음(not_featured), 기준 안이면 보이게.
 * 선별(not_curated)로 숨긴 곳은 기준 안이어도 숨김을 유지 (선별은 수집 끝에 applyCuration이 다시 정함).
 * 장르(data/genres.json)도 같이 계산. 반경, 지역 마스터 기준, v2 연결은 수집이 덮어쓰지 않음.
 */
export async function upsertPlaces(
  db: Db,
  rows: PlaceFields[],
  syncedAt: Date,
  rules: FeaturedRules = loadFeaturedRules(),
  genres: GenreRules = loadGenreRules()
) {
  if (rows.length === 0) return;
  const curatedOut = new Set(
    (
      await db.place.findMany({
        where: { tourapiId: { in: rows.map((r) => r.tourapiId) }, hiddenReason: "not_curated" },
        select: { tourapiId: true },
      })
    ).map((p) => p.tourapiId)
  );
  await db.$transaction(
    rows.map((row) => {
      const hiddenReason = notFeaturedReason(row, rules) ?? (curatedOut.has(row.tourapiId) ? "not_curated" : null);
      const derived = { hidden: hiddenReason !== null, hiddenReason, genre: genreOf(row, genres) };
      return db.place.upsert({
        where: { tourapiId: row.tourapiId },
        create: { ...row, ...derived, radiusMeter: DEFAULT_RADIUS_METER[row.type], syncedAt },
        update: { ...row, ...derived, syncedAt },
      });
    })
  );
}

/** 이미 있던 장소가 이번에 이미지 없음으로 빠졌으면 숨김 (지우지 않음: 도장 기록 보존). 숨긴 수 */
async function hideSkipped(db: Db, tourapiIds: string[]): Promise<number> {
  if (tourapiIds.length === 0) return 0;
  const result = await db.place.updateMany({
    where: { tourapiId: { in: tourapiIds }, hidden: false },
    data: { hidden: true, hiddenReason: "no_image" },
  });
  return result.count;
}

/** 대표 이미지 없는 관광지·문화시설을 숨김 (1단계에서 이미지 기준 없이 받은 장소 정리). 필수 명소는 제외. 숨긴 수 */
export async function hidePlacesWithoutImage(db: Db, featuredIds: Set<string> = new Set()): Promise<number> {
  const result = await db.place.updateMany({
    where: { type: "attraction", imageUrl: null, hidden: false, tourapiId: { notIn: [...featuredIds] } },
    data: { hidden: true, hiddenReason: "no_image" },
  });
  return result.count;
}

function addSkips(target: SkipCounts, source: SkipCounts) {
  for (const [reason, count] of Object.entries(source) as [SkipReason, number][]) {
    target[reason] = (target[reason] ?? 0) + count;
  }
}

/** 한 페이지 요청 파라미터 (dry-run과 실제 수집이 같이 씀) */
export function targetRequest(target: SyncTargetKey, regionCode: string | undefined, nowMs: number) {
  const params: Record<string, string> = {};
  if (regionCode) params.lDongRegnCd = regionCode;
  if (target === "festival") {
    params.eventStartDate = kstDate(nowMs, -FESTIVAL_LOOKBACK_DAYS).replaceAll("-", "");
    return { operation: "searchFestival2" as const, params };
  }
  params.contentTypeId = String(SYNC_TARGETS[target].contentTypeId);
  params.arrange = "D"; // 생성일순: 수집 도중 수정된 항목이 앞 페이지로 옮겨 가지 않음
  return { operation: "areaBasedList2" as const, params };
}

export interface SyncOptions {
  db: Db;
  fetchPage: FetchPageFn;
  target: SyncTargetKey;
  // 없으면 전국
  regionCode?: string;
  pageSize: number;
  // 호출 사이 대기(ms)
  delayMs: number;
  nowMs: number;
  log?: (message: string) => void;
  // 페이지를 받기 전마다 부름. false면 거기서 멈춤(running으로 남아 다음 실행이 이어 받음)
  beforeCall?: () => boolean;
  // 대표 명소 기준 (없으면 data/ 설정 파일)
  featured?: FeaturedRules;
  // 장르 매핑 (없으면 data/genres.json)
  genres?: GenreRules;
}

export interface SyncResult {
  runId: number;
  pages: number;
  upserted: number;
  skipped: SkipCounts;
  hidden: number;
  totalCount: number;
  done: boolean;
}

/**
 * 한 대상(관광지/문화시설/축제)·지역을 페이지 단위로 수집. 같은 (대상, 지역)의 running 기록이 있으면
 * 그 nextPage부터 이어서 받음. 페이지를 저장할 때마다 nextPage를 올리므로 어디서 끊겨도 이어짐.
 * 한도 초과·키 오류·네트워크 오류는 그대로 던지고 기록은 running으로 남김.
 */
export async function syncPlaces({
  db,
  fetchPage,
  target,
  regionCode,
  pageSize,
  delayMs,
  nowMs,
  log = () => {},
  beforeCall = () => true,
  featured = loadFeaturedRules(),
  genres = loadGenreRules(),
}: SyncOptions): Promise<SyncResult> {
  const { kind, contentTypeId, label } = SYNC_TARGETS[target];
  const regionCodes = new Set((await db.region.findMany({ select: { code: true } })).map((r) => r.code));
  if (regionCodes.size === 0) throw new Error("regions 테이블이 비어 있어요. 지역을 먼저 넣으세요.");
  if (regionCode && !regionCodes.has(regionCode)) throw new Error(`시·도 코드 ${regionCode}가 regions에 없어요.`);

  let run = await db.syncRun.findFirst({
    where: { kind, contentTypeId, regionCode: regionCode ?? null, status: "running" },
    orderBy: { id: "desc" },
  });
  if (run) {
    log(`이어서 수집: ${label} ${regionCode ?? "전국"} ${run.nextPage}페이지부터`);
  } else {
    run = await db.syncRun.create({ data: { kind, contentTypeId, regionCode: regionCode ?? null } });
  }

  const { operation, params } = targetRequest(target, regionCode, nowMs);
  params.numOfRows = String(pageSize);

  let page = run.nextPage;
  let pages = 0;
  let upserted = 0;
  let hidden = 0;
  const skipped: SkipCounts = {};
  const runSkipped: SkipCounts = { ...((run.skipped as SkipCounts | null) ?? {}) };
  let totalCount = run.totalCount ?? 0;

  try {
    while (true) {
      if (!beforeCall()) {
        return { runId: run.id, pages, upserted, skipped, hidden, totalCount, done: false };
      }
      if (pages > 0) await sleep(delayMs);
      const result = await fetchPage<TourApiItem>(operation, { ...params, pageNo: String(page) });
      totalCount = result.totalCount;
      const rows: PlaceFields[] = [];
      const pageSkips: SkipCounts = {};
      const noImageIds: string[] = [];
      for (const item of result.items) {
        const mapped = mapTourApiItem(item, kind, regionCodes, featured.places);
        if ("row" in mapped) {
          rows.push(mapped.row);
        } else {
          pageSkips[mapped.skip] = (pageSkips[mapped.skip] ?? 0) + 1;
          if (mapped.skip === "no_image" && mapped.tourapiId) noImageIds.push(mapped.tourapiId);
        }
      }
      await upsertPlaces(db, rows, new Date(nowMs), featured, genres);
      const pageHidden = await hideSkipped(db, noImageIds);
      pages += 1;
      upserted += rows.length;
      hidden += pageHidden;
      addSkips(skipped, pageSkips);
      addSkips(runSkipped, pageSkips);

      const done = result.items.length === 0 || page * pageSize >= totalCount;
      await db.syncRun.update({
        where: { id: run.id },
        data: {
          nextPage: page + 1,
          totalCount,
          upserted: { increment: rows.length },
          hidden: { increment: pageHidden },
          skipped: runSkipped as Prisma.InputJsonValue,
          lastError: null,
          ...(done ? { status: "done", finishedAt: new Date(nowMs) } : {}),
        },
      });
      const skipCount = result.items.length - rows.length;
      log(`${label} ${regionCode ?? "전국"} ${page}/${Math.max(1, Math.ceil(totalCount / pageSize))}페이지: 저장 ${rows.length}, 제외 ${skipCount}`);
      if (done) return { runId: run.id, pages, upserted, skipped, hidden, totalCount, done: true };
      page += 1;
    }
  } catch (error) {
    await db.syncRun.update({
      where: { id: run.id },
      data: { lastError: error instanceof Error ? error.message : String(error) },
    });
    throw error;
  }
}

/** 최근(sinceMs 이후)에 끝난 (대상, 지역) 실행이 있는지. 여러 날에 나눠 돌릴 때 끝난 단위를 건너뜀 */
export async function isRecentlyDone(db: Db, target: SyncTargetKey, regionCode: string | undefined, sinceMs: number) {
  const { kind, contentTypeId } = SYNC_TARGETS[target];
  const run = await db.syncRun.findFirst({
    where: { kind, contentTypeId, regionCode: regionCode ?? null, status: "done", finishedAt: { gte: new Date(sinceMs) } },
    select: { id: true },
  });
  return run !== null;
}

// ── dry-run ──

export interface EstimateRow {
  target: SyncTargetKey;
  regionCode: string;
  totalCount: number;
  sampled: number;
  sampleSkipped: SkipCounts;
  // 표본 비율로 추정한 저장·제외 수
  estimatedSaved: number;
  estimatedSkipped: number;
  // 실제 수집에 필요한 페이지(호출) 수
  calls: number;
}

/**
 * 실제 수집 전 추정: (대상, 지역)마다 첫 페이지 sampleSize개를 받아 전체 개수와 제외 비율을 봄. DB에는 쓰지 않음.
 * 이미지 유무는 API로 거를 수 없어(arrange 무관) 표본 비율로 추정함.
 */
export async function estimateSync({
  fetchPage,
  targets,
  regionCodes,
  pageSize,
  sampleSize,
  nowMs,
  delayMs,
  featured = loadFeaturedRules(),
}: {
  featured?: FeaturedRules;
  fetchPage: FetchPageFn;
  targets: SyncTargetKey[];
  regionCodes: string[];
  pageSize: number;
  sampleSize: number;
  nowMs: number;
  delayMs: number;
}): Promise<{ rows: EstimateRow[]; sampleCalls: number }> {
  const known = new Set(regionCodes);
  const rows: EstimateRow[] = [];
  let sampleCalls = 0;
  for (const target of targets) {
    for (const regionCode of regionCodes) {
      if (sampleCalls > 0) await sleep(delayMs);
      const { operation, params } = targetRequest(target, regionCode, nowMs);
      const result = await fetchPage<TourApiItem>(operation, { ...params, numOfRows: String(sampleSize), pageNo: "1" });
      sampleCalls += 1;
      const sampleSkipped: SkipCounts = {};
      for (const item of result.items) {
        const mapped = mapTourApiItem(item, SYNC_TARGETS[target].kind, known, featured.places);
        if ("skip" in mapped) sampleSkipped[mapped.skip] = (sampleSkipped[mapped.skip] ?? 0) + 1;
      }
      const sampled = result.items.length;
      const skippedInSample = Object.values(sampleSkipped).reduce((a, b) => a + (b ?? 0), 0);
      const skipRatio = sampled > 0 ? skippedInSample / sampled : 0;
      const estimatedSkipped = Math.round(result.totalCount * skipRatio);
      rows.push({
        target,
        regionCode,
        totalCount: result.totalCount,
        sampled,
        sampleSkipped,
        estimatedSaved: result.totalCount - estimatedSkipped,
        estimatedSkipped,
        calls: Math.max(1, Math.ceil(result.totalCount / pageSize)),
      });
    }
  }
  return { rows, sampleCalls };
}
