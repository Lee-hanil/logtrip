"use client";

import { useState } from "react";
import Link from "next/link";
import { useInfiniteQuery } from "@tanstack/react-query";
import { type AdminVerification, type Page, type VerifyReason, type VerifyStatus } from "@/types";
import { PageContainer } from "@/components/shell/PageContainer";
import { useSession } from "@/hooks/useSession";
import { api } from "@/utils/api";
import { FOOTPRINT_REASON_SHORT, VERIFY_REASON_LABEL } from "@/utils/footprint";
import { getPhotoUrl } from "@/utils/ipfs";

type ReasonFilter = VerifyReason | "none" | "all";
type StatusFilter = VerifyStatus | "all";

const REASON_FILTERS: { value: ReasonFilter; label: string }[] = [
  { value: "all", label: "전체" },
  { value: "none", label: "통과" },
  ...(Object.keys(VERIFY_REASON_LABEL) as VerifyReason[]).map((value) => ({ value, label: VERIFY_REASON_LABEL[value] })),
];

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "전체" },
  { value: "verified", label: "통과" },
  { value: "pending", label: "재검사 중" },
  { value: "rejected", label: "미통과" },
];

const STATUS_LABEL: Record<VerifyStatus, string> = { verified: "통과", pending: "재검사 중", rejected: "미통과" };
const FOOTPRINT_LABEL = { granted: "발자국 지급", pending: "발자국 보류", rejected: "발자국 미지급", none: "발자국 없음" } as const;

function formatScore(value: number | null): string {
  return value === null ? "–" : value.toFixed(3);
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function FilterChips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-semibold text-muted">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
            className={`h-8 px-3 rounded-full border text-xs font-semibold ${
              value === option.value ? "bg-ink border-ink text-white" : "bg-card border-line text-ink"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function PhotoBox({ src, label }: { src: string | null; label: string }) {
  return (
    <figure className="space-y-1">
      <div className="aspect-square rounded-btn bg-bg border border-line overflow-hidden flex items-center justify-center">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- IPFS·TourAPI 이미지를 그대로 lazy 로드
          <img src={src} alt={label} loading="lazy" className="w-full h-full object-cover" />
        ) : (
          <span className="text-xs text-muted">없음</span>
        )}
      </div>
      <figcaption className="text-[11px] text-muted text-center">{label}</figcaption>
    </figure>
  );
}

function VerificationCard({ item }: { item: AdminVerification }) {
  return (
    <article className="rounded-card bg-card border border-line p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-base font-extrabold text-ink truncate">{item.placeName}</p>
          <p className="flex items-center gap-2 text-xs text-muted">
            <span className="truncate">{item.nickname}</span>
            <span className="shrink-0 tabular-nums">{formatDateTime(item.createdAt)}</span>
          </p>
        </div>
        <span
          className={`shrink-0 h-6 px-2 rounded-full text-[11px] font-extrabold flex items-center ${
            item.verifyStatus === "verified" ? "bg-point/10 text-point" : item.verifyStatus === "pending" ? "bg-lemon text-ink" : "bg-bg text-danger"
          }`}
        >
          {item.verifyStatus ? STATUS_LABEL[item.verifyStatus] : "–"}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <PhotoBox src={getPhotoUrl(item.photoCid)} label="체크인 사진" />
        <PhotoBox src={item.referenceImageUrl} label="기준 사진" />
      </div>

      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted">유사도</dt>
        <dd className="text-ink font-semibold tabular-nums text-right">{formatScore(item.similarity)}</dd>
        <dt className="text-muted">화면 의심</dt>
        <dd className="text-ink font-semibold tabular-nums text-right">{formatScore(item.screenScore)}</dd>
        <dt className="text-muted">사유</dt>
        <dd className="text-ink font-semibold text-right">{item.verifyReason ? VERIFY_REASON_LABEL[item.verifyReason] : "없음"}</dd>
        <dt className="text-muted">발자국</dt>
        <dd className="text-ink font-semibold text-right">
          {FOOTPRINT_LABEL[item.footprintStatus]}
          {item.footprintStatus === "none" && item.footprintReason && ` (${FOOTPRINT_REASON_SHORT[item.footprintReason]})`}
        </dd>
        {item.recheckCount > 0 && (
          <>
            <dt className="text-muted">재검사</dt>
            <dd className="text-ink font-semibold tabular-nums text-right">{item.recheckCount}번</dd>
          </>
        )}
        {item.stampOnly && (
          <>
            <dt className="text-muted">선택</dt>
            <dd className="text-ink font-semibold text-right">도장만 받기</dd>
          </>
        )}
      </dl>
    </article>
  );
}

/** 운영자 사진 인증 기록 (보기 전용). 판정은 자동이라 승인·거절 버튼은 없음. 권한은 서버가 확인함 */
export default function AdminVerificationsPage() {
  const { user, status: sessionStatus } = useSession();
  const isAdmin = user?.role === "admin";
  const [reason, setReason] = useState<ReasonFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");

  const query = useInfiniteQuery({
    queryKey: ["admin", "verifications", reason, status],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: "30" });
      if (reason !== "all") params.set("reason", reason);
      if (status !== "all") params.set("status", status);
      if (pageParam) params.set("cursor", String(pageParam));
      return api<Page<AdminVerification>>(`/admin/verifications?${params}`);
    },
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: isAdmin,
    retry: 1,
  });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];

  if (sessionStatus === "loading") {
    return (
      <PageContainer>
        <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">확인하는 중이에요</p>
      </PageContainer>
    );
  }

  if (!isAdmin) {
    return (
      <PageContainer>
        <div className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-base font-extrabold text-ink">운영자만 볼 수 있는 화면이에요</p>
          <Link href="/" className="inline-flex h-12 px-6 items-center rounded-btn bg-ink text-white text-sm font-extrabold">
            지도로 가기
          </Link>
        </div>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <div className="space-y-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold text-ink">사진 인증 기록</h1>
          <p className="text-sm text-muted">판정은 자동이에요. 기준값을 맞출 때 참고하세요.</p>
        </div>

        <section className="rounded-card bg-card border border-line p-4 space-y-3">
          <FilterChips label="결과" options={STATUS_FILTERS} value={status} onChange={setStatus} />
          <FilterChips label="사유" options={REASON_FILTERS} value={reason} onChange={setReason} />
        </section>

        {query.isPending ? (
          <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">기록을 불러오는 중이에요</p>
        ) : query.isError && items.length === 0 ? (
          <div role="alert" className="rounded-card bg-card border border-line p-8 text-center space-y-4">
            <p className="text-sm text-ink">{(query.error as Error).message}</p>
            <button type="button" onClick={() => void query.refetch()} className="h-11 px-5 rounded-btn bg-ink text-white text-sm font-extrabold">
              다시 시도
            </button>
          </div>
        ) : items.length === 0 ? (
          <p className="rounded-card bg-card border border-line p-8 text-center text-sm text-muted">이 조건에 맞는 기록이 없어요.</p>
        ) : (
          <div className="space-y-3">
            {items.map((item) => (
              <VerificationCard key={item.id} item={item} />
            ))}
            {query.hasNextPage && (
              <button
                type="button"
                onClick={() => void query.fetchNextPage()}
                disabled={query.isFetchingNextPage}
                className="w-full h-12 rounded-btn border border-line text-sm font-semibold text-ink disabled:opacity-50"
              >
                {query.isFetchingNextPage ? "불러오는 중" : "더 보기"}
              </button>
            )}
          </div>
        )}
      </div>
    </PageContainer>
  );
}
