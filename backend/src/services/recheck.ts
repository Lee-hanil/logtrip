import type { Db } from "../db.js";
import type { VerifyStatus } from "../generated/prisma/client.js";
import { checkPhoto, type PhotoCheckDeps, type PhotoVerdict } from "./photoCheck.js";

export type FetchStoredPhotoFn = (cid: string) => Promise<Buffer>;

export interface RecheckDeps {
  photoCheck: PhotoCheckDeps;
  fetchStoredPhoto: FetchStoredPhotoFn;
  nowMs: number;
  intervalMs: number;
  // 이만큼 재검사해도 분석할 수 없으면 다른 검사는 통과한 사진이므로 지급 (analysis_unavailable)
  maxRechecks: number;
  batchSize?: number;
}

export interface RecheckSummary {
  checked: number;
  granted: number;
  rejected: number;
  retried: number;
}

/** 올린 사진을 IPFS 게이트웨이에서 다시 받음 (재검사용) */
export function createStoredPhotoFetcher(gateway: string, timeoutMs: number): FetchStoredPhotoFn {
  const host = gateway.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  return async (cid) => {
    if (!host) throw new Error("PINATA_GATEWAY not set");
    const res = await fetch(`https://${host}/ipfs/${encodeURIComponent(cid)}`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`gateway ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  };
}

/**
 * 사진 판정을 확정. verify_status가 아직 pending일 때만 바꾸고(조건부 UPDATE), 발자국도 pending일 때만
 * 지급·미지급으로 바꿈. 원장은 stamp_id unique라 두 번 돌아도 한 번만 적립됨.
 */
async function settle(
  db: Db,
  stampId: number,
  nowMs: number,
  outcome: { verifyStatus: VerifyStatus; verifyReason: string | null; similarity: number | null; screenScore: number | null }
): Promise<"granted" | "rejected" | "skipped"> {
  return db.$transaction(async (tx) => {
    const verified = await tx.stamp.updateMany({
      where: { id: stampId, verifyStatus: "pending" },
      data: {
        verifyStatus: outcome.verifyStatus,
        verifyReason: outcome.verifyReason,
        similarity: outcome.similarity,
        screenScore: outcome.screenScore,
        nextRecheckAt: null,
      },
    });
    if (verified.count === 0) return "skipped";

    const grant = outcome.verifyStatus === "verified";
    const footprint = await tx.stamp.updateMany({
      where: { id: stampId, footprintStatus: "pending" },
      data: grant ? { footprintStatus: "granted" } : { footprintStatus: "rejected", footprintReason: "photo_rejected" },
    });
    if (footprint.count === 0) return "skipped";
    if (!grant) return "rejected";

    const stamp = await tx.stamp.findUniqueOrThrow({ where: { id: stampId }, select: { userId: true } });
    await tx.footprintLedger.create({
      data: { userId: stamp.userId, kind: "earn", amount: 1, stampId, createdAt: new Date(nowMs) },
    });
    return "granted";
  });
}

/**
 * 분석 실패로 보류된 사진(verify_status=pending)을 다시 판정. 서버의 주기 작업과 테스트가 부름.
 * - 통과(높은 유사도, 기준 사진 없음) → 지급
 * - 유사도 낮음·화면 의심 → 미지급 (이미 현장을 떠나 재촬영을 권할 수 없음)
 * - 또 실패 → 횟수를 올리고 다음 간격에 다시. 한도에 닿으면 analysis_unavailable로 지급
 */
export async function runPhotoRecheck(db: Db, deps: RecheckDeps): Promise<RecheckSummary> {
  const summary: RecheckSummary = { checked: 0, granted: 0, rejected: 0, retried: 0 };
  const due = await db.stamp.findMany({
    where: { verifyStatus: "pending", nextRecheckAt: { lte: new Date(deps.nowMs) } },
    orderBy: { nextRecheckAt: "asc" },
    take: deps.batchSize ?? 20,
    select: { id: true, photoCid: true, recheckCount: true, place: { select: { id: true, imageUrl: true } } },
  });

  for (const stamp of due) {
    summary.checked += 1;
    let verdict: PhotoVerdict;
    try {
      if (!stamp.photoCid) throw new Error("no photo");
      const photo = await deps.fetchStoredPhoto(stamp.photoCid);
      verdict = await checkPhoto(db, deps.photoCheck, stamp.place, photo);
    } catch (err) {
      console.error(`[photo-recheck] 사진을 다시 받지 못했어요 (stamp ${stamp.id}):`, (err as Error)?.message ?? err);
      verdict = { result: "unavailable", reason: "analysis_failed", similarity: null, screenScore: null };
    }

    let result: "granted" | "rejected" | "skipped" | "retried";
    if (verdict.result === "verified" || verdict.result === "retake") {
      result = await settle(db, stamp.id, deps.nowMs, {
        verifyStatus: verdict.result === "verified" ? "verified" : "rejected",
        verifyReason: verdict.reason,
        similarity: verdict.similarity,
        screenScore: verdict.screenScore,
      });
    } else if (stamp.recheckCount + 1 >= deps.maxRechecks) {
      result = await settle(db, stamp.id, deps.nowMs, {
        verifyStatus: "verified",
        verifyReason: "analysis_unavailable",
        similarity: null,
        screenScore: null,
      });
    } else {
      // 다른 작업이 먼저 처리했으면 바뀌지 않음
      await db.stamp.updateMany({
        where: { id: stamp.id, verifyStatus: "pending", recheckCount: stamp.recheckCount },
        data: { recheckCount: stamp.recheckCount + 1, nextRecheckAt: new Date(deps.nowMs + deps.intervalMs) },
      });
      result = "retried";
    }
    if (result === "granted") summary.granted += 1;
    else if (result === "rejected") summary.rejected += 1;
    else if (result === "retried") summary.retried += 1;
  }
  return summary;
}

/** 서버에서 주기적으로 재검사 (이전 실행이 끝나지 않았으면 건너뜀) */
export function startPhotoRecheck(db: Db, deps: Omit<RecheckDeps, "nowMs">, now: () => number = Date.now) {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    runPhotoRecheck(db, { ...deps, nowMs: now() })
      .then((s) => {
        if (s.checked > 0) console.log(`[photo-recheck] ${s.checked}건 확인: 지급 ${s.granted}, 미지급 ${s.rejected}, 다시 시도 ${s.retried}`);
      })
      .catch((err) => console.error("[photo-recheck] 실행 실패:", (err as Error)?.message ?? err))
      .finally(() => {
        running = false;
      });
  }, deps.intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
