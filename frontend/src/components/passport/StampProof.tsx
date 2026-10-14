"use client";

import { useState } from "react";
import { ChevronDown, ExternalLink, ShieldCheck } from "lucide-react";
import { ApiError } from "@/utils/api";
import { useStampProof, useVerifyStamp } from "@/hooks/useAnchors";
import { type StampProof as Proof } from "@/types";

// 오늘 (KST, YYYY-MM-DD)
function todayKst(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function formatDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${y}년 ${m}월 ${d}일`;
}

// 0x1234…abcd
function shortHash(hash: string): string {
  return hash.length > 14 ? `${hash.slice(0, 8)}…${hash.slice(-6)}` : hash;
}

function statusText(proof: Proof): string {
  switch (proof.status) {
    case "not_yet":
      return proof.date === todayKst() ? "오늘 기록은 내일 0시에 블록체인에 고정돼요" : "곧 블록체인에 고정돼요";
    case "pending":
    case "submitted":
      return "블록체인에 고정하는 중이에요";
    case "failed":
      return "블록체인 고정이 늦어지고 있어요. 운영자가 확인하고 있어요";
    case "not_included":
      return "이 도장은 그날 기록을 미리 고정한 뒤에 찍혀서 증명에 들어가지 않았어요 (개발용 데모)";
    default:
      return "";
  }
}

// 펼치기: 발표용으로 잎 값, 잎 해시, 증명 배열, 루트를 그대로
function ProofDetails({ proof }: { proof: Proof }) {
  if (!proof.leaf || !proof.proof || !proof.root) return null;
  const rows: [string, string][] = [
    ["도장 번호", proof.leaf.fields.stampId],
    ["장소 번호", proof.leaf.fields.placeId],
    ["내 지갑 주소", proof.leaf.fields.wallet],
    ["찍은 시각 (초)", proof.leaf.fields.stampedAt],
    ["사진 CID 해시", proof.leaf.fields.photoCidHash],
  ];
  return (
    <div className="space-y-3 text-xs">
      <dl className="space-y-1.5">
        {rows.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[88px_1fr] gap-2">
            <dt className="text-muted">{label}</dt>
            <dd className="text-ink break-all tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-1">
        <p className="text-muted">잎 해시 ({proof.leaf.types.join(", ")})</p>
        <p className="text-ink break-all tabular-nums">{proof.leaf.hash}</p>
      </div>
      <div className="space-y-1">
        <p className="text-muted">증명 {proof.proof.length}개</p>
        {proof.proof.length === 0 ? (
          <p className="text-ink">그날 도장이 하나라 잎이 곧 루트예요</p>
        ) : (
          <ol className="space-y-1 list-decimal pl-5">
            {proof.proof.map((p, i) => (
              <li key={i} className="text-ink break-all tabular-nums">
                {p}
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="space-y-1">
        <p className="text-muted">루트 (도장 {proof.leafCount}개)</p>
        <p className="text-ink break-all tabular-nums">{proof.root}</p>
      </div>
    </div>
  );
}

/**
 * 여권 도장 기록 카드의 "블록체인 증명". 눌러서 열 때만 증명을 받음.
 * 고정됐으면 날짜·루트·고정 기록 링크와 "검증하기"(서버가 컨트랙트 verify를 부름).
 */
export function StampProof({ stampId }: { stampId: number }) {
  const [open, setOpen] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const { data: proof, isPending, isError, refetch } = useStampProof(stampId, open);
  const verify = useVerifyStamp(stampId);

  return (
    <div className="rounded-btn bg-bg">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-semibold text-ink"
      >
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          블록체인 증명
        </span>
        <ChevronDown className={`w-4 h-4 text-muted ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>

      {open && (
        <div className="px-3 pb-3 space-y-3">
          {isPending ? (
            <p className="text-xs text-muted">증명을 불러오는 중이에요</p>
          ) : isError || !proof ? (
            <div role="alert" className="flex items-center justify-between gap-3 text-xs text-ink">
              <span>증명을 불러오지 못했어요.</span>
              <button type="button" onClick={() => void refetch()} className="shrink-0 font-semibold underline underline-offset-4">
                다시 시도
              </button>
            </div>
          ) : proof.status !== "confirmed" ? (
            <p className="text-xs text-muted leading-relaxed">{statusText(proof)}</p>
          ) : (
            <>
              <dl className="space-y-1 text-xs">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">고정한 날</dt>
                  <dd className="text-ink font-semibold">{formatDay(proof.date)} 기록</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">루트</dt>
                  <dd className="text-ink tabular-nums">{shortHash(proof.root!)}</dd>
                </div>
              </dl>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => verify.mutate()}
                  disabled={verify.isPending}
                  className="h-9 px-4 rounded-btn bg-ink text-white text-sm font-extrabold disabled:opacity-40"
                >
                  {verify.isPending ? "검증하는 중" : "검증하기"}
                </button>
                {proof.txUrl && (
                  <a
                    href={proof.txUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 h-9 px-3 rounded-btn border border-line text-xs font-semibold text-ink"
                  >
                    고정 기록 보기
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                )}
              </div>
              {verify.data && (
                <p role="status" className={`text-sm font-extrabold ${verify.data.verified ? "text-point" : "text-danger"}`}>
                  {verify.data.verified ? "온체인 검증 통과 ✓" : "온체인 검증에 실패했어요. 기록이 고정된 내용과 달라요"}
                </p>
              )}
              {verify.error && (
                <p role="alert" className="text-xs text-danger">
                  {verify.error instanceof ApiError ? verify.error.message : "검증하지 못했어요. 잠시 뒤 다시 눌러 주세요."}
                </p>
              )}
              <button
                type="button"
                onClick={() => setShowDetails((v) => !v)}
                aria-expanded={showDetails}
                className="text-xs font-semibold text-muted underline underline-offset-4"
              >
                {showDetails ? "자세히 접기" : "자세히 보기"}
              </button>
              {showDetails && <ProofDetails proof={proof} />}
            </>
          )}
        </div>
      )}
    </div>
  );
}
