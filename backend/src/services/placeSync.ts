import type { Db } from "../db.js";
import { DEFAULT_RADIUS_METER, kstDate, type PlaceKind } from "./places.js";
import { sleep, type FetchPageFn, type TourApiItem } from "./tourapi.js";

// 축제는 이만큼 지난 날부터 시작한 것까지 가져옴 (긴 축제가 아직 진행 중일 수 있음)
export const FESTIVAL_LOOKBACK_DAYS = 90;

// 한국 영역 밖 좌표(0,0 등)는 버림
const KOREA = { minLat: 32.5, maxLat: 39, minLng: 124, maxLng: 132 };

function toHttps(url: string | undefined): string | null {
  if (!url) return null;
  return url.replace(/^http:\/\//, "https://");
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
}

/** TourAPI item → places 행. 저장할 수 없는 항목(좌표·지역·축제 기간 없음)은 null */
export function mapTourApiItem(item: TourApiItem, kind: PlaceKind, regionCodes: Set<string>): PlaceFields | null {
  const lat = Number(item.mapy);
  const lng = Number(item.mapx);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < KOREA.minLat || lat > KOREA.maxLat || lng < KOREA.minLng || lng > KOREA.maxLng) return null;
  const regionCode = item.lDongRegnCd?.trim();
  if (!regionCode || !regionCodes.has(regionCode)) return null;
  const name = item.title?.trim();
  if (!item.contentid || !name) return null;

  const eventStart = kind === "festival" ? parseYmd(item.eventstartdate) : null;
  const eventEnd = kind === "festival" ? parseYmd(item.eventenddate) : null;
  if (kind === "festival" && (!eventStart || !eventEnd)) return null;

  const address = [item.addr1, item.addr2].map((v) => v?.trim()).filter(Boolean).join(" ");
  return {
    tourapiId: item.contentid,
    contentTypeId: Number(item.contenttypeid),
    type: kind,
    name,
    address: address || null,
    lat,
    lng,
    regionCode,
    sigunguCode: item.lDongSignguCd?.trim() || null,
    imageUrl: toHttps(item.firstimage),
    thumbnailUrl: toHttps(item.firstimage2),
    imageCopyright: item.cpyrhtDivCd?.trim() || null,
    eventStart,
    eventEnd,
    tourapiModifiedAt: item.modifiedtime?.trim() || null,
  };
}

export async function upsertPlaces(db: Db, rows: PlaceFields[], syncedAt: Date) {
  if (rows.length === 0) return;
  await db.$transaction(
    rows.map((row) =>
      db.place.upsert({
        where: { tourapiId: row.tourapiId },
        // 반경, 지역 마스터 기준, v2 연결은 수집이 덮어쓰지 않음
        create: { ...row, radiusMeter: DEFAULT_RADIUS_METER[row.type], syncedAt },
        update: { ...row, syncedAt },
      })
    )
  );
}

export interface SyncOptions {
  db: Db;
  fetchPage: FetchPageFn;
  kind: PlaceKind;
  // 없으면 전국
  regionCode?: string;
  pageSize: number;
  // 호출 사이 대기(ms)
  delayMs: number;
  nowMs: number;
  log?: (message: string) => void;
}

export interface SyncResult {
  runId: number;
  pages: number;
  upserted: number;
  skipped: number;
  totalCount: number;
  done: boolean;
}

/**
 * 한 유형(관광지/축제)을 페이지 단위로 수집. 같은 (유형, 지역)의 running 기록이 있으면
 * 그 nextPage부터 이어서 받음. 페이지를 저장할 때마다 nextPage를 올리므로 어디서 끊겨도 이어짐.
 * 한도 초과·키 오류·네트워크 오류는 그대로 던지고 기록은 running으로 남김.
 */
export async function syncPlaces({
  db,
  fetchPage,
  kind,
  regionCode,
  pageSize,
  delayMs,
  nowMs,
  log = () => {},
}: SyncOptions): Promise<SyncResult> {
  const regionCodes = new Set((await db.region.findMany({ select: { code: true } })).map((r) => r.code));
  if (regionCodes.size === 0) throw new Error("regions 테이블이 비어 있어요. 지역을 먼저 넣으세요.");
  if (regionCode && !regionCodes.has(regionCode)) throw new Error(`시·도 코드 ${regionCode}가 regions에 없어요.`);

  let run = await db.syncRun.findFirst({
    where: { kind, regionCode: regionCode ?? null, status: "running" },
    orderBy: { id: "desc" },
  });
  if (run) {
    log(`이어서 수집: ${kind} ${regionCode ?? "전국"} ${run.nextPage}페이지부터`);
  } else {
    run = await db.syncRun.create({ data: { kind, regionCode: regionCode ?? null } });
  }

  const params: Record<string, string> = { numOfRows: String(pageSize) };
  if (regionCode) params.lDongRegnCd = regionCode;
  const operation = kind === "festival" ? "searchFestival2" : "areaBasedList2";
  if (kind === "festival") {
    params.eventStartDate = kstDate(nowMs, -FESTIVAL_LOOKBACK_DAYS).replaceAll("-", "");
  } else {
    params.contentTypeId = "12";
    params.arrange = "D"; // 생성일순: 수집 도중 수정된 항목이 앞 페이지로 옮겨 가지 않음
  }

  let page = run.nextPage;
  let pages = 0;
  let upserted = 0;
  let skipped = 0;
  let totalCount = run.totalCount ?? 0;

  try {
    while (true) {
      if (pages > 0) await sleep(delayMs);
      const result = await fetchPage<TourApiItem>(operation, { ...params, pageNo: String(page) });
      totalCount = result.totalCount;
      const rows = result.items
        .map((item) => mapTourApiItem(item, kind, regionCodes))
        .filter((row): row is PlaceFields => row !== null);
      await upsertPlaces(db, rows, new Date(nowMs));
      pages += 1;
      upserted += rows.length;
      skipped += result.items.length - rows.length;

      const done = result.items.length === 0 || page * pageSize >= totalCount;
      await db.syncRun.update({
        where: { id: run.id },
        data: {
          nextPage: page + 1,
          totalCount,
          upserted: { increment: rows.length },
          lastError: null,
          ...(done ? { status: "done", finishedAt: new Date(nowMs) } : {}),
        },
      });
      log(`${kind} ${regionCode ?? "전국"} ${page}/${Math.max(1, Math.ceil(totalCount / pageSize))}페이지: 저장 ${rows.length}, 건너뜀 ${result.items.length - rows.length}`);
      if (done) return { runId: run.id, pages, upserted, skipped, totalCount, done: true };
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
