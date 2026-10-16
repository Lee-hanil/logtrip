import type { Hex } from "viem";

import type { Db } from "../db.js";
import type { AnchorChain } from "./anchorChain.js";
import { basescanTxUrl } from "./couponChain.js";
import { kstDate } from "./places.js";
import { LEAF_FIELDS, LEAF_TYPES, buildTree, dayIdOf, loadDayLeaves, loadTree, type LeafValue } from "./stampLeaf.js";

/**
 * 하루 한 번 전날(KST) 도장들의 머클 루트를 StampAnchor에 고정 (설계 8장).
 * 상태: pending(행 생성) → submitted(전송, txHash) → confirmed | failed. 모든 전환은 이전 상태를 조건으로 한 업데이트.
 * MINTER 큐(services/minterQueue.ts) 안에서 쿠폰 다음에 돌아서 MINTER 지갑 nonce가 섞이지 않음.
 */

export interface AnchorOptions {
  nowMs: number;
  // 전날 도장을 KST 00:00 + delayMs 뒤에 고정
  delayMs: number;
  // 네트워크 오류 최대 횟수 (넘으면 failed)
  maxAttempts: number;
  // 영수증 기다리는 시간
  receiptTimeoutMs?: number;
  // 영수증 없이 이만큼 지난 submitted는 온체인을 확인하고 다시 보냄
  staleSubmittedMs?: number;
}

export interface AnchorSummary {
  created: number;
  confirmed: number;
  failed: number;
  retried: number;
}

/** 지금 고정해도 되는 마지막 날 (KST). 00:10 전이면 그저께 */
export function latestDueDay(nowMs: number, delayMs: number): string {
  return kstDate(nowMs - delayMs, -1);
}

/**
 * 그날 트리를 만들어 pending 행을 만듦. 도장이 없으면 만들지 않음(null). 이미 행이 있으면 그대로(멱등).
 */
export async function createAnchorForDay(db: Db, day: string): Promise<{ created: boolean; leafCount: number } | null> {
  const leaves = await loadDayLeaves(db, day);
  if (leaves.length === 0) return null;
  const tree = buildTree(leaves);
  const rows = await db.$executeRaw`
    INSERT INTO anchors (date, day_id, merkle_root, leaf_count, tree, status, updated_at)
    VALUES (${day}::date, ${dayIdOf(day)}, ${tree.root}, ${leaves.length}, ${JSON.stringify(tree.dump())}::jsonb, 'pending', now())
    ON CONFLICT (date) DO NOTHING`;
  return { created: rows > 0, leafCount: leaves.length };
}

/** 도장이 있고 아직 행이 없는 날 (latest까지, 날짜 순). 놓친 날도 여기서 따라잡음 */
export async function findDaysToAnchor(db: Db, latest: string): Promise<string[]> {
  const rows = await db.$queryRaw<{ day: Date }[]>`
    SELECT DISTINCT s.kst_date AS day
    FROM stamps s LEFT JOIN anchors a ON a.date = s.kst_date
    WHERE a.id IS NULL AND s.kst_date <= ${latest}::date
    ORDER BY 1`;
  return rows.map((r) => r.day.toISOString().slice(0, 10));
}

async function markConfirmed(db: Db, id: number, from: "pending" | "submitted", nowMs: number, txHash?: string) {
  const r = await db.anchor.updateMany({
    where: { id, status: from },
    data: { status: "confirmed", confirmedAt: new Date(nowMs), lastError: null, ...(txHash ? { txHash } : {}) },
  });
  return r.count;
}

async function markFailed(db: Db, id: number, from: "pending" | "submitted", error: string) {
  const r = await db.anchor.updateMany({ where: { id, status: from }, data: { status: "failed", lastError: error } });
  return r.count;
}

/** 온체인 루트와 DB 루트 비교: 같으면 confirmed, 다르면 failed(root_mismatch), 없으면 null */
async function settleByOnchainRoot(
  db: Db,
  chain: AnchorChain,
  row: { id: number; dayId: number; merkleRoot: string },
  from: "pending" | "submitted",
  nowMs: number
): Promise<"confirmed" | "failed" | null> {
  const onchain = await chain.anchoredRoot(row.dayId);
  if (!onchain) return null;
  if (onchain.root.toLowerCase() === row.merkleRoot.toLowerCase()) {
    await markConfirmed(db, row.id, from, nowMs);
    return "confirmed";
  }
  await markFailed(db, row.id, from, `root_mismatch: 온체인 ${onchain.root}`);
  return "failed";
}

