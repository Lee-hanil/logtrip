import { Router, type NextFunction, type Request, type Response } from "express";

import type { Db } from "../db.js";
import type { CampaignStatus, CouponTier } from "../generated/prisma/client.js";
import { getUser, requireJson, requireRole } from "../middleware/auth.js";
import { costFor, type TierCosts } from "../services/coupons.js";

function wrap(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch(next);
  };
}

const TIERS: CouponTier[] = ["LIGHT", "MEAL", "STAY", "SPECIAL"];
const STATUSES: CampaignStatus[] = ["pending", "approved", "rejected"];
// 컨트랙트 maxSupply는 uint32
const MAX_SUPPLY = 100_000;
const SPECIAL_COST_MAX = 100;

export const CAMPAIGN_SELECT = {
  id: true,
  title: true,
  benefit: true,
  tier: true,
  footprintCost: true,
  condition: true,
  totalSupply: true,
  remaining: true,
  startsAt: true,
  endsAt: true,
  redeemEndsAt: true,
  status: true,
  reviewNote: true,
  reviewedAt: true,
  tokenId: true,
  chainStatus: true,
  createTxHash: true,
  chainError: true,
  createdAt: true,
  merchant: { select: { id: true, name: true, category: true } },
} as const;

type CampaignRow = {
  tokenId: { toString(): string } | null;
  startsAt: Date;
  endsAt: Date;
  redeemEndsAt: Date;
  createdAt: Date;
  reviewedAt: Date | null;
  totalSupply: number;
  remaining: number;
};

export function campaignView<T extends CampaignRow>(row: T) {
  return {
    ...row,
    tokenId: row.tokenId ? row.tokenId.toString() : null,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    redeemEndsAt: row.redeemEndsAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    // 발급(예약 포함) 수
    claimed: row.totalSupply - row.remaining,
  };
}

interface CampaignInput {
  title: string;
  benefit: string;
  tier: CouponTier;
  totalSupply: number;
  startsAt: Date;
  endsAt: Date;
  redeemEndsAt: Date;
  footprintCost: number | null;
  condition: { type: "region_master"; regionCode: string } | null;
}

/** 캠페인 신청 검사. 틀리면 사용자에게 보여줄 문장 */
export function validateCampaign(body: unknown, nowMs: number, regionCodes: Set<string>): { value: CampaignInput } | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const date = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v) : null);
  const title = text(b.title);
  const benefit = text(b.benefit);
  const tier = text(b.tier) as CouponTier;
  const totalSupply = Number(b.totalSupply);
  const startsAt = date(b.startsAt);
  const endsAt = date(b.endsAt);
  const redeemEndsAt = date(b.redeemEndsAt);
  if (title.length < 1 || title.length > 40) return { error: "쿠폰 이름을 1~40자로 적어 주세요." };
  if (benefit.length < 1 || benefit.length > 200) return { error: "혜택 설명을 1~200자로 적어 주세요." };
  if (!TIERS.includes(tier)) return { error: "등급을 골라 주세요." };
  if (!Number.isInteger(totalSupply) || totalSupply < 1 || totalSupply > MAX_SUPPLY) {
    return { error: `수량은 1~${MAX_SUPPLY.toLocaleString()} 사이로 적어 주세요.` };
  }
  if (!startsAt || !endsAt || !redeemEndsAt) return { error: "발급 시작, 발급 마감, 사용 마감 날짜를 모두 골라 주세요." };
  if (!(startsAt < endsAt)) return { error: "발급 마감은 시작보다 뒤여야 해요." };
  if (endsAt > redeemEndsAt) return { error: "사용 마감은 발급 마감과 같거나 뒤여야 해요." };
  if (endsAt.getTime() <= nowMs) return { error: "발급 마감이 이미 지났어요." };

  let footprintCost: number | null = null;
  let condition: CampaignInput["condition"] = null;
  if (tier === "SPECIAL") {
    footprintCost = Number(b.footprintCost);
    if (!Number.isInteger(footprintCost) || footprintCost < 1 || footprintCost > SPECIAL_COST_MAX) {
      return { error: `특별 혜택은 필요 발자국을 1~${SPECIAL_COST_MAX} 사이로 적어 주세요.` };
    }
    const c = (b.condition ?? null) as { type?: unknown; regionCode?: unknown } | null;
    if (!c || c.type !== "region_master" || typeof c.regionCode !== "string" || !regionCodes.has(c.regionCode)) {
      return { error: "특별 혜택은 조건(마스터해야 하는 지역)을 골라 주세요." };
    }
    condition = { type: "region_master", regionCode: c.regionCode };
  }
  return { value: { title, benefit, tier, totalSupply, startsAt, endsAt, redeemEndsAt, footprintCost, condition } };
}

/**
 * 캠페인: 가게가 신청(/merchant/campaigns) → 운영자가 승인(/admin/campaigns) → 큐가 MINTER 키로 createCampaign.
 * 토큰 ID = DB 캠페인 id. 승인 뒤 온체인 생성이 실패했으면 같은 승인 API로 다시 큐에 넣음.
 */
