"use client";

import Link from "next/link";
import { useAccount, useConnect, useDisconnect } from "wagmi";

function formatAddress(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

/**
 * 상단 바: 로고와 지갑 연결 상태 칩만 작게. 페이지 이동은 하단 탭바가 맡습니다.
 */
export function TopBar() {
  const { address, isConnected } = useAccount();
  const { connectors, connect, isPending: isConnecting } = useConnect();
  const { disconnect } = useDisconnect();

  return (
    <header className="sticky top-0 z-40 h-[var(--topbar-h)] bg-card/90 backdrop-blur border-b border-line">
      <div className="h-full px-4 flex items-center justify-between">
        <Link href="/" className="text-lg font-extrabold tracking-tight text-ink">
          LogTrip
        </Link>

        {isConnected && address ? (
          <button
            type="button"
            onClick={() => disconnect()}
            title="눌러서 연결 해제"
            className="flex items-center gap-1.5 h-8 pl-2.5 pr-3 rounded-full border border-line bg-card text-xs font-semibold text-ink tabular-nums"
          >
            <span className="w-2 h-2 rounded-full bg-[#2FBF71]" aria-hidden="true" />
            {formatAddress(address)}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => connect({ connector: connectors[0] })}
            disabled={isConnecting || connectors.length === 0}
            className="h-8 px-3.5 rounded-full bg-ink text-white text-xs font-semibold disabled:opacity-50"
          >
            {isConnecting ? "연결 중" : "지갑 연결"}
          </button>
        )}
      </div>
    </header>
  );
}