/** 한 바퀴: 고정할 날의 행을 만들고, pending은 보내고, submitted는 확인 (날짜 순) */
export async function processAnchorQueue(db: Db, chain: AnchorChain, options: AnchorOptions): Promise<AnchorSummary> {
  const { nowMs, delayMs, maxAttempts } = options;
  const receiptTimeoutMs = options.receiptTimeoutMs ?? 60_000;
  const staleSubmittedMs = options.staleSubmittedMs ?? 5 * 60_000;
  const summary: AnchorSummary = { created: 0, confirmed: 0, failed: 0, retried: 0 };

  for (const day of await findDaysToAnchor(db, latestDueDay(nowMs, delayMs))) {
    const made = await createAnchorForDay(db, day);
    if (made?.created) summary.created += 1;
  }

  const rows = await db.anchor.findMany({ where: { status: { in: ["pending", "submitted"] } }, orderBy: { date: "asc" } });
  for (const row of rows) {
    const count = (outcome: "confirmed" | "failed" | null) => {
      if (outcome === "confirmed") summary.confirmed += 1;
      if (outcome === "failed") summary.failed += 1;
    };

    if (row.status === "submitted" && row.txHash) {
      const state = await chain.receipt(row.txHash as Hex, receiptTimeoutMs);
      if (state === "success") {
        count((await markConfirmed(db, row.id, "submitted", nowMs)) ? "confirmed" : null);
        continue;
      }
      const stale = state === "reverted" || nowMs - (row.submittedAt?.getTime() ?? 0) >= staleSubmittedMs;
      if (!stale) continue;
      // 되돌려졌거나 오래 영수증이 없음: 이미 고정됐는지 확인하고, 아니면 다시 보냄
      const settled = await settleByOnchainRoot(db, chain, row, "submitted", nowMs);
      if (settled) {
        count(settled);
        continue;
      }
      await db.anchor.updateMany({ where: { id: row.id, status: "submitted" }, data: { status: "pending", txHash: null } });
      summary.retried += 1;
      row.status = "pending";
    }
    if (row.status !== "pending") continue;

    const sent = await chain.anchor(row.dayId, row.merkleRoot as Hex, row.leafCount);
    if (sent.ok) {
      const moved = await db.anchor.updateMany({
        where: { id: row.id, status: "pending" },
        data: { status: "submitted", txHash: sent.txHash, submittedAt: new Date(nowMs), attempts: { increment: 1 }, lastError: null },
      });
      if (moved.count === 0) continue;
      const state = await chain.receipt(sent.txHash, receiptTimeoutMs);
      if (state === "success") count((await markConfirmed(db, row.id, "submitted", nowMs)) ? "confirmed" : null);
      else if (state === "reverted") count((await settleByOnchainRoot(db, chain, row, "submitted", nowMs)) ?? ((await markFailed(db, row.id, "submitted", "reverted")) ? "failed" : null));
      continue;
    }
    if (sent.kind === "revert") {
      if (sent.error === "AlreadyAnchored") {
        // 예전에 보낸 것이 들어갔거나 다른 곳에서 고정됨: 루트가 같으면 confirmed, 다르면 운영자 확인
        count((await settleByOnchainRoot(db, chain, row, "pending", nowMs)) ?? ((await markFailed(db, row.id, "pending", "AlreadyAnchored인데 온체인 루트를 읽지 못했어요")) ? "failed" : null));
      } else {
        count((await markFailed(db, row.id, "pending", sent.error)) ? "failed" : null);
      }
      continue;
    }
    // 네트워크 오류: 다음 바퀴에 다시. maxAttempts번이면 failed
    const updated = await db.anchor.update({
      where: { id: row.id },
      data: { attempts: { increment: 1 }, lastError: sent.message },
      select: { attempts: true },
    });
    if (updated.attempts >= maxAttempts) count((await markFailed(db, row.id, "pending", `네트워크 오류 ${updated.attempts}번: ${sent.message}`)) ? "failed" : null);
    else summary.retried += 1;
  }
  return summary;
}

