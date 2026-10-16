import type { Db } from "../db.js";
import { processAnchorQueue, type AnchorOptions } from "./anchor.js";
import type { AnchorChain } from "./anchorChain.js";
import type { CouponChain } from "./couponChain.js";
import { processCouponQueue } from "./coupons.js";

/**
 * MINTER 지갑 큐. 쿠폰(캠페인 생성·발급·교환)과 도장 루트 고정(StampAnchor)이 같은 MINTER 키를 쓰므로
 * 한 번에 한 바퀴만, 쿠폰 → 고정 순서로 돌려 nonce가 섞이지 않게 함. kick()으로 바로 한 바퀴 더.
 * 시작할 때 한 바퀴 돌며 재조정(영수증 없는 전송 확인, 놓친 날 고정)을 함.
 */
export function startMinterQueue(
  db: Db,
  {
    coupon,
    anchor,
  }: {
    coupon?: CouponChain | null;
    anchor?: { chain: AnchorChain; options: Omit<AnchorOptions, "nowMs"> } | null;
  },
  intervalMs = 15_000,
  now: () => number = Date.now
) {
  let running = false;
  let again = false;
  const tick = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        if (coupon) {
          try {
            const s = await processCouponQueue(db, coupon, { nowMs: now() });
            const total = s.campaignsCreated + s.campaignsFailed + s.confirmed + s.refunded + s.retried;
            if (total > 0) {
              console.log(
                `[coupon-queue] 캠페인 생성 ${s.campaignsCreated}, 생성 실패 ${s.campaignsFailed}, 발급 ${s.confirmed}, 환불 ${s.refunded}, 다시 시도 ${s.retried}`
              );
            }
          } catch (error) {
            console.error("[coupon-queue] 실행 실패:", (error as Error)?.message ?? error);
          }
        }
        if (anchor) {
          try {
            const s = await processAnchorQueue(db, anchor.chain, { ...anchor.options, nowMs: now() });
            if (s.created + s.confirmed + s.failed + s.retried > 0) {
              console.log(`[anchor-queue] 새 날 ${s.created}, 고정 ${s.confirmed}, 실패 ${s.failed}, 다시 시도 ${s.retried}`);
            }
            if (s.failed > 0) console.warn("[anchor-queue] 고정에 실패한 날이 있어요. /admin/anchors에서 확인하세요.");
          } catch (error) {
            console.error("[anchor-queue] 실행 실패:", (error as Error)?.message ?? error);
          }
        }
      } while (again);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  void tick();
  return { kick: () => void tick(), stop: () => clearInterval(timer) };
}
