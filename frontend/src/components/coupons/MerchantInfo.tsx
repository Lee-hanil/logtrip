"use client";

import { MapPin, Phone } from "lucide-react";
import { type MerchantPlace } from "@/types";
import { kakaoMapUrl, telHref } from "@/utils/merchant";

/** 쿠폰을 쓰는 가게: 주소, 전화, 카카오맵 링크 (쿠폰샵·쿠폰함·QR 화면 공통) */
export function MerchantInfo({ merchant, className = "" }: { merchant: MerchantPlace; className?: string }) {
  return (
    <div className={`space-y-1.5 text-xs ${className}`}>
      <p className="flex items-start gap-1.5 text-muted leading-relaxed">
        <MapPin className="mt-0.5 w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="break-keep">{merchant.address}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <a
          href={kakaoMapUrl(merchant)}
          target="_blank"
          rel="noopener noreferrer"
          className="h-8 px-3 rounded-full border border-line bg-card font-semibold text-ink inline-flex items-center gap-1"
        >
          <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
          지도에서 보기
        </a>
        <a
          href={telHref(merchant.phone)}
          className="h-8 px-3 rounded-full border border-line bg-card font-semibold text-ink inline-flex items-center gap-1 tabular-nums"
          aria-label={`${merchant.name}에 전화하기 ${merchant.phone}`}
        >
          <Phone className="w-3.5 h-3.5" aria-hidden="true" />
          {merchant.phone}
        </a>
      </div>
    </div>
  );
}
