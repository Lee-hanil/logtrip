// TourAPI 관광지·축제를 places에 수집합니다. 끊기면 같은 명령으로 다시 실행하면 이어서 받습니다.
//
//   npm run sync:tourapi                       전국 관광지 + 축제
//   npm run sync:tourapi -- --region 11        서울만 (빠른 확인용)
//   npm run sync:tourapi -- --kind festival    축제만
//   옵션: --page-size 500 --delay 1000(ms) --no-link(v2 명소 연결 생략)

import { parseArgs } from "node:util";

import { config } from "../src/config.js";
import { loadData } from "../src/data.js";
import { createDb } from "../src/db.js";
import { linkLegacyLocations } from "../src/services/legacyLink.js";
import { syncPlaces } from "../src/services/placeSync.js";
import type { PlaceKind } from "../src/services/places.js";
import { readRegionSeeds, upsertRegions } from "../src/services/regions.js";
import { TourApiAuthError, TourApiQuotaError, createTourApiClient } from "../src/services/tourapi.js";

const { values } = parseArgs({
  options: {
    region: { type: "string" },
    kind: { type: "string", default: "all" },
    "page-size": { type: "string", default: "500" },
    delay: { type: "string", default: "1000" },
    "no-link": { type: "boolean", default: false },
  },
});

const kinds: PlaceKind[] =
  values.kind === "all" ? ["attraction", "festival"] : values.kind === "attraction" || values.kind === "festival" ? [values.kind] : [];
if (kinds.length === 0) {
  console.error("--kind는 all, attraction, festival 중 하나예요.");
  process.exit(1);
}
const pageSize = Number(values["page-size"]);
const delayMs = Number(values.delay);
if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000 || !Number.isInteger(delayMs) || delayMs < 0) {
  console.error("--page-size는 1~1000, --delay는 0 이상 정수(ms)예요.");
  process.exit(1);
}
if (!config.databaseUrl) {
  console.error("DATABASE_URL이 없어요. backend/.env에 넣으세요.");
  process.exit(1);
}

const db = createDb(config.databaseUrl);
const fetchPage = createTourApiClient({ serviceKey: config.tourapiKey });

async function main() {
  // 1. 시·도: 시드 파일 기준, 정식 이름은 ldongCode2에서
  const official = await fetchPage<{ code: string; name: string }>("ldongCode2", { numOfRows: "100", pageNo: "1" });
  const names = new Map(official.items.map((item) => [String(item.code), item.name]));
  const seeds = await upsertRegions(db, names);
  const seedCodes = new Set(seeds.map((s) => s.code));
  const missing = [...names.keys()].filter((code) => !seedCodes.has(code));
  if (missing.length > 0) {
    console.warn(`[경고] TourAPI에는 있는데 data/regions-v3.json에 없는 시·도: ${missing.map((c) => `${c} ${names.get(c)}`).join(", ")}`);
  }
  console.log(`지역 ${seeds.length}곳 갱신`);

  // 2. 장소
  for (const kind of kinds) {
    const result = await syncPlaces({
      db,
      fetchPage,
      kind,
      regionCode: values.region,
      pageSize,
      delayMs,
      nowMs: Date.now(),
      log: (message) => console.log(message),
    });
    console.log(`${kind} 완료: ${result.pages}페이지, 저장 ${result.upserted}, 건너뜀 ${result.skipped} (전체 ${result.totalCount})`);
  }

  // 3. v2 명소 연결 (v2 체크인 버튼용)
  if (!values["no-link"]) {
    const { linked, unmatched } = await linkLegacyLocations(db, loadData().locations);
    console.log(`v2 명소 연결: ${linked.length}곳 연결, ${unmatched.length}곳 못 찾음`);
    unmatched.forEach((u) => console.log(`  못 찾음: ${u.locationId} ${u.locationName}`));
  }
}

main()
  .catch((error) => {
    if (error instanceof TourApiQuotaError) {
      console.error(`${error.message}\n내일 같은 명령을 다시 실행하면 멈춘 페이지부터 이어서 받아요.`);
      process.exitCode = 2;
    } else if (error instanceof TourApiAuthError) {
      console.error(error.message);
      process.exitCode = 1;
    } else {
      console.error(`수집이 멈췄어요: ${error instanceof Error ? error.message : error}\n같은 명령을 다시 실행하면 이어서 받아요.`);
      process.exitCode = 1;
    }
  })
  .finally(() => db.$disconnect());
