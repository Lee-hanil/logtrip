// 대표 명소 기준(data/featured-categories.json, data/featured-places.json)을 저장된 분류로 다시 적용합니다. TourAPI 호출 없음.
// 기준 파일을 고친 뒤 실행: npm run places:featured
// 분류(lclsSystm3)가 아직 없는 장소는 판단하지 않습니다. npm run sync:tourapi -- --refresh 로 다시 받으면 채워집니다.
import { config } from "../src/config.js";
import { createDb } from "../src/db.js";
import { applyFeaturedRule, loadFeaturedRules } from "../src/services/featured.js";
import { readRegionSeeds } from "../src/services/regions.js";

if (!config.databaseUrl) {
  console.error("DATABASE_URL이 없어요. backend/.env에 넣으세요.");
  process.exit(1);
}

const db = createDb(config.databaseUrl);
try {
  const rules = loadFeaturedRules();
  const result = await applyFeaturedRule(db, rules);
  console.log(`분류 ${rules.categories.size}개, 필수 명소 ${rules.places.size}곳 기준으로 적용했어요.`);
  console.log(`숨김 ${result.hidden}, 다시 보임 ${result.shown}, 분류 모름 ${result.unknownCategory}`);
  if (result.unknownCategory > 0) {
    console.log("분류를 모르는 장소는 그대로 뒀어요. npm run sync:tourapi -- --refresh 로 분류를 받은 뒤 다시 실행하세요.");
  }

  const rows = await db.$queryRaw<{ region_code: string; att: bigint; cul: bigint; fest: bigint; not_featured: bigint; no_image: bigint }[]>`
    SELECT region_code,
      count(*) FILTER (WHERE NOT hidden AND content_type_id = 12) AS att,
      count(*) FILTER (WHERE NOT hidden AND content_type_id = 14) AS cul,
      count(*) FILTER (WHERE NOT hidden AND type = 'festival') AS fest,
      count(*) FILTER (WHERE hidden_reason = 'not_featured') AS not_featured,
      count(*) FILTER (WHERE hidden_reason = 'no_image') AS no_image
    FROM places GROUP BY region_code`;
  const missing = await db.place.count({ where: { tourapiId: { in: [...rules.places] } } });
  console.log(`필수 명소 중 DB에 있는 곳: ${missing}/${rules.places.size} (없는 곳은 다음 수집 때 들어와요)`);
  console.log(`\n${"시·도".padEnd(6)} ${"관광지".padStart(6)} ${"문화시설".padStart(6)} ${"축제".padStart(6)} ${"숨김(기준밖)".padStart(10)} ${"숨김(이미지)".padStart(10)}`);
  for (const seed of readRegionSeeds()) {
    const r = rows.find((row) => row.region_code === seed.code);
    const n = (v: bigint | undefined) => String(Number(v ?? 0n));
    console.log(
      `${seed.shortName.padEnd(6)} ${n(r?.att).padStart(6)} ${n(r?.cul).padStart(6)} ${n(r?.fest).padStart(6)} ${n(r?.not_featured).padStart(10)} ${n(r?.no_image).padStart(10)}`
    );
  }
} finally {
  await db.$disconnect();
}
