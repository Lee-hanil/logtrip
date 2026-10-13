"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, XCircle } from "lucide-react";
import { type RedeemResult } from "@/types";
import { QrScanner } from "@/components/coupons/QrScanner";
import { REDEEM_QR_PREFIX } from "@/components/coupons/QrSheet";
import { PageContainer } from "@/components/shell/PageContainer";
import { useMerchantRedeem } from "@/hooks/useCoupons";
import { useSession } from "@/hooks/useSession";

type Outcome = { ok: true; result: RedeemResult } | { ok: false; message: string };

/** 가게: 손님 QR 스캔 → 바로 "사용 완료" (온체인 기록은 뒤에서). 손님 정보는 보이지 않음 */
export default function MerchantScanPage() {
  const { user, status: sessionStatus } = useSession();
  const canUse = user?.merchant?.status === "approved";
  const redeem = useMerchantRedeem();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const lastToken = useRef<string | null>(null);

  const submit = (raw: string) => {
    const token = raw.trim().startsWith(REDEEM_QR_PREFIX) ? raw.trim().slice(REDEEM_QR_PREFIX.length) : raw.trim();
    if (!token || redeem.isPending || outcome) return;
    lastToken.current = token;
    redeem.mutate(token, {
      onSuccess: ({ redeemed }) => setOutcome({ ok: true, result: redeemed }),
      onError: (err) => setOutcome({ ok: false, message: err instanceof Error ? err.message : "사용 처리하지 못했어요." }),
    });
  };

  if (sessionStatus === "loading") {
    return (
      <PageContainer>
        <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">확인하는 중이에요</p>
      </PageContainer>
    );
  }
  if (!canUse) {
    return (
      <PageContainer>
        <div className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-base font-extrabold text-ink">승인된 가게만 쿠폰을 스캔할 수 있어요</p>
          <Link href="/merchant/apply" className="inline-flex h-12 px-6 items-center rounded-btn bg-ink text-white text-sm font-extrabold">
            가게 등록 신청
          </Link>
        </div>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <div className="space-y-4">
        <div className="flex items-end justify-between gap-3">
          <h1 className="text-2xl font-extrabold text-ink">QR 스캔</h1>
          <Link href="/merchant/redemptions" className="text-sm font-semibold text-point">
            사용 내역
          </Link>
        </div>

        {outcome ? (
          <div className={`rounded-sheet border p-8 text-center space-y-4 ${outcome.ok ? "bg-card border-point" : "bg-card border-line"}`} aria-live="assertive">
            {outcome.ok ? (
              <>
                <CheckCircle2 className="mx-auto w-20 h-20 text-point" aria-hidden="true" />
                <p className="text-3xl font-extrabold text-ink">사용 완료</p>
                <div className="space-y-1">
                  <p className="text-lg font-extrabold text-ink">{outcome.result.title}</p>
                  <p className="text-base text-ink">{outcome.result.benefit}</p>
                  <p className="text-sm text-muted tabular-nums">{new Date(outcome.result.redeemedAt).toLocaleTimeString("ko-KR")}</p>
                </div>
              </>
            ) : (
              <>
                <XCircle className="mx-auto w-16 h-16 text-danger" aria-hidden="true" />
                <p className="text-lg font-extrabold text-ink">사용할 수 없어요</p>
                <p className="text-sm text-ink leading-relaxed">{outcome.message}</p>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setOutcome(null);
                setManual("");
              }}
              className="w-full py-4 rounded-btn bg-ink text-white text-base font-extrabold"
            >
              다음 손님
            </button>
          </div>
        ) : (
          <>
            {cameraError ? (
              <p className="rounded-card bg-card border border-line p-6 text-sm text-ink">{cameraError}</p>
            ) : (
              <QrScanner paused={redeem.isPending || outcome !== null} onDetect={submit} onError={setCameraError} />
            )}
            {redeem.isPending && <p className="text-center text-sm font-semibold text-ink">확인하는 중이에요</p>}
          </>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit(manual);
          }}
          className="rounded-card bg-card border border-line p-4 space-y-2"
        >
          <label htmlFor="manual-token" className="block text-sm font-semibold text-ink">
            카메라가 안 될 때 직접 입력
          </label>
          <div className="flex gap-2">
            <input
              id="manual-token"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="손님 화면의 코드"
              autoComplete="off"
              className="flex-1 min-w-0 h-11 px-3 rounded-btn border border-line bg-card text-sm text-ink font-mono focus:outline-none focus:border-ink"
            />
            <button type="submit" disabled={!manual.trim() || redeem.isPending || outcome !== null} className="h-11 px-4 rounded-btn bg-ink text-white text-sm font-extrabold disabled:opacity-40">
              확인
            </button>
          </div>
        </form>
      </div>
    </PageContainer>
  );
}
