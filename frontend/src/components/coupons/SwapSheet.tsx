"use client";

import { useState } from "react";
import { useSwapCoupon, useSwapOptions } from "@/hooks/useCoupons";
import { MERCHANT_CATEGORY_LABEL, SWAP_BLOCKED_TEXT, formatDate } from "@/utils/merchant";

/** 쿠폰 바꾸기: 같은 등급의 다른 가게 쿠폰 고르기 → 확인 → 진행 중(쿠폰 잠금) */
export function SwapSheet({ couponId, title, onDone }: { couponId: number; title: string; onDone: () => void }) {
  const options = useSwapOptions(couponId);
  const swap = useSwapCoupon();
  const [selected, setSelected] = useState<number | null>(null);
  const [key, setKey] = useState<string | null>(null);

  if (options.isPending) return <p className="text-sm text-muted">바꿀 수 있는 쿠폰을 찾는 중이에요</p>;
  if (options.isError || !options.data) return <p role="alert" className="text-sm text-danger">목록을 불러오지 못했어요. 다시 열어 주세요.</p>;
  if (options.data.reason) return <p className="text-sm text-ink leading-relaxed">{SWAP_BLOCKED_TEXT[options.data.reason]}</p>;
  if (options.data.campaigns.length === 0) return <p className="text-sm text-muted">지금 바꿀 수 있는 같은 등급 쿠폰이 없어요.</p>;

  const target = options.data.campaigns.find((c) => c.id === selected) ?? null;
  const confirm = () => {
    if (!target) return;
    // 같은 확인에 대해서는 같은 키 (네트워크 오류 뒤 다시 눌러도 한 번만)
    const idempotencyKey = key ?? crypto.randomUUID();
    setKey(idempotencyKey);
    swap.mutate({ couponId, toCampaignId: target.id, idempotencyKey }, { onSuccess: onDone });
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        {title} 쿠폰을 같은 등급의 다른 쿠폰으로 바꿔요. 발자국은 그대로예요.
      </p>
      <ul className="space-y-2">
        {options.data.campaigns.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => {
                setSelected(c.id);
                setKey(null);
              }}
              aria-pressed={selected === c.id}
              className={`w-full text-left rounded-card border p-3 space-y-1 ${selected === c.id ? "border-point bg-point/5" : "border-line bg-card"}`}
            >
              <p className="text-base font-extrabold text-ink">{c.title}</p>
              <p className="text-sm text-ink">{c.benefit}</p>
              <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                <span className="font-semibold text-ink">{c.merchant.name}</span>
                <span className="h-5 px-2 rounded-full border border-line flex items-center">{MERCHANT_CATEGORY_LABEL[c.merchant.category]}</span>
                <span className="tabular-nums">{c.remaining}개 남음, {formatDate(c.redeemEndsAt)}까지 사용</span>
              </p>
              {/* 버튼 안이라 링크 없이 주소만 (지도 링크는 쿠폰함에서) */}
              <p className="text-xs text-muted break-keep">{c.merchant.address}</p>
            </button>
          </li>
        ))}
      </ul>
      {swap.isError && (
        <p role="alert" className="text-sm text-danger">
          {swap.error instanceof Error ? swap.error.message : "바꾸지 못했어요."}
        </p>
      )}
      <button
        type="button"
        onClick={confirm}
        disabled={!target || swap.isPending}
        className="w-full py-4 rounded-btn bg-point text-white text-base font-extrabold disabled:opacity-40"
      >
        {target ? `${target.title}(으)로 바꾸기` : "바꿀 쿠폰을 골라 주세요"}
      </button>
    </div>
  );
}
