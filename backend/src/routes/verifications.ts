import { Router, type NextFunction, type Request, type Response } from "express";

import type { Db } from "../db.js";
import type { VerifyStatus } from "../generated/prisma/client.js";
import { requireRole } from "../middleware/auth.js";

function wrap(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch(next);
  };
}

const STATUSES: VerifyStatus[] = ["verified", "pending", "rejected"];
export const VERIFY_REASONS = [
  "duplicate_exact",
  "duplicate_near",
  "low_similarity",
  "screen_suspect",
  "no_reference",
  "analysis_failed",
  "analysis_unavailable",
] as const;
const PAGE_DEFAULT = 30;
const PAGE_MAX = 100;

/**
 * 운영자 사진 인증 기록 (보기 전용, admin만). 판정은 자동이고 승인·거절 기능은 없음.
 * GET /admin/verifications?status=verified|pending|rejected&reason=<사유>|none&cursor=&limit=
 */
export function createVerificationRouter({ db }: { db: Db | null }) {
  const router = Router();

  router.get("/admin/verifications", requireRole("admin"), wrap(async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "DB가 연결되지 않았어요. 백엔드 .env에 DATABASE_URL을 넣고 다시 시작하세요." });
      return;
    }
    const { status, reason } = req.query;
    const cursor = req.query.cursor === undefined ? null : Number(req.query.cursor);
    const limit = req.query.limit === undefined ? PAGE_DEFAULT : Number(req.query.limit);
    if (
      (status !== undefined && !STATUSES.includes(status as VerifyStatus)) ||
      (reason !== undefined && reason !== "none" && !(VERIFY_REASONS as readonly unknown[]).includes(reason)) ||
      (cursor !== null && (!Number.isInteger(cursor) || cursor < 1)) ||
      !Number.isInteger(limit) || limit < 1 || limit > PAGE_MAX
    ) {
      res.status(400).json({ error: "status, reason, cursor, limit 값을 확인해 주세요." });
      return;
    }

    const rows = await db.stamp.findMany({
      where: {
        // 사진이 있는 체크인만
        imageHash: { not: null },
        ...(status ? { verifyStatus: status as VerifyStatus } : {}),
        ...(reason === "none" ? { verifyReason: null } : reason ? { verifyReason: reason as string } : {}),
        ...(cursor ? { id: { lt: cursor } } : {}),
      },
      orderBy: { id: "desc" },
      take: limit,
      select: {
        id: true,
        createdAt: true,
        photoCid: true,
        similarity: true,
        screenScore: true,
        verifyStatus: true,
        verifyReason: true,
        footprintStatus: true,
        footprintReason: true,
        recheckCount: true,
        verification: true,
        user: { select: { id: true, nickname: true } },
        place: { select: { id: true, name: true, regionCode: true, imageUrl: true } },
      },
    });
    res.json({
      items: rows.map((row) => ({
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        userId: row.user.id,
        nickname: row.user.nickname,
        placeId: row.place.id,
        placeName: row.place.name,
        regionCode: row.place.regionCode,
        referenceImageUrl: row.place.imageUrl,
        photoCid: row.photoCid,
        similarity: row.similarity,
        screenScore: row.screenScore,
        verifyStatus: row.verifyStatus,
        verifyReason: row.verifyReason,
        footprintStatus: row.footprintStatus,
        footprintReason: row.footprintReason,
        recheckCount: row.recheckCount,
        stampOnly: Boolean((row.verification as { stampOnly?: boolean } | null)?.stampOnly),
      })),
      nextCursor: rows.length === limit ? rows[rows.length - 1].id : null,
    });
  }));

  return router;
}
