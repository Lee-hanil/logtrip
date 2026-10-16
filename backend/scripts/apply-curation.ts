// 대표 명소 선별(data/curation.json, data/place-grades.json)을 적용합니다. TourAPI 호출 없음.
//   npm run places:curate -- --dry-run            DB에 쓰지 않고 시·도별 결과만
//   npm run places:curate -- --dry-run --fill S,A,B,C   채우는 등급을 바꿔 미리 보기
//   npm run places:curate                         적용 (빠진 곳은 숨김 not_curated, 지우지 않음)
import { parseArgs } from "node:util";

import { config } from "../src/config.js";
import { createDb } from "../src/db.js";
import { GRADES, applyCuration, loadCurationConfig, type Grade } from "../src/services/curation.js";
import { loadFeaturedRules } from "../src/services/featured.js";
import { readRegionSeeds } from "../src/services/regions.js";

const { values } = parseArgs({ options: { "dry-run": { type: "boolean", default: false }, fill: { type: "string" } } });

if (!config.databaseUrl) {
  console.error("DATABASE_URL이 없어요. backend/.env에 넣으세요.");
  process.exit(1);
}

const curation = loadCurationConfig();
if (values.fill) {
  const fill = values.fill.split(",");
  if (!fill.every((g) => (GRADES as readonly string[]).includes(g))) {
    console.error("--fill은 S,A,B,C 중에서 쉼표로 이어 주세요.");
    process.exit(1);
  }
  curation.fillGrades = fill as Grade[];
}

const db = createDb(config.databaseUrl);
try {
  const before = new Map(
    (await db.$queryRaw<{ region_code: string; n: bigint }[]>`
      SELECT region_code, count(*) AS n FROM places WHERE type = 'attraction' AND NOT hidden GROUP BY 1`).map((r) => [r.region_code, Number(r.n)])
  );
  const result = await applyCuration(db, curation, loadFeaturedRules(), { dryRun: values["dry-run"] });
  const pad = (v: string | number, w: number) => String(v).padStart(w);
  console.log(`목표 ${curation.target}, 시·도 최소 ${curation.minPerRegion}, 시·군·구 상한 ${curation.maxSigunguShare * 100}%, 채우는 등급 ${curation.fillGrades.join("→")}${values["dry-run"] ? " (dry-run)" : ""}`);
  console.log(`\n${"시·도".padEnd(6)} ${pad("지금", 5)} ${pad("몫", 5)} ${pad("선별", 5)}  ${pad("필수", 4)} ${pad("S", 4)} ${pad("A", 4)} ${pad("B", 4)} ${pad("C", 4)}  후보 S/A/B/C        구상한 상한해제`);
  let total = 0;
  for (const seed of readRegionSeeds()) {
    const r = result.plan.regions.find((x) => x.regionCode === seed.code);
    if (!r) continue;
    total += r.selected;
    const cg = r.candidatesByGrade;
    console.log(
      `${seed.shortName.padEnd(6)} ${pad(before.get(seed.code) ?? 0, 5)} ${pad(r.quota, 5)} ${pad(r.selected, 5)}  ${pad(r.must, 4)} ${pad(r.byGrade.S, 4)} ${pad(r.byGrade.A, 4)} ${pad(r.byGrade.B, 4)} ${pad(r.byGrade.C, 4)}  ${`${cg.S}/${cg.A}/${cg.B}/${cg.C}`.padEnd(18)} ${pad(r.sigunguCap, 5)} ${pad(r.capRelaxed, 6)}`
    );
  }
  console.log(`\n합계 ${total}곳 (축제는 별도, 개수 제한 없음)`);
  if (!values["dry-run"]) console.log(`숨김 ${result.hidden}, 다시 보임 ${result.shown}`);
} finally {
  await db.$disconnect();
}
