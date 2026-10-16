"use client";

import { useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2 } from "lucide-react";
import { type MyCoupon } from "@/types";
import { BottomSheet } from "@/components/BottomSheet";
import { MerchantInfo } from "@/components/coupons/MerchantInfo";
import { QrSheet } from "@/components/coupons/QrSheet";
import { SwapSheet } from "@/components/coupons/SwapSheet";
import { PageContainer } from "@/components/shell/PageContainer";
import { MY_COUPONS_QUERY_KEY, useMyCoupons } from "@/hooks/useCoupons";
import { useSession } from "@/hooks/useSession";
import { BASESCAN_TX, MERCHANT_CATEGORY_LABEL, SWAP_BLOCKED_TEXT, TIER_LABEL, formatDate } from "@/utils/merchant";

type Tab = "active" | "processing" | "used" | "expired";
const TABS: { key: Tab; label: string }[] = [
  { key: "active", label: "보유" },
  { key: "processing", label: "처리 중" },
  { key: "used", label: "사용됨" },
  { key: "expired", label: "만료" },
];

type CouponItem = MyCoupon;

function CouponRow({ coupon, onUse, onSwap }: { coupon: CouponItem; onUse: () => void; onSwap: () => void }) {
  const c = coupon.campaign;
  const faded = coupon.status !== "active";
  const usable = coupon.status === "active" && !coupon.locked;
  return (
    <li className={`rounded-card bg-card border border-line p-4 space-y-2 ${faded ? "opacity-70" : ""}`}>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="h-5 px-2 rounded-full bg-bg font-semibold text-ink flex items-center">{TIER_LABEL[c.tier]}</span>
        <span className="h-5 px-2 rounded-full border border-line text-muted flex items-center">{MERCHANT_CATEGORY_LABEL[c.merchant.category]}</span>
      </div>
      <p className="text-base font-extrabold text-ink">{c.title}</p>
      <p className="text-sm text-ink">{c.benefit}</p>
      <p className="text-xs text-muted">
        <span className="font-semibold text-ink">{c.merchant.name}</span>에서 {formatDate(c.redeemEndsAt)}까지 사용
      </p>
      {coupon.status === "active" && <MerchantInfo merchant={c.merchant} />}
      {coupon.locked && <p className="text-xs font-semibold text-ink">바꾸는 중이에요. 끝나면 쓰거나 다시 바꿀 수 있어요.</p>}
      {coupon.status === "redeemed" && coupon.redeemedAt && (
        <p className="text-xs text-muted">
          {formatDate(coupon.redeemedAt)} 사용{coupon.redeem?.status === "recording" ? ", 기록하는 중이에요" : ""}
        </p>
      )}
      {usable && (
        <div className="space-y-1.5 pt-1">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onSwap}
              disabled={coupon.swapBlockedReason !== null}
              className="flex-1 h-11 rounded-btn border border-line text-sm font-semibold text-ink disabled:opacity-40"
            >
              바꾸기
            </button>
            <button type="button" onClick={onUse} className="flex-1 h-11 rounded-btn bg-point text-white text-sm font-extrabold">
              쓰기
            </button>
          </div>
          {coupon.swapBlockedReason && <p className="text-xs text-muted">{SWAP_BLOCKED_TEXT[coupon.swapBlockedReason]}</p>}
        </div>
      )}
      {coupon.txHash && (
        <a
          href={BASESCAN_TX(coupon.txHash)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-semibold text-muted"
        >
          발급 기록 보기
          <ExternalLink className="w-3 h-3" aria-hidden="true" />
        </a>
      )}
    </li>
  );
}

