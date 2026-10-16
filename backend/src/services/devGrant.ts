import type { Db } from "../db.js";

export const DEV_GRANT_MAX = 1000;

export class DevGrantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DevGrantError";
  }
}

/** "12"는 사용자 id, 그 밖에는 이메일(구글)로 찾음 */
export async function findUserByEmailOrId(db: Db, target: string) {
  const trimmed = target.trim();
  if (/^\d+$/.test(trimmed)) return db.user.findUnique({ where: { id: Number(trimmed) }, select: { id: true, nickname: true, email: true } });
  return db.user.findFirst({ where: { email: { equals: trimmed, mode: "insensitive" } }, select: { id: true, nickname: true, email: true } });
}

/**
 * 개발 전용 발자국 지급 (집에서 GPS 체크인 없이 쿠폰 흐름을 시험하기 위함).
 * 원장에 dev_grant 행을 하나 추가만 함 (append-only). production에서는 거부.
 */
export async function grantDevFootprints(db: Db, input: { userId: number; amount: number; nodeEnv: string | undefined }) {
  if (input.nodeEnv === "production") throw new DevGrantError("NODE_ENV=production에서는 테스트 발자국을 지급할 수 없어요.");
  if (!Number.isInteger(input.amount) || input.amount < 1 || input.amount > DEV_GRANT_MAX) {
    throw new DevGrantError(`--amount는 1~${DEV_GRANT_MAX} 사이 정수여야 해요.`);
  }
  return db.footprintLedger.create({ data: { userId: input.userId, kind: "dev_grant", amount: input.amount } });
}
