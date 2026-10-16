import "dotenv/config";
import { defineConfig } from "prisma/config";

// 접속 주소는 backend/.env에서만 읽습니다.
// PRISMA_TARGET=test이면 테스트 DB(logtrip_test)에 마이그레이션합니다.
// 테스트 DB는 비밀번호 없는 로컬 기본값이 있어 .env 없이도 npm test가 돌아감 (test/helpers/testDb.ts와 같은 값)
const url =
  process.env.PRISMA_TARGET === "test"
    ? process.env.DATABASE_URL_TEST || `postgresql://${process.env.USER}@localhost:5432/logtrip_test`
    : process.env.DATABASE_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: url ?? "" },
});