/** 쿠폰함: 보유·처리 중·사용됨·만료. 쿠폰을 가게에서 쓰는 QR은 다음 단계에서 열림 */
export default function MyCouponsPage() {
  const { status: sessionStatus } = useSession();
  const isUser = sessionStatus === "user";
  const { data, isPending, isError, refetch } = useMyCoupons(isUser);
  const [tab, setTab] = useState<Tab>("active");
  const [sheet, setSheet] = useState<{ mode: "use" | "swap"; coupon: CouponItem } | null>(null);
  const queryClient = useQueryClient();
  const closeSheet = () => {
    setSheet(null);
    void queryClient.invalidateQueries({ queryKey: MY_COUPONS_QUERY_KEY });
  };

  if (sessionStatus === "loading" || (isUser && isPending)) {
    return (
      <PageContainer>
        <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">쿠폰함을 불러오는 중이에요</p>
      </PageContainer>
    );
  }
  if (!isUser) {
    return (
      <PageContainer>
        <div className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-base font-extrabold text-ink">로그인하면 받은 쿠폰이 보여요</p>
          <Link href="/login" className="inline-flex h-12 px-6 items-center rounded-btn bg-point text-white text-sm font-extrabold">
            로그인
          </Link>
        </div>
      </PageContainer>
    );
  }
  if (isError || !data) {
    return (
      <PageContainer>
        <div role="alert" className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-sm text-ink">쿠폰함을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.</p>
          <button type="button" onClick={() => void refetch()} className="h-11 px-5 rounded-btn bg-ink text-white text-sm font-extrabold">
            다시 시도
          </button>
        </div>
      </PageContainer>
    );
  }

  const groups: Record<Tab, CouponItem[]> = {
    active: data.coupons.filter((c) => c.status === "active"),
    processing: [],
    used: data.coupons.filter((c) => c.status === "redeemed" || c.status === "swapped"),
    expired: data.coupons.filter((c) => c.status === "expired"),
  };
  const counts: Record<Tab, number> = { ...Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])), processing: data.processing.length } as Record<Tab, number>;

  return (
    <PageContainer>
      <div className="space-y-4">
        <div className="flex items-end justify-between gap-3">
          <h1 className="text-2xl font-extrabold text-ink">쿠폰함</h1>
          <Link href="/coupons/shop" className="text-sm font-semibold text-point">
            쿠폰 받으러 가기
          </Link>
        </div>

        {data.refunded.length > 0 && (
          <ul className="space-y-2">
            {data.refunded.map((r) => (
              <li key={r.opId} className="rounded-btn bg-bg px-4 py-3 text-sm text-ink">
                {r.kind === "swap"
                  ? `${r.campaign.title}(으)로 바꾸지 못했어요. 원래 쿠폰은 그대로예요.`
                  : `${r.campaign.title} 쿠폰을 발급하지 못해 발자국 ${r.footprintCost}개를 돌려드렸어요.`}
              </li>
            ))}
          </ul>
        )}

        <div className="flex gap-1.5" role="tablist" aria-label="쿠폰 상태">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={`h-9 px-3.5 rounded-full text-sm font-semibold tabular-nums ${
                tab === t.key ? "bg-ink text-white" : "bg-card border border-line text-ink"
              }`}
            >
              {t.label} {counts[t.key]}
            </button>
          ))}
        </div>

        {tab === "processing" ? (
          data.processing.length === 0 ? (
            <p className="rounded-card bg-card border border-line p-8 text-center text-sm text-muted">처리 중인 쿠폰이 없어요.</p>
          ) : (
            <ul className="space-y-3">
              {data.processing.map((p) => (
                <li key={p.opId} className="rounded-card bg-card border border-line p-4 flex items-center gap-3">
                  <Loader2 className="w-5 h-5 text-point animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-base font-extrabold text-ink truncate">{p.campaign.title}</p>
                    <p className="text-xs text-muted">
                      {p.kind === "swap" ? "바꾸는 중이에요." : `발급 중이에요. 발자국 ${p.footprintCost}개를 잡아 뒀어요.`}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )
        ) : groups[tab].length === 0 ? (
          <div className="rounded-card bg-card border border-line p-8 text-center space-y-1.5">
            <p className="text-base font-extrabold text-ink">
              {tab === "active" ? "가진 쿠폰이 없어요" : tab === "used" ? "사용한 쿠폰이 없어요" : "만료된 쿠폰이 없어요"}
            </p>
            {tab === "active" && <p className="text-sm text-muted">쿠폰에서 발자국으로 쿠폰을 받아 보세요.</p>}
          </div>
        ) : (
          <ul className="space-y-3">
            {groups[tab].map((c) => (
              <CouponRow key={c.id} coupon={c} onUse={() => setSheet({ mode: "use", coupon: c })} onSwap={() => setSheet({ mode: "swap", coupon: c })} />
            ))}
          </ul>
        )}
      </div>

      <BottomSheet
        open={sheet !== null}
        onClose={closeSheet}
        title={<span className="text-lg font-extrabold text-ink">{sheet?.mode === "use" ? "쿠폰 쓰기" : "쿠폰 바꾸기"}</span>}
      >
        {sheet?.mode === "use" && (
          <QrSheet
            couponId={sheet.coupon.id}
            title={sheet.coupon.campaign.title}
            benefit={sheet.coupon.campaign.benefit}
            merchant={sheet.coupon.campaign.merchant}
            onUsed={() => void queryClient.invalidateQueries({ queryKey: MY_COUPONS_QUERY_KEY })}
          />
        )}
        {sheet?.mode === "swap" && (
          <SwapSheet
            couponId={sheet.coupon.id}
            title={sheet.coupon.campaign.title}
            onDone={() => {
              closeSheet();
              setTab("processing");
            }}
          />
        )}
      </BottomSheet>
    </PageContainer>
  );
}
