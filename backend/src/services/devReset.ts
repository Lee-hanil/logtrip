import { PinataSDK } from "pinata";

import type { Db } from "../db.js";
import { Prisma } from "../generated/prisma/client.js";

/**
 * 개발 전용 도장 정리 (npm run dev:reset-stamps). production에서는 거부.
 * 한 사용자의 도장(피드 공유·사진 인증 정보 포함), 재촬영 기록, 발자국 원장, 배지를 지움.
 * 쿠폰·coupon_ops·캠페인·가게·anchors는 건드리지 않음.
 * 원장 DELETE는 트리거가 막으므로 이 트랜잭션 안에서만 logtrip.allow_ledger_delete를 켬 (SET LOCAL, 끝나면 자동 해제).
 */

export class DevToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DevToolError";
  }
}

export function refuseProduction(nodeEnv: string | undefined, what: string) {
  if (nodeEnv === "production") throw new DevToolError(`NODE_ENV=production에서는 ${what}을(를) 실행할 수 없어요.`);
}

type Client = Db | Prisma.TransactionClient;

/** 도장이 있는 날 중 anchors에 행이 있는 날 (지우거나 바꾸면 그날 증명이 맞지 않게 됨) */
export async function anchoredDaysOf(db: Client, where: Prisma.StampWhereInput): Promise<{ date: string; status: string }[]> {
  const days = await db.stamp.findMany({ where, distinct: ["kstDate"], select: { kstDate: true } });
  if (days.length === 0) return [];
  const rows = await db.anchor.findMany({
    where: { date: { in: days.map((d) => d.kstDate) } },
    orderBy: { date: "asc" },
    select: { date: true, status: true },
  });
  return rows.map((r) => ({ date: r.date.toISOString().slice(0, 10), status: r.status }));
}

export interface ResetPlan {
  stamps: number;
  ledger: number;
  badges: number;
  retakes: number;
  // 지울 도장에 붙은 사진 CID (중복 없이)
  photoCids: string[];
  anchoredDays: { date: string; status: string }[];
}

export async function planStampReset(db: Db, userId: number): Promise<ResetPlan> {
  const [stamps, ledger, badges, retakes, photos, anchoredDays] = await Promise.all([
    db.stamp.count({ where: { userId } }),
    db.footprintLedger.count({ where: { userId } }),
    db.userBadge.count({ where: { userId } }),
    db.photoRetake.count({ where: { userId } }),
    db.stamp.findMany({ where: { userId, photoCid: { not: null } }, distinct: ["photoCid"], select: { photoCid: true }, orderBy: { photoCid: "asc" } }),
    anchoredDaysOf(db, { userId }),
  ]);
  return { stamps, ledger, badges, retakes, photoCids: photos.map((p) => p.photoCid!), anchoredDays };
}

export async function resetUserStamps(db: Db, userId: number, nodeEnv: string | undefined) {
  refuseProduction(nodeEnv, "dev:reset-stamps");
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    // 이 트랜잭션에서만 원장 DELETE 허용 (is_local = true)
    await tx.$queryRaw`SELECT set_config('logtrip.allow_ledger_delete', 'on', true)`;
    // 원장이 stamp_id로 도장을 참조하므로 원장부터
    const ledger = await tx.footprintLedger.deleteMany({ where: { userId } });
    const badges = await tx.userBadge.deleteMany({ where: { userId } });
    const retakes = await tx.photoRetake.deleteMany({ where: { userId } });
    const stamps = await tx.stamp.deleteMany({ where: { userId } });
    return { stamps: stamps.count, ledger: ledger.count, badges: badges.count, retakes: retakes.count };
  });
}

export type UnpinFn = (cid: string) => Promise<void>;

export interface UnpinReport {
  unpinned: string[];
  failed: { cid: string; error: string }[];
  // 다른 사용자의 도장이 아직 쓰는 사진이라 남겨 둔 것
  kept: string[];
}

/** DB 삭제 뒤에 사진을 Pinata에서 지움. 실패는 모아서 돌려줌 (Pinata 화면에서 직접 지우도록) */
export async function unpinPhotos(db: Db, cids: string[], unpin: UnpinFn | null): Promise<UnpinReport> {
  const report: UnpinReport = { unpinned: [], failed: [], kept: [] };
  for (const cid of cids) {
    if (await db.stamp.findFirst({ where: { photoCid: cid }, select: { id: true } })) {
      report.kept.push(cid);
      continue;
    }
    if (!unpin) {
      report.failed.push({ cid, error: "PINATA_JWT 없음" });
      continue;
    }
    try {
      await unpin(cid);
      report.unpinned.push(cid);
    } catch (err: any) {
      // 에러 객체에 요청 헤더(JWT)가 담길 수 있어 짧은 문구만 남김
      report.failed.push({ cid, error: err instanceof DevToolError ? err.message : `${err?.name ?? "Error"}${err?.statusCode ? ` ${err.statusCode}` : ""}` });
    }
  }
  return report;
}

/** Pinata Files API(업로드와 같은 public)에서 CID로 파일 id를 찾아 지움 */
export function createPinataUnpinner(options: { pinataJwt: string; pinataGateway: string }): UnpinFn {
  const pinata = new PinataSDK({ pinataJwt: options.pinataJwt, pinataGateway: options.pinataGateway });
  return async (cid) => {
    const { files } = await pinata.files.public.list().cid(cid);
    const ids = files.filter((f) => f.cid === cid).map((f) => f.id);
    if (ids.length === 0) throw new DevToolError("Pinata에 없는 CID");
    await pinata.files.public.delete(ids);
  };
}
