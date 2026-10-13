"use client";

import Link from "next/link";
import { Ticket } from "lucide-react";
import { PageContainer } from "@/components/shell/PageContainer";

/** 혜택 탭: 발자국으로 받는 쿠폰은 5단계에서 열림 */
export default function BenefitsPage() {
  return (
    <PageContainer>
      <div className="space-y-5">
        <h1 className="text-2xl font-extrabold text-ink">혜택</h1>
        <div className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <span
            className="sticker mx-auto w-20 h-20 rounded-full bg-lemon flex items-center justify-center"
            style={{ "--tilt": "-6deg" } as React.CSSProperties}
            aria-hidden="true"
          >
            <Ticket className="w-9 h-9 text-ink" />
          </span>
          <div className="space-y-1.5">
            <p className="text-base font-extrabold text-ink">쿠폰을 준비하고 있어요</p>
            <p className="text-sm text-muted leading-relaxed">
              곧 모은 발자국으로 가게 쿠폰을 받을 수 있어요. 지금은 도장을 찍으며 발자국을 모아 두세요.
            </p>
          </div>
          <Link href="/" className="inline-flex h-12 px-6 items-center rounded-btn bg-point text-white text-sm font-extrabold">
            지도에서 장소 찾기
          </Link>
        </div>
      </div>
    </PageContainer>
  );
}
