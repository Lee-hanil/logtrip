// 개발 전용: 한 사용자의 도장·사진·발자국 원장·배지·재촬영 기록을 지우고 사진을 Pinata에서 unpin합니다.
// 쿠폰·캠페인·가게·anchors는 그대로. production에서는 거부.
//   npm run dev:reset-stamps -- --user 12          (사용자 id 또는 구글 이메일)
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { parseArgs } from "node:util";

import { config } from "../src/config.js";
import { createDb } from "../src/db.js";
import { findUserByEmailOrId } from "../src/services/devGrant.js";
import { DevToolError, createPinataUnpinner, planStampReset, refuseProduction, resetUserStamps, unpinPhotos } from "../src/services/devReset.js";

const { values } = parseArgs({ options: { user: { type: "string" } } });

function fail(message: string): never {
  console.error(`[dev:reset-stamps] ${message}`);
  process.exit(1);
}

try {
  refuseProduction(process.env.NODE_ENV, "dev:reset-stamps");
} catch (err) {
  fail((err as Error).message);
}
if (!values.user) fail("--user <id 또는 이메일>을 넣어 주세요.");
if (!config.databaseUrl) fail("DATABASE_URL이 없어요. backend/.env에 넣으세요.");

const db = createDb(config.databaseUrl);
try {
  const user = await findUserByEmailOrId(db, values.user);
  if (!user) fail(`${values.user} 사용자를 찾지 못했어요.`);

  const plan = await planStampReset(db, user.id);
  console.log(`[dev:reset-stamps] ${user.nickname} (id ${user.id})`);
  console.log(`  도장 ${plan.stamps}개, 사진 ${plan.photoCids.length}장, 발자국 원장 ${plan.ledger}행, 배지 ${plan.badges}개, 재촬영 기록 ${plan.retakes}개`);
  for (const cid of plan.photoCids) console.log(`  사진 ${cid}`);
  for (const d of plan.anchoredDays) {
    console.warn(`  경고: ${d.date}은 블록체인 고정 기록이 있어요(${d.status}). 지우면 그날 증명은 더 이상 볼 수 없어요.`);
  }
  console.log("  쿠폰·캠페인·가게·고정 기록(anchors)은 그대로 둬요. 원장을 지우므로 잔액은 다시 0부터 시작해요.");
  if (plan.stamps + plan.ledger + plan.badges + plan.retakes === 0) {
    console.log("[dev:reset-stamps] 지울 것이 없어요.");
  } else {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = (await rl.question("지울까요? 진행하려면 y 입력: ")).trim().toLowerCase();
    rl.close();
    if (answer !== "y") fail("y를 입력하지 않아 아무것도 지우지 않았어요.");

    const deleted = await resetUserStamps(db, user.id, process.env.NODE_ENV);
    console.log(`[dev:reset-stamps] 지웠어요: 도장 ${deleted.stamps}, 원장 ${deleted.ledger}, 배지 ${deleted.badges}, 재촬영 ${deleted.retakes}`);

    const unpin = config.pinataJwt ? createPinataUnpinner({ pinataJwt: config.pinataJwt, pinataGateway: config.pinataGateway }) : null;
    if (!unpin && plan.photoCids.length > 0) console.warn("[dev:reset-stamps] PINATA_JWT가 없어 사진은 Pinata에서 지우지 못해요.");
    const report = await unpinPhotos(db, plan.photoCids, unpin);
    for (const cid of report.unpinned) console.log(`  unpin 성공 ${cid}`);
    for (const cid of report.kept) console.log(`  남김 ${cid} (다른 사용자 도장이 쓰는 사진)`);
    for (const f of report.failed) console.warn(`  unpin 실패 ${f.cid} (${f.error})`);
    if (report.failed.length > 0) {
      const file = path.resolve(`.dev-reset-failed-${new Date().toISOString().replace(/[:.]/g, "-")}.txt`);
      fs.writeFileSync(file, report.failed.map((f) => f.cid).join("\n") + "\n");
      console.warn(`[dev:reset-stamps] 실패한 CID ${report.failed.length}개를 ${file}에 남겼어요. Pinata 화면(Files)에서 직접 지워 주세요.`);
    }
  }
} catch (err) {
  if (err instanceof DevToolError) fail(err.message);
  throw err;
} finally {
  await db.$disconnect();
}