// ── 증명 ──

export type ProofStatus = "not_yet" | "pending" | "submitted" | "confirmed" | "failed" | "not_included";

export interface StampProof {
  stampId: number;
  date: string;
  dayId: number;
  status: ProofStatus;
  // 고정 행이 있을 때
  root: string | null;
  leafCount: number | null;
  txHash: string | null;
  txUrl: string | null;
  anchoredAt: string | null;
  // 트리에 들어 있을 때 (발표용으로 그대로 보여줌)
  leaf: { fields: Record<(typeof LEAF_FIELDS)[number], string>; types: string[]; hash: string } | null;
  proof: string[] | null;
}

/** 내 도장의 증명. 남의 도장이거나 없으면 null */
export async function getStampProof(db: Db, userId: number, stampId: number): Promise<StampProof | null> {
  const stamp = await db.stamp.findFirst({ where: { id: stampId, userId }, select: { id: true, kstDate: true } });
  if (!stamp) return null;
  const date = stamp.kstDate.toISOString().slice(0, 10);
  const base = { stampId, date, dayId: dayIdOf(date), root: null, leafCount: null, txHash: null, txUrl: null, anchoredAt: null, leaf: null, proof: null };
  const anchor = await db.anchor.findUnique({ where: { date: stamp.kstDate } });
  if (!anchor) return { ...base, status: "not_yet" };

  const tree = loadTree(anchor.tree);
  let index = -1;
  for (const [i, value] of tree.entries()) {
    if (value[0] === String(stampId)) {
      index = i;
      break;
    }
  }
  const withAnchor = {
    ...base,
    root: anchor.merkleRoot,
    leafCount: anchor.leafCount,
    txHash: anchor.txHash,
    txUrl: anchor.txHash ? basescanTxUrl(anchor.txHash) : null,
    anchoredAt: anchor.confirmedAt?.toISOString() ?? null,
  };
  // 개발에서 오늘을 미리 고정한 뒤 찍은 도장
  if (index < 0) return { ...withAnchor, status: "not_included" };
  const value = tree.at(index) as LeafValue;
  return {
    ...withAnchor,
    status: anchor.status,
    leaf: {
      fields: Object.fromEntries(LEAF_FIELDS.map((f, i) => [f, value[i]])) as Record<(typeof LEAF_FIELDS)[number], string>,
      types: [...LEAF_TYPES],
      hash: tree.leafHash(value),
    },
    proof: tree.getProof(index),
  };
}

export interface AnchorListItem {
  id: number;
  date: string;
  dayId: number;
  status: string;
  leafCount: number;
  root: string;
  txHash: string | null;
  txUrl: string | null;
  attempts: number;
  lastError: string | null;
  submittedAt: string | null;
  confirmedAt: string | null;
}

/** 운영자 목록 (최근 날짜부터, cursor는 dayId) */
export async function listAnchors(db: Db, { cursor, limit = 30 }: { cursor?: number; limit?: number }) {
  const rows = await db.anchor.findMany({
    where: cursor ? { dayId: { lt: cursor } } : {},
    orderBy: { dayId: "desc" },
    take: limit + 1,
    select: { id: true, date: true, dayId: true, status: true, leafCount: true, merkleRoot: true, txHash: true, attempts: true, lastError: true, submittedAt: true, confirmedAt: true },
  });
  const items: AnchorListItem[] = rows.slice(0, limit).map((r) => ({
    id: r.id,
    date: r.date.toISOString().slice(0, 10),
    dayId: r.dayId,
    status: r.status,
    leafCount: r.leafCount,
    root: r.merkleRoot,
    txHash: r.txHash,
    txUrl: r.txHash ? basescanTxUrl(r.txHash) : null,
    attempts: r.attempts,
    lastError: r.lastError,
    submittedAt: r.submittedAt?.toISOString() ?? null,
    confirmedAt: r.confirmedAt?.toISOString() ?? null,
  }));
  return { items, nextCursor: rows.length > limit ? items[items.length - 1].dayId : null };
}
