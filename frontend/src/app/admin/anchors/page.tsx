"use client";

import { ExternalLink } from "lucide-react";
import { AdminOnly } from "@/components/admin/ReviewActions";
import { PageContainer } from "@/components/shell/PageContainer";
import { useAdminAnchors } from "@/hooks/useAnchors";
import { useSession } from "@/hooks/useSession";
import { type AnchorItem } from "@/types";

const STATUS_LABEL: Record<AnchorItem["status"], string> = {
  pending: "보낼 차례",
  submitted: "확인 중",
  confirmed: "고정됨",
  failed: "확인 필요",
};

const STATUS_CLASS: Record<AnchorItem["status"], string> = {
  pending: "border border-line text-muted",
  submitted: "border border-ink text-ink",
  confirmed: "bg-ink text-white",
  failed: "bg-danger text-white",
};

/** 운영자: 날짜별 도장 머클 루트 고정 기록 (StampAnchor). 매일 KST 0시 10분에 전날 도장을 고정 */
export default function AdminAnchorsPage() {
  const { user, status: sessionStatus } = useSession();
  const isAdmin = user?.role === "admin";
  const { data, isPending, isError, fetchNextPage, hasNextPage, isFetchingNextPage } = useAdminAnchors(isAdmin);
  const items = data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <PageContainer>
      <AdminOnly isAdmin={isAdmin} loading={sessionStatus === "loading"}>
        <div className="space-y-4">
          <h1 className="text-2xl font-extrabold text-ink">도장 고정 기록</h1>
          <p className="text-sm text-muted">매일 0시 10분에 전날 도장을 하나의 루트로 묶어 블록체인에 고정해요. 도장이 없는 날은 건너뛰어요.</p>
          {isPending ? (
            <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">불러오는 중이에요</p>
          ) : isError ? (
            <p role="alert" className="rounded-card bg-card border border-line p-8 text-center text-sm text-ink">목록을 불러오지 못했어요.</p>
          ) : items.length === 0 ? (
            <p className="rounded-card bg-card border border-line p-8 text-center text-sm text-muted">
              아직 고정한 날이 없어요. 도장이 찍힌 다음 날 0시 10분 뒤에 생겨요.
            </p>
          ) : (
            <ul className="space-y-2">
              {items.map((a) => (
                <li key={a.id} className="rounded-card bg-card border border-line p-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-base font-extrabold text-ink tabular-nums">{a.date}</p>
                    <span className={`h-6 px-2 rounded-full text-[11px] font-extrabold flex items-center ${STATUS_CLASS[a.status]}`}>
                      {STATUS_LABEL[a.status]}
                    </span>
                  </div>
                  <p className="text-sm text-muted tabular-nums">
                    도장 {a.leafCount.toLocaleString()}개, 시도 {a.attempts}번
                  </p>
                  <p className="text-xs text-muted break-all tabular-nums">루트 {a.root}</p>
                  {a.lastError && <p className="text-xs text-danger break-all">{a.lastError}</p>}
                  {a.txUrl && (
                    <a href={a.txUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-muted">
                      트랜잭션 보기
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
          {hasNextPage && (
            <button
              type="button"
              onClick={() => void fetchNextPage()}
              disabled={isFetchingNextPage}
              className="w-full py-3 rounded-btn border border-line text-sm font-semibold text-ink disabled:opacity-40"
            >
              {isFetchingNextPage ? "불러오는 중이에요" : "더 보기"}
            </button>
          )}
        </div>
      </AdminOnly>
    </PageContainer>
  );
}
