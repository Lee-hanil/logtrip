import { Router, type NextFunction, type Request, type Response } from "express";

import type { Db } from "../db.js";
import type { MerchantStatus } from "../generated/prisma/client.js";
import { getUser, requireAuth, requireJson, requireRole } from "../middleware/auth.js";
import type { GeocodeFn } from "../services/geocode.js";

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
  regionCode: true,
  lat: true,
  lng: true,
  status: true,
  createdAt: true,
  reviewedAt: true,
  reviewNote: true,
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

export function createMerchantRouter({ db, geocode }: { db: Db | null; geocode: GeocodeFn | null }) {
  const router = Router();

  const requireDb = (_req: Request, res: Response, next: NextFunction) => {
    if (!db) {
      res.status(503).json({ error: "지금은 서비스를 쓸 수 없어요. 잠시 후 다시 시도해 주세요." });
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
      // 주소로 좌표·시·도를 찾아 둠 (못 찾으면 주소 텍스트만)
      const found = geocode ? await geocode(result.value.address) : null;
      const regionCode =
        found?.regionCode && (await db!.region.findUnique({ where: { code: found.regionCode }, select: { code: true } })) ? found.regionCode : null;
      const data = {
        ...result.value,
        lat: found?.lat ?? null,
        lng: found?.lng ?? null,
        regionCode,
        status: "pending" as const,
        reviewedAt: null,
        reviewedById: null,
        reviewNote: null,
      };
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

  // GET /admin/merchants?status=pending → 운영자 전용 신청 목록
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

  // POST /admin/merchants/:id/approve | /reject {note} → 대기 중인 신청만 (조건부 UPDATE, 이미 처리됐으면 409)
  // 승인하면 신청자에게 merchant 역할을 바로 줌 (운영자 계정이면 admin 유지). 다음 로그인 때도 decideRole이 같은 결과
  for (const decision of ["approve", "reject"] as const) {
    router.post(
      `/admin/merchants/:id/${decision}`,
      requireDb,
      requireRole("admin"),
      requireJson,
      wrap(async (req, res) => {
        const id = Number(req.params.id);
        const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 200) : "";
        if (!Number.isInteger(id) || id < 1) {
          res.status(400).json({ error: "가게 id가 올바르지 않아요." });
          return;
        }
        if (decision === "reject" && !note) {
          res.status(400).json({ error: "거절 사유를 적어 주세요." });
          return;
        }
        const admin = getUser(res)!;
        const merchant = await db!.$transaction(async (tx) => {
          const moved = await tx.merchant.updateMany({
            where: { id, status: "pending" },
            data: {
              status: decision === "approve" ? "approved" : "rejected",
              reviewedById: admin.id,
              reviewedAt: new Date(),
              reviewNote: decision === "reject" ? note : null,
            },
          });
          if (moved.count === 0) return null;
          const row = await tx.merchant.findUniqueOrThrow({ where: { id }, select: { ...MERCHANT_SELECT, ownerId: true } });
          if (decision === "approve") {
            await tx.user.updateMany({ where: { id: row.ownerId, role: "traveler" }, data: { role: "merchant" } });
          }
          return row;
        });
        if (!merchant) {
          const exists = await db!.merchant.findUnique({ where: { id }, select: { status: true } });
          res.status(exists ? 409 : 404).json({ error: exists ? "이미 처리한 신청이에요." : "없는 신청이에요." });
          return;
        }
        const { ownerId: _ownerId, ...view } = merchant;
        res.json({ merchant: view });
      })
    );
  }

  return router;
}
