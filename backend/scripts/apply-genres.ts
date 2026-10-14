// 지도 장르(data/genres.json)를 저장된 분류로 다시 계산합니다. TourAPI 호출 없음.
// 매핑 파일을 고친 뒤 실행: npm run places:genres
import { config } from "../src/config.js";
import { createDb } from "../src/db.js";
import { GENRES, applyGenreRule, loadGenreRules } from "../src/services/genres.js";

if (!config.databaseUrl) {
  console.error("DATABASE_URL이 없어요. backend/.env에 넣으세요.");
  process.exit(1);
}

const db = createDb(config.databaseUrl);
try {
  const rules = loadGenreRules();
  const result = await applyGenreRule(db, rules);
  console.log(`접두어 규칙 ${rules.rules.length}개, 예외 ${rules.places.size}곳 기준으로 적용했어요. 바뀐 곳 ${result.changed}`);
  console.log(`규칙에 안 맞아 기본값(${rules.fallback})이 된 관광지·문화시설: ${result.fallback} (숨긴 곳 포함)`);

  const rows = await db.$queryRaw<{ genre: string | null; visible: bigint; hidden: bigint }[]>`
    SELECT genre, count(*) FILTER (WHERE NOT hidden) AS visible, count(*) FILTER (WHERE hidden) AS hidden
    FROM places GROUP BY genre`;
  console.log(`\n${"장르".padEnd(12)} ${"보임".padStart(6)} ${"숨김".padStart(6)}`);
  for (const genre of [...GENRES, null]) {
    const row = rows.find((r) => r.genre === genre);
    if (!row && genre === null) continue;
    console.log(`${(genre ?? "(없음)").padEnd(12)} ${String(Number(row?.visible ?? 0n)).padStart(6)} ${String(Number(row?.hidden ?? 0n)).padStart(6)}`);
  }
} finally {
  await db.$disconnect();
}
