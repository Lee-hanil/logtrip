// 개발 전용: 발표 시연용 도장을 넣습니다. production에서는 거부.
//   npm run dev:seed-demo -- --user 12            강원 S·A 5곳(강원 첫발) + 서울 S·A 4곳(첫발 직전), 지난 날짜에 하루 2~3곳
//   npm run dev:seed-demo -- --user 12 --reset    dev_seed 도장만 지우고 배지는 남은 도장으로 다시 판정 (원장은 그대로)
// 사진 없음, 발자국 없음. 넣은 날은 anchors pending 행을 만들어 실행 중인 서버 큐가 고정해요. 두 번 돌려도 같은 도장이 또 생기지 않아요.
import { parseArgs } from "node:util";

import { config } from "../src/config.js";
import { createDb } from "../src/db.js";
import { loadBadgeRules, regionNeeds, regionStats } from "../src/services/badges.js";
import { loadCurationConfig } from "../src/services/curation.js";
import { findUserByEmailOrId } from "../src/services/devGrant.js";
import { DevToolError, refuseProduction } from "../src/services/devReset.js";
import { resetDemoSeed, seedDemo } from "../src/services/devSeed.js";

const { values } = parseArgs({ options: { user: { type: "string" }, reset: { type: "boolean", default: false } } });

function fail(message: string): never {
  console.error(`[dev:seed-demo] ${message}`);
  process.exit(1);
}

try {
  refuseProduction(process.env.NODE_ENV, "dev:seed-demo");
} catch (err) {
  fail((err as Error).message);
}
if (!values.user) fail("--user <id 또는 이메일>을 넣어 주세요.");
if (!config.databaseUrl) fail("DATABASE_URL이 없어요. backend/.env에 넣으세요.");

const db = createDb(config.databaseUrl);
try {
  const user = await findUserByEmailOrId(db, values.user);
  if (!user) fail(`${values.user} 사용자를 찾지 못했어요.`);
  const rules = loadBadgeRules();

  if (values.reset) {
    const r = await resetDemoSeed(db, { userId: user.id, nowMs: Date.now(), nodeEnv: process.env.NODE_ENV, rules });
    for (const d of r.anchoredDays) console.warn(`  경고: ${d.date}은 고정 기록이 있어요(${d.status}). 그날 증명은 더 이상 볼 수 없어요.`);
    console.log(`[dev:seed-demo] dev_seed 도장 ${r.stamps}개를 지웠어요. 배지 ${r.badgesRemoved}개를 지우고 남은 도장으로 ${r.badgesRebuilt.length}개를 다시 저장했어요.`);
  } else {
    const result = await seedDemo(db, {
      userId: user.id,
      nowMs: Date.now(),
      nodeEnv: process.env.NODE_ENV,
      rules,
      grades: loadCurationConfig().grades,
    });
    const stats = await regionStats(db, user.id, rules.topIds);
    console.log(`[dev:seed-demo] ${user.nickname} (id ${user.id})`);
    for (const r of result.regions) {
      const s = stats.find((x) => x.code === r.regionCode)!;
      const starter = regionNeeds(rules, s.places, s.topPlaces)[0];
      console.log(`\n${s.shortName}: 시드 ${r.places.length}곳 (이번에 ${r.created}곳 추가), 진행 ${s.stamped}/${starter?.need ?? 0} (${starter?.label ?? ""})`);
      for (const p of r.places) {
        const stamp = result.stamps.find((x) => x.placeId === p.id);
        console.log(`  ${p.grade} ${p.name}${stamp ? `  ${stamp.date}` : "  (이미 있음)"}`);
      }
    }
    console.log("\n발표 때 5번째로 찍을 서울 후보:");
    for (const p of result.nextCandidates) console.log(`  ${p.grade} ${p.name}  ${p.address ?? ""}  (${p.lat}, ${p.lng})  장소 id ${p.id}`);
    console.log(`\n새로 저장한 배지: ${result.newBadges.map((b) => b.title).join(", ") || "없음"}`);
    console.log(`고정 대기(pending) 행을 만든 날: ${result.anchorsCreated.join(", ") || "없음"}. 실행 중인 서버의 MINTER 큐가 보내요.`);
  }
} catch (err) {
  if (err instanceof DevToolError) fail(err.message);
  throw err;
} finally {
  await db.$disconnect();
}
