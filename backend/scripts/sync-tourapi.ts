// TourAPI 관광지·문화시설·축제를 places에 수집합니다. 끊기면 같은 명령으로 다시 실행하면 이어서 받습니다.
//
//   npm run sync:tourapi -- --dry-run            먼저 예상 개수·호출 수만 확인 (DB에 쓰지 않음, 호출 약 50번)
//   npm run sync:tourapi                         전국 관광지 + 문화시설 + 축제
//   npm run sync:tourapi -- --max-calls 900      오늘은 900번까지만 부르고 멈춤 (다음 날 같은 명령으로 이어서)
//   npm run sync:tourapi -- --region 11          서울만
//   npm run sync:tourapi -- --kind culture       문화시설만 (attraction | culture | festival | all)
//   옵션: --page-size 500 --delay 1000(ms) --refresh(최근 7일 안에 끝난 단위도 다시) --no-link(v2 명소 연결 생략)
//
// 기준: 관광지·문화시설은 대표 이미지가 있어야 저장(없으면 제외, 이미 있던 장소는 숨김). 축제는 이미지 없어도 저장.
// 대표 명소 기준(data/featured-categories.json, data/featured-places.json) 밖이면 숨긴 채로 저장(not_featured).
// 필수 명소는 분류·이미지와 상관없이 보임. 좌표 없는 항목은 제외. 같은 contentid는 갱신(upsert). 도장이 걸린 장소는 지우지 않음.
// 다 받으면 대표 명소 선별(data/curation.json, place-grades.json)을 다시 적용 (선별에서 빠진 곳은 not_curated로 숨김).
// 장르(data/genres.json)는 저장할 때와 끝에 한 번 더 계산. 시·군·구 이름(ldongCode2)도 시작할 때 받음(1번).

import { parseArgs } from "node:util";

import { config } from "../src/config.js";
import { loadData } from "../src/data.js";
import { createDb } from "../src/db.js";
import { applyFeaturedRule, loadFeaturedRules } from "../src/services/featured.js";
import { applyCuration, loadCurationConfig } from "../src/services/curation.js";
import { applyGenreRule, loadGenreRules } from "../src/services/genres.js";
import { linkLegacyLocations } from "../src/services/legacyLink.js";
import {
  SYNC_TARGETS,
  SYNC_TARGET_KEYS,
  estimateSync,
  hidePlacesWithoutImage,
  isRecentlyDone,
  syncPlaces,
  type SkipCounts,
  type SkipReason,
  type SyncTargetKey,
} from "../src/services/placeSync.js";
import { readRegionSeeds, upsertRegions } from "../src/services/regions.js";
import { fetchSigungus, upsertSigungus } from "../src/services/sigungu.js";
import { TourApiAuthError, TourApiQuotaError, createTourApiClient, type FetchPageFn } from "../src/services/tourapi.js";

// 공공데이터포털 "한국관광공사_국문 관광정보 서비스_GW" 개발계정 일일 트래픽
// 출처: https://www.data.go.kr/data/15101578/openapi.do (2026-10-13 확인: 개발계정 1,000)
const DAILY_LIMIT = 1000;
// 끝난 단위를 건너뛰는 기간 (여러 날에 나눠 돌릴 때)
const RESUME_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const SKIP_LABEL: Record<SkipReason, string> = {
  no_image: "이미지 없음",
  no_coords: "좌표 없음",
  unknown_region: "지역 모름",
  no_period: "축제 기간 없음",
  invalid: "id·이름 없음",
};

const { values } = parseArgs({
  options: {
    region: { type: "string" },
    kind: { type: "string", default: "all" },
    "page-size": { type: "string", default: "500" },
    delay: { type: "string", default: "1000" },
    "max-calls": { type: "string" },
    sample: { type: "string", default: "100" },
    "dry-run": { type: "boolean", default: false },
    refresh: { type: "boolean", default: false },
    "no-link": { type: "boolean", default: false },
  },
});

