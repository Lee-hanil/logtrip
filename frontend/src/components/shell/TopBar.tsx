"use client";

import Link from "next/link";
import { AccountChip } from "@/components/shell/AccountChip";

/**
 * 상단 바: 로고와 계정 칩만 작게. 페이지 이동은 하단 탭바가 맡습니다.
 * (v2 지갑 연결은 여권·혜택·체크인 화면 안의 버튼이 맡고, 3a 단계에서 사라집니다)
 */
export function TopBar() {
  return (
    <header className="sticky top-0 z-40 h-[var(--topbar-h)] bg-card/90 backdrop-blur border-b border-line">
      <div className="h-full px-4 flex items-center justify-between">
        <Link href="/" className="text-lg font-extrabold tracking-tight text-ink">
          LogTrip
        </Link>
        <AccountChip />
      </div>
    </header>
  );
}