export function createCampaignRouter({
  db,
  now,
  tierCosts,
  kickQueue,
}: {
  db: Db | null;
  now: () => number;
  tierCosts: TierCosts;
  kickQueue: () => void;
}) {
  const router = Router();
  const requireDb = (_req: Request, res: Response, next: NextFunction) => {
    if (!db) {
      res.status(503).json({ error: "DB가 연결되지 않았어요. 백엔드 .env에 DATABASE_URL을 넣고 다시 시작하세요." });
      return;
    }
    next();
  };

  // 승인된 가게의 주인만 (운영자도 자기 가게가 승인돼 있으면 가능)
  async function approvedMerchantOf(res: Response) {
    const user = getUser(res)!;
    return db!.merchant.findFirst({ where: { ownerId: user.id, status: "approved" }, select: { id: true } });
  }

  router.post("/merchant/campaigns", requireDb, requireRole("merchant", "admin"), requireJson, wrap(async (req, res) => {
    const merchant = await approvedMerchantOf(res);
    if (!merchant) {
      res.status(403).json({ error: "승인된 가게만 캠페인을 신청할 수 있어요." });
      return;
    }
    const regionCodes = new Set((await db!.region.findMany({ select: { code: true } })).map((r) => r.code));
    const result = validateCampaign(req.body, now(), regionCodes);
    if ("error" in result) {
      res.status(400).json({ error: result.error });
      return;
    }
    const v = result.value;
    const campaign = await db!.campaign.create({
      data: {
        merchantId: merchant.id,
        title: v.title,
        benefit: v.benefit,
        tier: v.tier,
        // 등급 발자국은 신청 때 고정 (나중에 설정값이 바뀌어도 이 캠페인은 그대로)
        footprintCost: costFor(v.tier, tierCosts, v.footprintCost),
        condition: v.condition ?? undefined,
        totalSupply: v.totalSupply,
        remaining: v.totalSupply,
        startsAt: v.startsAt,
        endsAt: v.endsAt,
        redeemEndsAt: v.redeemEndsAt,
      },
      select: CAMPAIGN_SELECT,
    });
    res.status(201).json({ campaign: campaignView(campaign) });
  }));

  router.get("/merchant/campaigns", requireDb, requireRole("merchant", "admin"), wrap(async (_req, res) => {
    const merchant = await approvedMerchantOf(res);
    if (!merchant) {
      res.status(403).json({ error: "승인된 가게만 볼 수 있어요." });
      return;
    }
    const rows = await db!.campaign.findMany({ where: { merchantId: merchant.id }, orderBy: { id: "desc" }, select: CAMPAIGN_SELECT });
    res.json({ campaigns: rows.map(campaignView), costs: tierCosts });
  }));

  router.get("/admin/campaigns", requireDb, requireRole("admin"), wrap(async (req, res) => {
    const status = req.query.status;
    if (status !== undefined && !STATUSES.includes(status as CampaignStatus)) {
      res.status(400).json({ error: "status는 pending, approved, rejected 중 하나예요." });
      return;
    }
    const rows = await db!.campaign.findMany({
      where: status ? { status: status as CampaignStatus } : {},
      orderBy: { id: "desc" },
      select: CAMPAIGN_SELECT,
    });
    res.json({ campaigns: rows.map(campaignView) });
  }));

  // 승인: pending → approved, tokenId = id, 온체인 생성 큐(queued). 생성 실패(failed)였으면 다시 큐에 넣음
  router.post("/admin/campaigns/:id/approve", requireDb, requireRole("admin"), requireJson, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      res.status(400).json({ error: "캠페인 id가 올바르지 않아요." });
      return;
    }
    const admin = getUser(res)!;
    const approved = await db!.campaign.updateMany({
      where: { id, status: "pending" },
      data: { status: "approved", tokenId: id, chainStatus: "queued", reviewedById: admin.id, reviewedAt: new Date(now()) },
    });
    const retried =
      approved.count === 0
        ? await db!.campaign.updateMany({
            where: { id, status: "approved", chainStatus: "failed" },
            data: { chainStatus: "queued", chainAttempts: 0, chainError: null, nextChainAttemptAt: null },
          })
        : { count: 0 };
    if (approved.count === 0 && retried.count === 0) {
      const exists = await db!.campaign.findUnique({ where: { id }, select: { id: true } });
      res.status(exists ? 409 : 404).json({ error: exists ? "이미 처리한 캠페인이에요." : "없는 캠페인이에요." });
      return;
    }
    kickQueue();
    const campaign = await db!.campaign.findUniqueOrThrow({ where: { id }, select: CAMPAIGN_SELECT });
    res.json({ campaign: campaignView(campaign) });
  }));

  router.post("/admin/campaigns/:id/reject", requireDb, requireRole("admin"), requireJson, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 200) : "";
    if (!Number.isInteger(id) || id < 1 || !note) {
      res.status(400).json({ error: "캠페인 id와 거절 사유를 보내 주세요." });
      return;
    }
    const moved = await db!.campaign.updateMany({
      where: { id, status: "pending" },
      data: { status: "rejected", reviewNote: note, reviewedById: getUser(res)!.id, reviewedAt: new Date(now()) },
    });
    if (moved.count === 0) {
      const exists = await db!.campaign.findUnique({ where: { id }, select: { id: true } });
      res.status(exists ? 409 : 404).json({ error: exists ? "이미 처리한 캠페인이에요." : "없는 캠페인이에요." });
      return;
    }
    const campaign = await db!.campaign.findUniqueOrThrow({ where: { id }, select: CAMPAIGN_SELECT });
    res.json({ campaign: campaignView(campaign) });
  }));

  return router;
}