const targets: SyncTargetKey[] =
  values.kind === "all" ? SYNC_TARGET_KEYS : SYNC_TARGET_KEYS.includes(values.kind as SyncTargetKey) ? [values.kind as SyncTargetKey] : [];
if (targets.length === 0) {
  console.error("--kind는 all, attraction, culture, festival 중 하나예요.");
  process.exit(1);
}
const pageSize = Number(values["page-size"]);
const delayMs = Number(values.delay);
const sampleSize = Number(values.sample);
const maxCalls = values["max-calls"] === undefined ? Infinity : Number(values["max-calls"]);
if (
  !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000 ||
  !Number.isInteger(delayMs) || delayMs < 0 ||
  !Number.isInteger(sampleSize) || sampleSize < 1 || sampleSize > 1000 ||
  !(maxCalls === Infinity || (Number.isInteger(maxCalls) && maxCalls > 1))
) {
  console.error("--page-size·--sample은 1~1000, --delay는 0 이상, --max-calls는 2 이상 정수예요.");
  process.exit(1);
}

// 호출 수 세기 (키는 클라이언트 안에서만 씀)
let calls = 0;
const client = createTourApiClient({ serviceKey: config.tourapiKey });
const fetchPage = (async (operation, params) => {
  calls += 1;
  return client(operation, params);
}) as FetchPageFn;

const featured = loadFeaturedRules();
const genres = loadGenreRules();
const seeds = readRegionSeeds();
const regionName = new Map(seeds.map((s) => [s.code, s.shortName]));
if (values.region && !regionName.has(values.region)) {
  console.error(`시·도 코드 ${values.region}가 data/regions-v3.json에 없어요.`);
  process.exit(1);
}
const regionCodes = values.region ? [values.region] : seeds.map((s) => s.code);

const pad = (text: string | number, width: number) => String(text).padStart(width);
const sumSkips = (s: SkipCounts) => Object.values(s).reduce((a, b) => a + (b ?? 0), 0);

async function dryRun() {
  console.log(`dry-run: ${targets.map((t) => SYNC_TARGETS[t].label).join("·")}, ${regionCodes.length}개 시·도, 표본 ${sampleSize}개, 페이지 크기 ${pageSize}`);
  const { rows, sampleCalls } = await estimateSync({
    fetchPage,
    targets,
    regionCodes,
    pageSize,
    sampleSize,
    nowMs: Date.now(),
    delayMs,
    featured,
  });

  const header = ["시·도".padEnd(6), ...targets.map((t) => pad(`${SYNC_TARGETS[t].label}(저장/전체)`, 18)), pad("호출", 6)];
  console.log(`\n${header.join(" ")}`);
  let totalCalls = 2; // ldongCode2 시·도 1번 + 시·군·구 전체 목록 1번
  const totals = Object.fromEntries(targets.map((t) => [t, { saved: 0, total: 0 }])) as Record<SyncTargetKey, { saved: number; total: number }>;
  const skipTotals: SkipCounts = {};
  for (const code of regionCodes) {
    const cells = targets.map((t) => {
      const row = rows.find((r) => r.target === t && r.regionCode === code)!;
      totals[t].saved += row.estimatedSaved;
      totals[t].total += row.totalCount;
      return pad(`약 ${row.estimatedSaved}/${row.totalCount}`, 18);
    });
    const regionCalls = rows.filter((r) => r.regionCode === code).reduce((a, r) => a + r.calls, 0);
    totalCalls += regionCalls;
    console.log([(regionName.get(code) ?? code).padEnd(6), ...cells, pad(regionCalls, 6)].join(" "));
  }
  for (const row of rows) {
    // 표본 비율을 전체로 늘린 사유별 추정
    for (const [reason, n] of Object.entries(row.sampleSkipped) as [SkipReason, number][]) {
      skipTotals[reason] = (skipTotals[reason] ?? 0) + (row.sampled ? Math.round((n / row.sampled) * row.totalCount) : 0);
    }
  }
  console.log(["합계".padEnd(6), ...targets.map((t) => pad(`약 ${totals[t].saved}/${totals[t].total}`, 18)), pad(totalCalls, 6)].join(" "));

  const savedAll = targets.reduce((a, t) => a + totals[t].saved, 0);
  const totalAll = targets.reduce((a, t) => a + totals[t].total, 0);
  console.log(`\n예상 저장: 약 ${savedAll}곳 / TourAPI 전체 ${totalAll}건`);
  console.log(`예상 제외(표본 비율 추정): ${Object.entries(skipTotals).map(([r, n]) => `${SKIP_LABEL[r as SkipReason]} 약 ${n}`).join(", ") || "없음"}`);
  console.log(`필요한 호출: ${totalCalls}번 (페이지 크기 ${pageSize}, 시·도·시·군·구 정보 2번 포함). 이번 dry-run에 ${sampleCalls}번 사용`);
  const today = totalCalls + calls;
  if (today <= DAILY_LIMIT) {
    console.log(`하루 한도 ${DAILY_LIMIT}건 안에 끝나요 (오늘 dry-run ${calls}번 + 수집 ${totalCalls}번 = ${today}번).`);
  } else {
    const perDay = DAILY_LIMIT - 100;
    console.log(`하루 한도 ${DAILY_LIMIT}건을 넘어요. --max-calls ${perDay}로 하루 ${perDay}번씩 약 ${Math.ceil(totalCalls / perDay)}일에 나눠 돌리세요.`);
  }
}

