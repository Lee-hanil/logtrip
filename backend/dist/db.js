import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";
// 접속은 첫 쿼리 때 일어나므로, 만들기만 해서는 DB에 연결하지 않음
export function createDb(url) {
    return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}
