// 개발 전용: 사용자에게 테스트 발자국을 지급합니다 (원장에 dev_grant 행 추가, 여권 내역에 "테스트 지급").
//   npm run dev:grant-footprints -- --list
//   npm run dev:grant-footprints -- --email you@gmail.com --amount 10
//   npm run dev:grant-footprints -- --email 12 --amount 10     (카카오 사용자는 이메일이 없으니 사용자 id)
// NODE_ENV=production이면 실행하지 않습니다.
import { parseArgs } from "node:util";

import { config } from "../src/config.js";
import { createDb } from "../src/db.js";
import { footprintBalance } from "../src/services/checkin.js";
import { DevGrantError, findUserByEmailOrId, grantDevFootprints } from "../src/services/devGrant.js";

if (process.env.NODE_ENV === "production") {
  console.error("NODE_ENV=production에서는 실행할 수 없어요.");
  process.exit(1);
}

const { values } = parseArgs({
  options: { email: { type: "string" }, amount: { type: "string" }, list: { type: "boolean", default: false } },
});
if (!config.databaseUrl) {
  console.error("DATABASE_URL이 없어요. backend/.env에 넣으세요.");
  process.exit(1);
}

const db = createDb(config.databaseUrl);
try {
  if (values.list) {
    const users = await db.user.findMany({ orderBy: { id: "asc" }, select: { id: true, nickname: true, provider: true, role: true } });
    console.log("id  닉네임  로그인  역할");
    for (const u of users) console.log(`${u.id}  ${u.nickname}  ${u.provider}  ${u.role}`);
  } else {
    if (!values.email || !values.amount) {
      throw new DevGrantError("사용법: npm run dev:grant-footprints -- --email <이메일 또는 사용자 id> --amount 10  (목록은 --list)");
    }
    const user = await findUserByEmailOrId(db, values.email);
    if (!user) throw new DevGrantError(`사용자를 찾지 못했어요: ${values.email}. --list로 id를 확인하세요.`);
    await grantDevFootprints(db, { userId: user.id, amount: Number(values.amount), nodeEnv: process.env.NODE_ENV });
    console.log(`${user.nickname}(id ${user.id})에게 테스트 발자국 ${values.amount}개를 지급했어요. 사용 가능 잔액 ${await footprintBalance(db, user.id)}개`);
  }
} catch (error) {
  console.error(error instanceof DevGrantError ? error.message : error);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
