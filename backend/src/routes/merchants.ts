import { Router, type NextFunction, type Request, type Response } from "express";

import type { Db } from "../db.js";
import type { MerchantStatus } from "../generated/prisma/client.js";
import { getUser, requireAuth, requireJson, requireRole } from "../middleware/auth.js";

export const MERCHANT_CATEGORIES = ["cafe", "restaurant", "stay", "activity", "etc"] as const;
const STATUSES: MerchantStatus[] = ["pending", "approved", "rejected"];

function wrap(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch(next);
  };
}

const MERCHANT_SELECT = {
  id: true,
  name: true,
  category: true,
  address: true,
  phone: true,
  status: true,
  createdAt: true,
  reviewedAt: true,
} as const;

export interface MerchantApplication {
  name: string;
  address: string;
  category: (typeof MERCHANT_CATEGORIES)[number];
  phone: string;
}

/** 신청 내용 검사. 틀리면 사용자에게 보여줄 문장 */
export function validateApplication(body: unknown): { value: MerchantApplication } | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const name = text(b.name);
  const address = text(b.address);
  const category = text(b.category);
  const phone = text(b.phone);
  if (name.length < 1 || name.length > 60) return { error: "가게 이름을 1~60자로 적어 주세요." };
  if (address.length < 5 || address.length > 200) return { error: "가게 주소를 5~200자로 적어 주세요." };
  if (!(MERCHANT_CATEGORIES as readonly string[]).includes(category)) return { error: "업종을 골라 주세요." };
  const digits = phone.replace(/\D/g, "");
  if (!/^[0-9+\-\s()]+$/.test(phone) || digits.length < 8 || digits.length > 13) {
    return { error: "연락처를 숫자로 적어 주세요. 예: 02-123-4567" };
  }
  return { value: { name, address, category: category as MerchantApplication["category"], phone } };
}

export function createMerchantRouter({ db }: { db: Db | null }) {
  const router = Router();

  const requireDb = (_req: Request, res: Response, next: NextFunction) => {
    if (!db) {
      res.status(503).json({ error: "DB가 연결되지 않았어요. 백엔드 .env에 DATABASE_URL을 넣고 다시 시작하세요." });
      return;
    }
    next();
  };

  // POST /merchants/apply → 승인 대기로 저장. 대기·승인 중이면 409, 거절됐으면 다시 신청
  router.post(
    "/merchants/apply",
    requireDb,
    requireAuth,
    requireJson,
    wrap(async (req, res) => {
      const user = getUser(res)!;
      const result = validateApplication(req.body);
      if ("error" in result) {
        res.status(400).json({ error: result.error });
        return;
      }
      const existing = await db!.merchant.findUnique({ where: { ownerId: user.id }, select: { status: true } });
      if (existing && existing.status !== "rejected") {
        res.status(409).json({
          error: existing.status === "pending" ? "이미 신청했어요. 승인을 기다려 주세요." : "이미 승인된 가게가 있어요.",
        });
        return;
      }
      const data = { ...result.value, status: "pending" as const, reviewedAt: null, reviewedById: null };
      const merchant = await db!.merchant.upsert({
        where: { ownerId: user.id },
        create: { ownerId: user.id, ...data },
        update: data,
        select: MERCHANT_SELECT,
      });
      res.status(existing ? 200 : 201).json({ merchant });
    })
  );

  // GET /merchants/me → 내 신청 (없으면 null)
  router.get(
    "/merchants/me",
    requireDb,
    requireAuth,
    wrap(async (_req, res) => {
      const merchant = await db!.merchant.findUnique({ where: { ownerId: getUser(res)!.id }, select: MERCHANT_SELECT });
      res.json({ merchant });
    })
  );

  // GET /admin/merchants?status=pending → 운영자 전용 신청 목록 (승인 화면은 5단계)
  router.get(
    "/admin/merchants",
    requireDb,
    requireRole("admin"),
    wrap(async (req, res) => {
      const status = req.query.status;
      if (status !== undefined && !STATUSES.includes(status as MerchantStatus)) {
        res.status(400).json({ error: "status는 pending, approved, rejected 중 하나예요." });
        return;
      }
      const merchants = await db!.merchant.findMany({
        where: status ? { status: status as MerchantStatus } : {},
        orderBy: { createdAt: "asc" },
        select: { ...MERCHANT_SELECT, owner: { select: { id: true, nickname: true } } },
      });
      res.json({ merchants });
    })
  );

  return router;
}
