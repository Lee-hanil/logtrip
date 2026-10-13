"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { AdminOnly, StatusTabs } from "@/components/admin/ReviewActions";
import { PageContainer } from "@/components/shell/PageContainer";
import { useAdminRedemptions, useRetryRedemption } from "@/hooks/useCoupons";
import { useSession } from "@/hooks/useSession";
import { BASESCAN_TX } from "@/utils/merchant";

/** 운영자: 쿠폰 소각 확인. 10번 재시도해도 안 됐거나 컨트랙트가 거부한 건(failed)을 다시 시도 */
export default function AdminRedemptionsPage() {
  const { user, status: sessionStatus } = useSession();
  const isAdmin = user?.role === "admin";
  const [tab, setTab] = useState<"failed" | "all">("failed");
  const { data, isPending, isError } = useAdminRedemptions(tab === "all", isAdmin);
  const retry = useRetryRedemption();

  return (
    <PageContainer>
      <AdminOnly isAdmin={isAdmin} loading={sessionStatus === "loading"}>
        <div className="space-y-4">
          <h1 className="text-2xl font-extrabold text-ink">소각 확인</h1>
          <p className="text-sm text-muted">가게에서 이미 사용 처리된 쿠폰이에요. 소각이 실패해도 쿠폰은 사용됨 그대로예요.</p>
          <StatusTabs value={tab} onChange={setTab} options={[{ key: "failed", label: "확인 필요" }, { key: "all", label: "전체" }]} />
          {isPending ? (
            <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">불러오는 중이에요</p>
          ) : isError || !data ? (
            <p role="alert" className="rounded-card bg-card border border-line p-8 text-center text-sm text-ink">목록을 불러오지 못했어요.</p>
          ) : data.redemptions.length === 0 ? (
            <p className="rounded-card bg-card border border-line p-8 text-center text-sm text-muted">확인할 건이 없어요.</p>
          ) : (
            <ul className="space-y-2">
              {data.redemptions.map((r) => (
                <li key={r.id} className="rounded-card bg-card border border-line p-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-base font-extrabold text-ink">{r.campaign.title}</p>
                    <span className="text-xs font-semibold text-muted">{r.status}</span>
                  </div>
                  <p className="text-sm text-muted">
                    {r.campaign.merchant.name}, 쿠폰 {r.couponId}, 시도 {r.attempts}번
                  </p>
                  {r.lastError && <p className="text-xs text-danger break-all">{r.lastError}</p>}
                  {r.txHash && (
                    <a href={BASESCAN_TX(r.txHash)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-muted">
                      트랜잭션 보기
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  )}
                  {r.status === "failed" && (
                    <button
                      type="button"
                      onClick={() => retry.mutate(r.id)}
                      disabled={retry.isPending}
                      className="h-9 px-4 rounded-btn bg-ink text-white text-sm font-extrabold disabled:opacity-40"
                    >
                      다시 시도
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </AdminOnly>
    </PageContainer>
  );
}
