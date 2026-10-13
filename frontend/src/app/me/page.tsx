"use client";

import Link from "next/link";
import { PageContainer } from "@/components/shell/PageContainer";
import { ROLE_LABEL, useSession } from "@/hooks/useSession";
import { MERCHANT_STATUS_TEXT } from "@/utils/merchant";

const PROVIDER_LABEL = { kakao: "카카오", google: "구글" } as const;

export default function MePage() {
  const { user, status, refetch } = useSession();

  if (status === "loading") {
    return (
      <PageContainer>
        <p className="text-sm font-semibold text-muted">내 정보를 불러오는 중이에요.</p>
      </PageContainer>
    );
  }

  if (status === "error") {
    return (
      <PageContainer className="space-y-3">
        <p className="text-sm text-ink">서버에 연결하지 못했어요. 백엔드가 켜져 있는지 확인하고 다시 시도해 주세요.</p>
        <button type="button" onClick={refetch} className="h-11 px-5 rounded-btn bg-ink text-white text-sm font-extrabold">
          다시 시도
        </button>
      </PageContainer>
    );
  }

  if (!user) {
    return (
      <PageContainer>
        <div className="rounded-sheet bg-card border border-line p-6 space-y-4">
          <p className="text-lg font-extrabold text-ink">로그인하면 내 정보가 보여요</p>
          <Link href="/login" className="block w-full py-4 rounded-btn bg-ink text-white text-center text-base font-extrabold">
            로그인
          </Link>
        </div>
      </PageContainer>
    );
  }

  const merchant = user.merchant;

  return (
    <PageContainer className="space-y-4">
      <section className="rounded-sheet bg-card border border-line p-6 space-y-3">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-extrabold text-ink truncate">{user.nickname}</h1>
          <span
            className={`shrink-0 px-2 py-0.5 rounded-full text-xs font-extrabold ${
              user.role === "admin" ? "bg-ink text-white" : user.role === "merchant" ? "bg-lemon text-ink" : "bg-bg text-ink border border-line"
            }`}
          >
            {ROLE_LABEL[user.role]}
          </span>
        </div>
        <p className="text-sm text-muted">
          {PROVIDER_LABEL[user.provider]}로 로그인했어요{user.email ? ` (${user.email})` : ""}
        </p>
      </section>

      <section className="rounded-card bg-card border border-line p-5 space-y-3">
        <h2 className="text-base font-extrabold text-ink">가게 계정</h2>
        {merchant ? (
          <>
            <p className="text-sm font-semibold text-ink">{merchant.name}</p>
            <p className="text-sm text-ink">{MERCHANT_STATUS_TEXT[merchant.status].title}</p>
            <p className="text-sm text-muted">{MERCHANT_STATUS_TEXT[merchant.status].body}</p>
            {merchant.status === "approved" && (
              <Link href="/merchant/campaigns" className="inline-flex items-center h-11 px-5 rounded-btn bg-ink text-white text-sm font-extrabold">
                내 캠페인
              </Link>
            )}
            {merchant.status === "rejected" && (
              <Link href="/merchant/apply" className="inline-flex items-center h-11 px-5 rounded-btn bg-ink text-white text-sm font-extrabold">
                다시 신청하기
              </Link>
            )}
          </>
        ) : (
          <>
            <p className="text-sm text-muted">가게를 운영하면 여행자에게 쿠폰을 줄 수 있어요.</p>
            <Link href="/merchant/apply" className="inline-flex items-center h-11 px-5 rounded-btn bg-ink text-white text-sm font-extrabold">
              가게 등록 신청
            </Link>
          </>
        )}
      </section>

      {/* 지갑은 서버가 만들어 보관. 주소만 작게 */}
      {user.walletAddress && (
        <p className="px-1 text-[11px] text-muted break-all tabular-nums">내 지갑 주소 {user.walletAddress}</p>
      )}
    </PageContainer>
  );
}
