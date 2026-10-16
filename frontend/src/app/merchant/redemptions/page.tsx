"use client";

import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { PageContainer } from "@/components/shell/PageContainer";
import { useMerchantRedemptions } from "@/hooks/useCoupons";
import { useSession } from "@/hooks/useSession";
import { BASESCAN_TX } from "@/utils/merchant";

const CHAIN_LABEL = { recording: "기록 중", recorded: "기록 완료", needs_check: "확인 중" } as const;

/** 가게: 사용 처리 내역 (손님 정보 없이 쿠폰, 혜택, 시각, 온체인 기록) */
export default function MerchantRedemptionsPage() {
  const { user, status: sessionStatus } = useSession();
  const canUse = user?.merchant?.status === "approved";
  const { data, isPending, isError } = useMerchantRedemptions(canUse);

  return (
    <PageContainer>
      <div className="space-y-4">
        <div className="flex items-end justify-between gap-3">
          <h1 className="text-2xl font-extrabold text-ink">사용 내역</h1>
          {canUse && (
            <Link href="/merchant/scan" className="text-sm font-semibold text-point">
              QR 스캔
            </Link>
          )}
        </div>
        {sessionStatus === "loading" || (canUse && isPending) ? (
          <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">불러오는 중이에요</p>
        ) : !canUse ? (
          <p className="rounded-card bg-card border border-line p-8 text-center text-base font-extrabold text-ink">승인된 가게만 볼 수 있어요</p>
        ) : isError || !data ? (
          <p role="alert" className="rounded-card bg-card border border-line p-8 text-center text-sm text-ink">내역을 불러오지 못했어요.</p>
        ) : data.redemptions.length === 0 ? (
          <p className="rounded-card bg-card border border-line p-8 text-center text-sm text-muted">아직 사용 처리한 쿠폰이 없어요.</p>
        ) : (
          <ul className="space-y-2">
            {data.redemptions.map((r) => (
              <li key={r.couponId} className="rounded-card bg-card border border-line p-4 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-base font-extrabold text-ink">{r.title}</p>
                  <span className="shrink-0 text-xs font-semibold text-muted">{CHAIN_LABEL[r.chain]}</span>
                </div>
                <p className="text-sm text-ink">{r.benefit}</p>
                {r.redeemedAt && <p className="text-xs text-muted tabular-nums">{new Date(r.redeemedAt).toLocaleString("ko-KR")}</p>}
                {r.txHash && (
                  <a href={BASESCAN_TX(r.txHash)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-muted">
                    트랜잭션 보기
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </PageContainer>
  );
}
