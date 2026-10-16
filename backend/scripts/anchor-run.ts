// 그날(KST) 도장 머클 루트 고정을 수동으로 시작합니다 (개발·데모용).
//   npm run anchor:run -- --day 2026-10-14              anchors에 pending 행만 만듦. 전송은 실행 중인 서버의 MINTER 큐가 함 (nonce 충돌 없음)
//   npm run anchor:run -- --day 2026-10-14 --send-now   서버가 꺼져 있을 때만: 이 스크립트가 MINTER 키로 바로 보냄 (y 확인)
// production에서는 오늘·미래 날짜를 거부합니다. 개발에서는 오늘도 되지만, 그 뒤에 찍는 오늘 도장은 이 루트에 들어가지 않아요.
import readline from "node:readline/promises";
import { parseArgs } from "node:util";

import { config } from "../src/config.js";
import { createDb } from "../src/db.js";
import { createAnchorForDay, processAnchorQueue } from "../src/services/anchor.js";
import { createViemAnchorChain } from "../src/services/anchorChain.js";
import { kstDate } from "../src/services/places.js";

const { values } = parseArgs({ options: { day: { type: "string" }, "send-now": { type: "boolean", default: false } } });

function fail(message: string): never {
  console.error(`[anchor:run] ${message}`);
  process.exit(1);
}

const day = values.day ?? "";
if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) fail("--day 2026-10-14 처럼 날짜를 넣어 주세요.");
if (!config.databaseUrl) fail("DATABASE_URL이 없어요. backend/.env에 넣으세요.");

const today = kstDate(Date.now());
const production = process.env.NODE_ENV === "production";
if (day > today) fail(`${day}는 아직 오지 않은 날이에요 (오늘 ${today}).`);
if (day === today) {
  if (production) fail("production에서는 오늘 날짜를 고정할 수 없어요. 내일 0시 10분에 서버가 자동으로 고정해요.");
  console.warn(`[anchor:run] 경고: 오늘(${today})을 미리 고정해요 (개발용 데모). 지금 뒤에 찍는 오늘 도장은 이 루트에 들어가지 않아 증명이 "not_included"로 나와요.`);
}

const db = createDb(config.databaseUrl);
try {
  const made = await createAnchorForDay(db, day);
  if (!made) {
    console.log(`[anchor:run] ${day}에는 도장이 없어 고정할 것이 없어요.`);
  } else if (!made.created) {
    const row = await db.anchor.findUnique({ where: { date: new Date(`${day}T00:00:00Z`) } });
    console.log(`[anchor:run] ${day}은 이미 고정 기록이 있어요: ${row?.status}, 도장 ${row?.leafCount}개, 루트 ${row?.merkleRoot}`);
  } else {
    console.log(`[anchor:run] ${day} 고정 대기(pending) 행을 만들었어요: 도장 ${made.leafCount}개`);
  }

  if (!values["send-now"]) {
    if (made?.created) console.log("[anchor:run] 실행 중인 서버의 MINTER 큐가 다음 바퀴(15초 안)에 보내요. /admin/anchors에서 확인하세요.");
  } else {
    if (!config.baseSepoliaRpcUrl || !config.minterPrivateKey || !config.anchorDeployment) {
      fail("--send-now에는 BASE_SEPOLIA_RPC_URL, MINTER_PRIVATE_KEY, shared/StampAnchor.json이 필요해요.");
    }
    console.warn("\n[anchor:run] !!! 서버가 꺼져 있는지 확인하세요 !!!");
    console.warn("[anchor:run] 서버의 MINTER 큐와 동시에 보내면 쿠폰 트랜잭션과 nonce가 겹칠 수 있어요.");
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = (await rl.question("서버가 꺼져 있고 지금 바로 보낼까요? 진행하려면 y 입력: ")).trim().toLowerCase();
    rl.close();
    if (answer !== "y") fail("y를 입력하지 않아 보내지 않았어요. 행은 남아 있어 서버를 켜면 큐가 보내요.");

    const chain = createViemAnchorChain({ rpcUrl: config.baseSepoliaRpcUrl, privateKey: config.minterPrivateKey, deployment: config.anchorDeployment! });
    console.log(`[anchor:run] MINTER ${chain.anchorerAddress}로 보내는 중…`);
    const s = await processAnchorQueue(db, chain, { nowMs: Date.now(), delayMs: config.anchor.delayMs, maxAttempts: config.anchor.maxAttempts });
    console.log(`[anchor:run] 새 날 ${s.created}, 고정 ${s.confirmed}, 실패 ${s.failed}, 다시 시도 ${s.retried}`);
    const row = await db.anchor.findUnique({ where: { date: new Date(`${day}T00:00:00Z`) } });
    if (row) {
      console.log(`[anchor:run] ${day}: ${row.status}${row.txHash ? `  https://sepolia.basescan.org/tx/${row.txHash}` : ""}${row.lastError ? `  (${row.lastError})` : ""}`);
    }
  }
} finally {
  await db.$disconnect();
}
