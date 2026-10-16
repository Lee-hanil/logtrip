"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { CheckCircle2 } from "lucide-react";
import { type MerchantPlace } from "@/types";
import { MerchantInfo } from "@/components/coupons/MerchantInfo";
import { useCouponStatus, useRedeemToken } from "@/hooks/useCoupons";

// QR 내용: 가게 스캔 화면이 앞의 접두어를 떼고 토큰만 보냄
export const REDEEM_QR_PREFIX = "logtrip:redeem:";

/**
 * 쿠폰 쓰기: 1분짜리 일회용 QR + 남은 시간. 만료되면 "새로 받기", 가게가 스캔하면 "사용 완료".
 * 새로 받을 때마다 이전 QR은 서버에서 무효가 됨.
 */
export function QrSheet({
  couponId,
  title,
  benefit,
  merchant,
  onUsed,
}: {
  couponId: number;
  title: string;
  benefit: string;
  merchant: MerchantPlace;
  onUsed: () => void;
}) {
  const issue = useRedeemToken();
  const [qr, setQr] = useState<{ dataUrl: string; token: string; expiresAt: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const status = useCouponStatus(couponId, true);
  const used = status.data?.status === "redeemed";

  const refresh = () => {
    issue.mutate(couponId, {
      onSuccess: async ({ token, expiresAt }) => {
        const dataUrl = await QRCode.toDataURL(`${REDEEM_QR_PREFIX}${token}`, { width: 280, margin: 1, errorCorrectionLevel: "M" });
        setQr({ dataUrl, token, expiresAt: Date.parse(expiresAt) });
      },
    });
  };

  // 열자마자 하나 받기
  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [couponId]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (used) onUsed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [used]);

  const left = qr ? Math.max(0, Math.ceil((qr.expiresAt - now) / 1000)) : 0;
  const expired = qr !== null && left === 0;

  if (used) {
    return (
      <div className="space-y-4 text-center" aria-live="polite">
        <CheckCircle2 className="mx-auto w-16 h-16 text-point" aria-hidden="true" />
        <p className="text-xl font-extrabold text-ink">사용 완료</p>
        <p className="text-sm text-muted">
          {title}: {benefit}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-center">
      <p className="text-sm text-ink leading-relaxed">
        <span className="font-semibold">{merchant.name}</span>에 이 QR을 보여 주세요. 가게에서 스캔하면 바로 사용돼요.
      </p>
      <div className="mx-auto w-[280px] h-[280px] rounded-card border border-line bg-white flex items-center justify-center overflow-hidden">
        {qr && !expired ? (
          // eslint-disable-next-line @next/next/no-img-element -- 화면에서 만든 QR 이미지
          <img src={qr.dataUrl} alt="쿠폰 사용 QR" width={280} height={280} />
        ) : (
          <p className="px-6 text-sm text-muted">{issue.isPending ? "QR을 만드는 중이에요" : expired ? "QR 유효 시간이 지났어요" : ""}</p>
        )}
      </div>
      {issue.isError && (
        <p role="alert" className="text-sm text-danger">
          {issue.error instanceof Error ? issue.error.message : "QR을 받지 못했어요."}
        </p>
      )}
      {qr && !expired && <p className="text-sm font-semibold text-ink tabular-nums">{left}초 남았어요</p>}
      {(expired || issue.isError) && (
        <button type="button" onClick={refresh} disabled={issue.isPending} className="w-full py-4 rounded-btn bg-point text-white text-base font-extrabold disabled:opacity-40">
          새로 받기
        </button>
      )}
      {qr && !expired && (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer">가게 카메라가 안 될 때</summary>
          <p className="mt-2 break-all font-mono select-all text-ink">{qr.token}</p>
        </details>
      )}
      <MerchantInfo merchant={merchant} className="pt-3 border-t border-line text-left" />
    </div>
  );
}
