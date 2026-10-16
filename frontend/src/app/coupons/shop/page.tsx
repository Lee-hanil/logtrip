"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Footprints, Ticket } from "lucide-react";
import { type ShopCampaign } from "@/types";
import { BottomSheet } from "@/components/BottomSheet";
import { PageContainer } from "@/components/shell/PageContainer";
import { useClaimCoupon, useCouponOp, useCouponShop } from "@/hooks/useCoupons";
import { useSession } from "@/hooks/useSession";
import { ApiError } from "@/utils/api";
import { MerchantInfo } from "@/components/coupons/MerchantInfo";
import { MERCHANT_CATEGORY_LABEL, SHOP_REASON_TEXT, TIER_LABEL, formatDate } from "@/utils/merchant";

/** 쿠폰 티켓: 왼쪽 등급 띠, 가운데 가게와 혜택, 점선 절취선 오른쪽에 필요 발자국과 버튼 */
function CouponCard({
  campaign,
  balance,
  busy,
  onClaim,
}: {
  campaign: ShopCampaign;
  balance: number | null;
  busy: boolean;
  onClaim: () => void;
}) {
  const short = balance !== null && campaign.reason === "INSUFFICIENT_FOOTPRINTS" ? campaign.footprintCost - balance : 0;
  const reasonText =
    campaign.reason === "INSUFFICIENT_FOOTPRINTS" && short > 0
      ? `발자국 ${short}개가 모자라요`
      : campaign.reason === "CONDITION_NOT_MET" && campaign.condition
        ? `${campaign.condition.regionName} 마스터만 받을 수 있어요`
        : campaign.reason
          ? SHOP_REASON_TEXT[campaign.reason]
          : null;
  return (
    <li className="flex rounded-card bg-card border border-line overflow-hidden">
      <span className={`w-2.5 shrink-0 ${campaign.tier === "SPECIAL" ? "bg-lemon" : "bg-point"}`} aria-hidden="true" />
      <div className="flex-1 min-w-0 p-4 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="h-5 px-2 rounded-full bg-bg font-semibold text-ink flex items-center">{TIER_LABEL[campaign.tier]}</span>
          {campaign.condition && (
            <span className="h-5 px-2 rounded-full bg-lemon font-extrabold text-ink flex items-center">
              {campaign.condition.regionName} 마스터
            </span>
          )}
        </div>
        <p className="text-base font-extrabold text-ink leading-snug">{campaign.title}</p>
        <p className="text-sm text-ink leading-relaxed">{campaign.benefit}</p>
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <span className="font-semibold text-ink">{campaign.merchant.name}</span>
          <span className="h-5 px-2 rounded-full border border-line flex items-center">{MERCHANT_CATEGORY_LABEL[campaign.merchant.category]}</span>
        </p>
        <p className="text-xs text-muted tabular-nums">
          {campaign.remaining}개 남음, {formatDate(campaign.redeemEndsAt)}까지 사용
        </p>
        <MerchantInfo merchant={campaign.merchant} className="pt-1" />
      </div>
      <div className="w-[112px] shrink-0 border-l-2 border-dashed border-line p-3 flex flex-col items-center justify-center gap-2 text-center">
        <span className="inline-flex items-center gap-1 text-lg font-extrabold text-ink tabular-nums">
          <Footprints className="w-4 h-4" aria-hidden="true" />
          {campaign.footprintCost}
        </span>
        {campaign.claimable ? (
          <button
            type="button"
            onClick={onClaim}
            disabled={busy}
            className="w-full h-10 rounded-btn bg-point text-white text-sm font-extrabold disabled:opacity-40"
          >
            받기
          </button>
        ) : campaign.reason === "LOGIN_REQUIRED" ? (
          <Link href="/login" className="w-full h-10 rounded-btn bg-ink text-white text-xs font-extrabold flex items-center justify-center">
            로그인
          </Link>
        ) : (
          <p className="text-[11px] text-muted leading-snug">{reasonText}</p>
        )}
      </div>
    </li>
  );
}

/** 받기 진행: 발급 중 → 완료(쿠폰함으로) / 실패(발자국 돌려드림) */
function ClaimProgress({ opId, title, onClose }: { opId: number; title: string; onClose: () => void }) {
  const router = useRouter();
  const { data: op } = useCouponOp(opId);
  const done = op?.status === "confirmed";
  const refunded = op?.status === "refunded" || op?.status === "failed";
  return (
    <div className="space-y-5 text-center">
      <span
        className={`sticker mx-auto w-20 h-20 rounded-full flex items-center justify-center ${done ? "bg-lemon" : "bg-bg"}`}
        style={{ "--tilt": "-6deg" } as React.CSSProperties}
        aria-hidden="true"
      >
        <Ticket className="w-9 h-9 text-ink" />
      </span>
      <div className="space-y-1.5" aria-live="polite">
        <p className="text-lg font-extrabold text-ink">
          {done ? "쿠폰을 받았어요" : refunded ? "쿠폰을 발급하지 못했어요" : "쿠폰을 발급하는 중이에요"}
        </p>
        <p className="text-sm text-muted leading-relaxed">
          {done
            ? `${title} 쿠폰이 쿠폰함에 들어갔어요.`
            : refunded
              ? "발자국을 돌려드렸어요. 잠시 후 다시 시도해 주세요."
              : "잠깐이면 끝나요. 이 화면을 닫아도 발급은 계속돼요."}
        </p>
      </div>
      {done ? (
        <button
          type="button"
          onClick={() => router.push("/coupons")}
          className="w-full py-4 rounded-btn bg-point text-white text-base font-extrabold"
        >
          쿠폰함 보기
        </button>
      ) : (
        <button type="button" onClick={onClose} className="w-full py-3.5 rounded-btn border border-line text-sm font-semibold text-ink">
          {refunded ? "닫기" : "닫고 쿠폰 더 보기"}
        </button>
      )}
    </div>
  );
}