async function run() {
  const db = createDb(config.databaseUrl);
  try {
    // 1. 시·도: 시드 파일 기준, 정식 이름은 ldongCode2에서
    const official = await fetchPage<{ code: string; name: string }>("ldongCode2", { numOfRows: "100", pageNo: "1" });
    const names = new Map(official.items.map((item) => [String(item.code), item.name]));
    const upserted = await upsertRegions(db, names);
    const missing = [...names.keys()].filter((code) => !regionName.has(code));
    if (missing.length > 0) {
      console.warn(`[경고] TourAPI에는 있는데 data/regions-v3.json에 없는 시·도: ${missing.map((c) => `${c} ${names.get(c)}`).join(", ")}`);
    }
    console.log(`지역 ${upserted.length}곳 갱신`);
    const sigungus = await upsertSigungus(db, await fetchSigungus(fetchPage, seeds.map((s) => s.code)));
    console.log(`시·군·구 ${sigungus}곳 이름 갱신`);

    // 2. 1단계에서 이미지 기준 없이 받은 장소 정리 (지우지 않고 숨김)
    const hiddenOld = await hidePlacesWithoutImage(db, featured.places);
    if (hiddenOld > 0) console.log(`대표 이미지 없는 기존 관광지 ${hiddenOld}곳을 숨겼어요 (도장 기록은 그대로).`);

    // 3. 대상 × 시·도
    type Line = { target: SyncTargetKey; region: string; saved: number; skipped: SkipCounts; hidden: number; status: string };
    const lines: Line[] = [];
    let stopped = false;
    const now = Date.now();
    outer: for (const target of targets) {
      for (const code of regionCodes) {
        if (!values.refresh && (await isRecentlyDone(db, target, code, now - RESUME_WINDOW_MS))) {
          lines.push({ target, region: code, saved: 0, skipped: {}, hidden: 0, status: "최근 완료, 건너뜀" });
          continue;
        }
        const result = await syncPlaces({
          db,
          fetchPage,
          target,
          regionCode: code,
          pageSize,
          delayMs,
          nowMs: Date.now(),
          log: (message) => console.log(message),
          beforeCall: () => calls < maxCalls,
          featured,
          genres,
        });
        lines.push({
          target,
          region: code,
          saved: result.upserted,
          skipped: result.skipped,
          hidden: result.hidden,
          status: result.done ? "완료" : "멈춤",
        });
        if (!result.done) {
          stopped = true;
          break outer;
        }
      }
    }

    // 4. 요약
    console.log(`\n── 이번 실행 요약 (호출 ${calls}번) ──`);
    for (const target of targets) {
      const mine = lines.filter((l) => l.target === target);
      if (mine.length === 0) continue;
      console.log(`\n[${SYNC_TARGETS[target].label}]`);
      for (const l of mine) {
        const skips = Object.entries(l.skipped).map(([r, n]) => `${SKIP_LABEL[r as SkipReason]} ${n}`).join(", ");
        console.log(
          `${(regionName.get(l.region) ?? l.region).padEnd(6)} 저장 ${pad(l.saved, 5)}  제외 ${pad(sumSkips(l.skipped), 4)}${skips ? ` (${skips})` : ""}${l.hidden ? `  숨김 ${l.hidden}` : ""}  ${l.status}`
        );
      }
    }
    // 대표 명소 기준을 저장된 분류로 한 번 더 적용 (수집하지 않은 단위·예전 행까지)
    if (!stopped) {
      const applied = await applyFeaturedRule(db, featured);
      console.log(`\n대표 명소 기준: 숨김 ${applied.hidden}, 다시 보임 ${applied.shown}, 분류 모름 ${applied.unknownCategory}`);
      const genreResult = await applyGenreRule(db, genres);
      console.log(`장르: 바뀐 곳 ${genreResult.changed}, 기본값(${genres.fallback}) ${genreResult.fallback}`);
      // 대표 명소 선별 (data/curation.json, place-grades.json). 새로 들어온 곳도 여기서 정해짐
      const curated = await applyCuration(db, loadCurationConfig(), featured);
      console.log(`선별: ${curated.plan.selected.size}곳 보임, 숨김 ${curated.hidden}, 다시 보임 ${curated.shown}`);
    }

    const byRegion = await db.$queryRaw<{ region_code: string; content_type_id: number; visible: bigint; hidden: bigint }[]>`
      SELECT region_code, content_type_id,
        count(*) FILTER (WHERE NOT hidden) AS visible, count(*) FILTER (WHERE hidden) AS hidden
      FROM places GROUP BY 1, 2`;
    console.log("\n── DB 전체 (보임/숨김) ──");
    console.log(["시·도".padEnd(6), pad("관광지", 12), pad("문화시설", 12), pad("축제", 12)].join(" "));
    for (const code of seeds.map((s) => s.code)) {
      const cell = (type: number) => {
        const row = byRegion.find((r) => r.region_code === code && r.content_type_id === type);
        return pad(row ? `${row.visible}/${row.hidden}` : "0/0", 12);
      };
      console.log([(regionName.get(code) ?? code).padEnd(6), cell(12), cell(14), cell(15)].join(" "));
    }

    if (stopped) {
      console.log(`\n--max-calls ${maxCalls}에 닿아 멈췄어요. 내일 같은 명령을 다시 실행하면 멈춘 곳부터 이어서 받아요.`);
    }

    // 5. v2 명소 연결 (다 받았을 때만)
    if (!values["no-link"] && !stopped) {
      const { linked, unmatched } = await linkLegacyLocations(db, loadData().locations);
      console.log(`v2 명소 연결: ${linked.length}곳 연결, ${unmatched.length}곳 못 찾음`);
    }
  } finally {
    await db.$disconnect();
  }
}

async function main() {
  if (values["dry-run"]) return dryRun();
  if (!config.databaseUrl) throw new Error("DATABASE_URL이 없어요. backend/.env에 넣으세요.");
  return run();
}

main().catch((error) => {
  if (error instanceof TourApiQuotaError) {
    console.error(`${error.message}\n내일 같은 명령을 다시 실행하면 멈춘 페이지부터 이어서 받아요. (오늘 호출 ${calls}번)`);
    process.exitCode = 2;
  } else if (error instanceof TourApiAuthError) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    console.error(`수집이 멈췄어요: ${error instanceof Error ? error.message : error}\n같은 명령을 다시 실행하면 이어서 받아요.`);
    process.exitCode = 1;
  }
});
