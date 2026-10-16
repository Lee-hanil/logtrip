// 기존 도장으로 배지(data/badges.json)를 다시 판정해 user_badges에 저장합니다. 이미 받은 배지는 유지하고 빠진 것만 추가해요.
// 몇 번 돌려도 같은 결과(멱등). 배지 규칙이나 큐레이션을 바꾼 뒤 한 번 실행: npm run badges:backfill
import { config } from "../src/config.js";
import { createDb } from "../src/db.js";
import { backfillBadges, loadBadgeRules } from "../src/services/badges.js";

if (!config.databaseUrl) {
  console.error("DATABASE_URL이 없어요. backend/.env에 넣으세요.");
  process.exit(1);
}

const db = createDb(config.databaseUrl);
try {
  const rules = loadBadgeRules();
  const { users, awarded } = await backfillBadges(db, Date.now(), rules);
  console.log(`규칙 v${rules.ruleVersion}로 도장이 있는 사용자 ${users}명을 판정했어요. 새로 저장한 배지 ${awarded.length}개`);
  const byKind = new Map<string, number>();
  for (const b of awarded) byKind.set(`${b.kind}:${b.tier}`, (byKind.get(`${b.kind}:${b.tier}`) ?? 0) + 1);
  for (const [key, count] of [...byKind].sort()) console.log(`  ${key.padEnd(20)} ${count}`);
} finally {
  await db.$disconnect();
}
