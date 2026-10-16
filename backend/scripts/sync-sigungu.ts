// 시·군·구 이름(TourAPI ldongCode2)을 sigungus에 넣습니다. 장소는 건드리지 않습니다.
// 호출: 전체 목록(lDongListYn=Y) 1번. 그걸로 못 얻으면 시·도마다 1번씩(16번).
//   npm run sync:sigungu
//   npm run sync:sigungu -- --no-fetch   호출 없이 저장된 이름으로 시 단위 묶음(parent_code)만 다시 계산
// npm run sync:tourapi 도 시작할 때 같은 일을 합니다.
import { parseArgs } from "node:util";

import { config } from "../src/config.js";
import { createDb } from "../src/db.js";
import { readRegionSeeds } from "../src/services/regions.js";
import { applySigunguParents, fetchSigungus, findSigunguCodesWithoutName, upsertSigungus } from "../src/services/sigungu.js";
import { TourApiAuthError, TourApiQuotaError, createTourApiClient, type FetchPageFn } from "../src/services/tourapi.js";

if (!config.databaseUrl) {
  console.error("DATABASE_URL이 없어요. backend/.env에 넣으세요.");
  process.exit(1);
}

const { values } = parseArgs({ options: { "no-fetch": { type: "boolean", default: false } } });

let calls = 0;
const fetchPage = (async (operation, params) => {
  calls += 1;
  return createTourApiClient({ serviceKey: config.tourapiKey })(operation, params);
}) as FetchPageFn;

const seeds = readRegionSeeds();
const db = createDb(config.databaseUrl);
try {
  if (values["no-fetch"]) {
    console.log(`시 단위 묶음 다시 계산: ${await applySigunguParents(db)}곳 바뀜 (TourAPI 호출 없음)`);
  } else {
    const saved = await upsertSigungus(db, await fetchSigungus(fetchPage, seeds.map((s) => s.code)));
    console.log(`시·군·구 ${saved}곳 이름 갱신 (TourAPI 호출 ${calls}번)`);
  }
  const rows = await db.sigungu.findMany({ orderBy: [{ regionCode: "asc" }, { code: "asc" }] });
  for (const seed of seeds) {
    const mine = rows.filter((r) => r.regionCode === seed.code);
    const top = mine.filter((r) => r.parentCode === null);
    console.log(`${seed.shortName.padEnd(6)} ${String(mine.length).padStart(3)} (칩 ${String(top.length).padStart(2)})  ${top.slice(0, 4).map((r) => `${r.code} ${r.name}`).join(", ")}${top.length > 4 ? " …" : ""}`);
  }
  const missing = await findSigunguCodesWithoutName(db);
  if (missing.length > 0) {
    console.warn(`[경고] 보이는 장소가 쓰는데 이름이 없는 시·군·구 ${missing.length}곳: ${missing.map((m) => `${m.regionCode}/${m.code}(${m.places}곳)`).join(", ")}`);
  } else {
    console.log("보이는 장소의 시·군·구는 모두 이름이 있어요.");
  }
} catch (error) {
  if (error instanceof TourApiQuotaError || error instanceof TourApiAuthError) console.error(error.message);
  else console.error(`시·군·구 이름을 받지 못했어요: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
