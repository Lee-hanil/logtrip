"use client";

import { useState } from "react";
import { useReview } from "@/hooks/useCoupons";

/** 운영자 승인·거절 (거절은 사유 필수). 서버가 대기 중인 건만 바꾸고, 이미 처리된 건은 409 */
export function ReviewActions({ kind, id, approveLabel = "승인" }: { kind: "merchants" | "campaigns"; id: number; approveLabel?: string }) {
  const review = useReview(kind);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  return (
    <div className="space-y-2">
      {rejecting ? (
        <div className="space-y-2">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={200}
            placeholder="반려 사유 (신청자에게 보여요)"
            className="w-full h-11 px-3 rounded-btn border border-line bg-card text-sm text-ink focus:outline-none focus:border-ink"
          />
          <div className="flex gap-2">
            <button type="button" onClick={() => setRejecting(false)} className="flex-1 h-10 rounded-btn border border-line text-sm font-semibold text-ink">
              취소
            </button>
            <button
              type="button"
              disabled={!note.trim() || review.isPending}
              onClick={() => review.mutate({ id, decision: "reject", note: note.trim() })}
              className="flex-1 h-10 rounded-btn bg-ink text-white text-sm font-extrabold disabled:opacity-40"
            >
              반려하기
            </button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setRejecting(true)}
            disabled={review.isPending}
            className="flex-1 h-10 rounded-btn border border-line text-sm font-semibold text-ink disabled:opacity-40"
          >
            반려
          </button>
          <button
            type="button"
            onClick={() => review.mutate({ id, decision: "approve" })}
            disabled={review.isPending}
            className="flex-1 h-10 rounded-btn bg-point text-white text-sm font-extrabold disabled:opacity-40"
          >
            {approveLabel}
          </button>
        </div>
      )}
      {review.isError && (
        <p role="alert" className="text-xs text-danger">
          {review.error instanceof Error ? review.error.message : "처리하지 못했어요."}
        </p>
      )}
    </div>
  );
}

export function StatusTabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { key: T; label: string }[] }) {
  return (
    <div className="flex gap-1.5" role="tablist">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          role="tab"
          aria-selected={value === o.key}
          onClick={() => onChange(o.key)}
          className={`h-9 px-3.5 rounded-full text-sm font-semibold ${value === o.key ? "bg-ink text-white" : "bg-card border border-line text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function AdminOnly({ children, isAdmin, loading }: { children: React.ReactNode; isAdmin: boolean; loading: boolean }) {
  if (loading) return <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">확인하는 중이에요</p>;
  if (!isAdmin) return <p className="rounded-card bg-card border border-line p-8 text-center text-base font-extrabold text-ink">운영자만 볼 수 있는 화면이에요</p>;
  return <>{children}</>;
}
