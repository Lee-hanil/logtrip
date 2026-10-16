"use client";

import { useState } from "react";
import { type MerchantStatus } from "@/types";
import { AdminOnly, ReviewActions, StatusTabs } from "@/components/admin/ReviewActions";
import { PageContainer } from "@/components/shell/PageContainer";
import { useAdminMerchants } from "@/hooks/useCoupons";
import { useSession } from "@/hooks/useSession";
import { MERCHANT_CATEGORY_LABEL, formatDate } from "@/utils/merchant";

const TABS: { key: MerchantStatus; label: string }[] = [
  { key: "pending", label: "대기" },
  { key: "approved", label: "승인" },
  { key: "rejected", label: "반려" },
];

/** 운영자: 가게 등록 신청 승인·반려. 승인하면 신청자가 바로 가게 계정이 됨 (권한은 서버가 확인) */
export default function AdminMerchantsPage() {
  const { user, status: sessionStatus } = useSession();
  const isAdmin = user?.role === "admin";
  const [tab, setTab] = useState<MerchantStatus>("pending");
  const { data, isPending, isError } = useAdminMerchants(tab, isAdmin);

  return (
    <PageContainer>
      <AdminOnly isAdmin={isAdmin} loading={sessionStatus === "loading"}>
        <div className="space-y-4">
          <h1 className="text-2xl font-extrabold text-ink">가게 승인</h1>
          <StatusTabs value={tab} onChange={setTab} options={TABS} />
          {isPending ? (
            <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">불러오는 중이에요</p>
          ) : isError || !data ? (
            <p role="alert" className="rounded-card bg-card border border-line p-8 text-center text-sm text-ink">목록을 불러오지 못했어요.</p>
          ) : data.merchants.length === 0 ? (
            <p className="rounded-card bg-card border border-line p-8 text-center text-sm text-muted">이 상태의 신청이 없어요.</p>
          ) : (
            <ul className="space-y-3">
              {data.merchants.map((m) => (
                <li key={m.id} className="rounded-card bg-card border border-line p-4 space-y-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span className="h-5 px-2 rounded-full bg-bg text-xs font-semibold text-ink flex items-center">{MERCHANT_CATEGORY_LABEL[m.category]}</span>
                      <span className="text-xs text-muted">{formatDate(m.createdAt)} 신청</span>
                    </div>
                    <p className="text-base font-extrabold text-ink">{m.name}</p>
                    <p className="text-sm text-ink">{m.address}</p>
                    <p className="text-sm text-muted tabular-nums">{m.phone}</p>
                    <p className="text-xs text-muted">신청한 사람: {m.owner.nickname}</p>
                    {m.reviewNote && <p className="text-sm text-danger">반려 사유: {m.reviewNote}</p>}
                  </div>
                  {m.status === "pending" && <ReviewActions kind="merchants" id={m.id} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      </AdminOnly>
    </PageContainer>
  );
}
