"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { type CampaignStatus } from "@/types";
import { AdminOnly, ReviewActions, StatusTabs } from "@/components/admin/ReviewActions";
import { PageContainer } from "@/components/shell/PageContainer";
import { useAdminCampaigns, useReview } from "@/hooks/useCoupons";
import { useSession } from "@/hooks/useSession";
import { BASESCAN_TX, CHAIN_STATUS_LABEL, TIER_LABEL, formatDate } from "@/utils/merchant";

const TABS: { key: CampaignStatus; label: string }[] = [
  { key: "pending", label: "대기" },
  { key: "approved", label: "승인" },
  { key: "rejected", label: "반려" },
];

function RetryChain({ id }: { id: number }) {
  const review = useReview("campaigns");
  return (
    <button
      type="button"
      onClick={() => review.mutate({ id, decision: "approve" })}
      disabled={review.isPending}
      className="h-9 px-4 rounded-btn bg-ink text-white text-sm font-extrabold disabled:opacity-40"
    >
      온체인 등록 다시 시도
    </button>
  );
}

/** 운영자: 캠페인 승인 → 서버가 MINTER 키로 컨트랙트에 캠페인을 만들고, 끝나면 쿠폰샵에 열림 */
export default function AdminCampaignsPage() {
  const { user, status: sessionStatus } = useSession();
  const isAdmin = user?.role === "admin";
  const [tab, setTab] = useState<CampaignStatus>("pending");
  const { data, isPending, isError } = useAdminCampaigns(tab, isAdmin);

  return (
    <PageContainer>
      <AdminOnly isAdmin={isAdmin} loading={sessionStatus === "loading"}>
        <div className="space-y-4">
          <h1 className="text-2xl font-extrabold text-ink">캠페인 승인</h1>
          <StatusTabs value={tab} onChange={setTab} options={TABS} />
          {isPending ? (
            <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">불러오는 중이에요</p>
          ) : isError || !data ? (
            <p role="alert" className="rounded-card bg-card border border-line p-8 text-center text-sm text-ink">목록을 불러오지 못했어요.</p>
          ) : data.campaigns.length === 0 ? (
            <p className="rounded-card bg-card border border-line p-8 text-center text-sm text-muted">이 상태의 캠페인이 없어요.</p>
          ) : (
            <ul className="space-y-3">
              {data.campaigns.map((c) => (
                <li key={c.id} className="rounded-card bg-card border border-line p-4 space-y-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="h-5 px-2 rounded-full bg-bg text-xs font-semibold text-ink flex items-center">{TIER_LABEL[c.tier]}</span>
                      {c.status === "approved" && <span className="text-xs font-extrabold text-ink">{CHAIN_STATUS_LABEL[c.chainStatus]}</span>}
                    </div>
                    <p className="text-base font-extrabold text-ink">{c.title}</p>
                    <p className="text-sm text-ink">{c.benefit}</p>
                    <p className="text-sm text-muted">{c.merchant.name}</p>
                    <p className="text-xs text-muted tabular-nums">
                      발자국 {c.footprintCost}, 수량 {c.totalSupply} (받음 {c.claimed})
                      {c.condition ? `, 조건: 지역 ${c.condition.regionCode} 마스터` : ""}
                    </p>
                    <p className="text-xs text-muted">
                      {formatDate(c.startsAt)}~{formatDate(c.endsAt)} 받기, {formatDate(c.redeemEndsAt)}까지 사용
                    </p>
                    {c.tokenId && <p className="text-xs text-muted tabular-nums">토큰 ID {c.tokenId}</p>}
                    {c.chainError && <p className="text-xs text-danger">등록 오류: {c.chainError}</p>}
                    {c.reviewNote && <p className="text-sm text-danger">반려 사유: {c.reviewNote}</p>}
                    {c.createTxHash && (
                      <a
                        href={BASESCAN_TX(c.createTxHash)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-muted"
                      >
                        등록 트랜잭션
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                  {c.status === "pending" && <ReviewActions kind="campaigns" id={c.id} approveLabel="승인하고 등록" />}
                  {c.status === "approved" && c.chainStatus === "failed" && <RetryChain id={c.id} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      </AdminOnly>
    </PageContainer>
  );
}
