import { Router, type NextFunction, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import type { Hex } from "viem";

import type { Db } from "../db.js";
import { getUser, requireAuth, requireJson, requireRole } from "../middleware/auth.js";
import { getStampProof, listAnchors } from "../services/anchor.js";
import type { AnchorChain } from "../services/anchorChain.js";

function wrap(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch(next);
  };
}

const PAGE_DEFAULT = 30;
const PAGE_MAX = 100;

/**
 * 도장 블록체인 증명 (설계 8장, StampAnchor).
 * - GET  /me/stamps/:id/proof   내 도장의 고정 상태와 잎·증명 (남의 도장은 404)
 * - POST /me/stamps/:id/verify  서버가 증명을 만들어 컨트랙트 verify(view)를 부름
 * - GET  /admin/anchors         날짜별 고정 기록 (admin)
 */
export function createAnchorRouter({
  db,
  chain,
  verifyRateLimit,
}: {
  db: Db | null;
  // 읽기 전용이어도 됨 (verify·roots만 씀). 없으면 검증하기는 503
  chain: AnchorChain | null;
  verifyRateLimit: { windowMs: number; limit: number };
}) {
  const router = Router();

  const requireDb = (_req: Request, res: Response, next: NextFunction) => {
    if (!db) {
      res.status(503).json({ error: "DB가 연결되지 않았어요. 백엔드 .env에 DATABASE_URL을 넣고 다시 시작하세요." });
      return;
    }
    next();
  };

  const stampIdOf = (req: Request, res: Response): number | null => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      res.status(400).json({ code: "INVALID_STAMP", error: "도장 id가 올바르지 않아요." });
      return null;
    }
    return id;
  };

  const verifyLimiter = rateLimit({
    windowMs: verifyRateLimit.windowMs,
    limit: verifyRateLimit.limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (_req, res) => `user:${getUser(res)!.id}`,
    message: { code: "RATE_LIMITED", error: "검증하기를 너무 자주 눌렀어요. 잠시 뒤 다시 눌러 주세요." },
  });

  router.get("/me/stamps/:id/proof", requireDb, requireAuth, wrap(async (req, res) => {
    const id = stampIdOf(req, res);
    if (id === null) return;
    const proof = await getStampProof(db!, getUser(res)!.id, id);
    if (!proof) {
      res.status(404).json({ code: "STAMP_NOT_FOUND", error: "내 도장에서 찾지 못했어요." });
      return;
    }
    res.json(proof);
  }));

  router.post("/me/stamps/:id/verify", requireDb, requireAuth, requireJson, verifyLimiter, wrap(async (req, res) => {
    const id = stampIdOf(req, res);
    if (id === null) return;
    const proof = await getStampProof(db!, getUser(res)!.id, id);
    if (!proof) {
      res.status(404).json({ code: "STAMP_NOT_FOUND", error: "내 도장에서 찾지 못했어요." });
      return;
    }
    if (proof.status !== "confirmed" || !proof.leaf || !proof.proof) {
      res.status(409).json({ code: "NOT_ANCHORED", error: "아직 블록체인에 고정되지 않은 도장이에요. 고정된 뒤 다시 검증해 주세요.", status: proof.status });
      return;
    }
    if (!chain) {
      res.status(503).json({ code: "ANCHOR_UNAVAILABLE", error: "지금은 블록체인 검증을 할 수 없어요. 잠시 뒤 다시 시도해 주세요." });
      return;
    }
    try {
      const verified = await chain.verify(proof.dayId, proof.leaf.hash as Hex, proof.proof as Hex[]);
      const onchain = await chain.anchoredRoot(proof.dayId);
      res.json({ verified, dayId: proof.dayId, onchainRoot: onchain?.root ?? null, root: proof.root });
    } catch {
      res.status(502).json({ code: "CHAIN_UNAVAILABLE", error: "블록체인에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요." });
    }
  }));

  router.get("/admin/anchors", requireDb, requireRole("admin"), wrap(async (req, res) => {
    const cursor = req.query.cursor === undefined ? undefined : Number(req.query.cursor);
    const limit = req.query.limit === undefined ? PAGE_DEFAULT : Number(req.query.limit);
    if ((cursor !== undefined && (!Number.isInteger(cursor) || cursor < 1)) || !Number.isInteger(limit) || limit < 1 || limit > PAGE_MAX) {
      res.status(400).json({ error: `cursor는 dayId, limit은 1~${PAGE_MAX} 정수여야 해요.` });
      return;
    }
    res.json(await listAnchors(db!, { cursor, limit }));
  }));

  return router;
}