export default function CouponShopPage() {
  const { status: sessionStatus } = useSession();
  const shop = useCouponShop();
  const claim = useClaimCoupon();
  // 클릭 한 번 = 멱등 키 하나. 네트워크 오류로 다시 누르면 같은 키를 씀
  const [pendingKey, setPendingKey] = useState<{ campaignId: number; key: string } | null>(null);
  const [progress, setProgress] = useState<{ opId: number; title: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const startClaim = (campaign: ShopCampaign) => {
    const key = pendingKey?.campaignId === campaign.id ? pendingKey.key : crypto.randomUUID();
    setPendingKey({ campaignId: campaign.id, key });
    setError(null);
    claim.mutate(
      { campaignId: campaign.id, idempotencyKey: key },
      {
        onSuccess: ({ op }) => {
          setPendingKey(null);
          setProgress({ opId: op.id, title: campaign.title });
        },
        onError: (err) => {
          // 서버가 거부한 경우만 키를 버림 (네트워크 오류면 같은 키로 다시)
          if (err instanceof ApiError && err.status !== 0) setPendingKey(null);
          setError(err instanceof Error ? err.message : "쿠폰을 받지 못했어요. 잠시 후 다시 시도해 주세요.");
        },
      }
    );
  };

  const data = shop.data;
  return (
    <PageContainer>
      <div className="space-y-5">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-ink">쿠폰</h1>
            <p className="mt-1 text-sm text-muted">모은 발자국으로 가게 쿠폰을 받아요.</p>
          </div>
          {sessionStatus === "user" && data?.balance !== null && data?.balance !== undefined && (
            <span
              className="sticker shrink-0 inline-flex items-center gap-1.5 h-10 px-4 rounded-full bg-lemon text-lg font-extrabold text-ink tabular-nums"
              style={{ "--tilt": "3deg" } as React.CSSProperties}
              aria-label={`쓸 수 있는 발자국 ${data.balance}개`}
            >
              <Footprints className="w-5 h-5" aria-hidden="true" />
              {data.balance}
            </span>
          )}
        </div>

        {sessionStatus === "user" && (
          <Link href="/coupons" className="block rounded-card bg-card border border-line px-4 py-3 text-sm font-semibold text-ink">
            내 쿠폰함 보기
          </Link>
        )}

        {error && (
          <p role="alert" className="rounded-btn bg-bg px-4 py-3 text-sm text-danger">
            {error}
          </p>
        )}
        {data && !data.couponEnabled && (
          <p className="rounded-btn bg-bg px-4 py-3 text-sm text-ink">지금은 쿠폰 발급을 잠시 멈췄어요. 목록은 볼 수 있어요.</p>
        )}

        {shop.isPending ? (
          <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">쿠폰을 불러오는 중이에요</p>
        ) : shop.isError ? (
          <div role="alert" className="rounded-card bg-card border border-line p-8 text-center space-y-4">
            <p className="text-sm text-ink">쿠폰 목록을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.</p>
            <button type="button" onClick={() => void shop.refetch()} className="h-11 px-5 rounded-btn bg-ink text-white text-sm font-extrabold">
              다시 시도
            </button>
          </div>
        ) : data!.campaigns.length === 0 ? (
          <div className="rounded-card bg-card border border-line p-8 text-center space-y-1.5">
            <p className="text-base font-extrabold text-ink">지금 받을 수 있는 쿠폰이 없어요</p>
            <p className="text-sm text-muted">도장을 찍으며 발자국을 모아 두면 새 쿠폰이 열릴 때 바로 받을 수 있어요.</p>
          </div>
        ) : (
          <ul className="space-y-3">
            {data!.campaigns.map((c) => (
              <CouponCard
                key={c.id}
                campaign={c}
                balance={data!.balance}
                busy={claim.isPending || !data!.couponEnabled}
                onClaim={() => startClaim(c)}
              />
            ))}
          </ul>
        )}
      </div>

      <BottomSheet open={progress !== null} onClose={() => setProgress(null)} title={<span className="text-lg font-extrabold text-ink">쿠폰 받기</span>}>
        {progress && <ClaimProgress opId={progress.opId} title={progress.title} onClose={() => setProgress(null)} />}
      </BottomSheet>
    </PageContainer>
  );
}
