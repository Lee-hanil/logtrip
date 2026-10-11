"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAccount, useDisconnect } from "wagmi";
import { ConnectWalletButton } from "@/components/shell/ConnectWalletButton";

function formatAddress(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

/**
 * 지갑 칩: 눌러도 바로 끊지 않고 메뉴를 열어 "연결 끊기"를 따로 누르게 합니다.
 */
function WalletMenu({ address }: { address: string }) {
  const { disconnect } = useDisconnect();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // 바깥을 누르거나 Esc를 누르면 닫힘
  useEffect(() => {
    if (!open) return;
    const handlePointer = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-1.5 h-8 pl-2.5 pr-3 rounded-full border border-line bg-card text-xs font-semibold text-ink tabular-nums"
      >
        <span className="w-2 h-2 rounded-full bg-[#2FBF71]" aria-hidden="true" />
        {formatAddress(address)}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-2 w-[220px] rounded-card bg-card border border-line shadow-float p-3 space-y-2"
        >
          <p className="text-xs text-muted">연결된 지갑</p>
          <p className="text-xs font-semibold text-ink tabular-nums break-all">{address}</p>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              disconnect();
            }}
            className="w-full h-10 rounded-btn border border-line text-sm font-semibold text-danger"
          >
            연결 끊기
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * 상단 바: 로고와 지갑 연결 상태 칩만 작게. 페이지 이동은 하단 탭바가 맡습니다.
 */
export function TopBar() {
  const { address, isConnected } = useAccount();

  return (
    <header className="sticky top-0 z-40 h-[var(--topbar-h)] bg-card/90 backdrop-blur border-b border-line">
      <div className="h-full px-4 flex items-center justify-between">
        <Link href="/" className="text-lg font-extrabold tracking-tight text-ink">
          LogTrip
        </Link>

        {isConnected && address ? <WalletMenu address={address} /> : <ConnectWalletButton variant="chip" />}
      </div>
    </header>
  );
}
