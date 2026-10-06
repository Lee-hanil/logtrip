"use client";

import { AlertTriangle } from "lucide-react";
import { useAccount, useSwitchChain } from "wagmi";
import { sepolia } from "wagmi/chains";

/**
 * 잘못된 네트워크 안내. 상단 띠 대신 상단 바 아래 떠 있는 작은 배너로 보여줍니다.
 */
export function NetworkBanner() {
  const { isConnected, chainId } = useAccount();
  const { switchChain, isPending: isSwitching } = useSwitchChain();

  if (!isConnected || chainId === sepolia.id) return null;

  return (
    <div className="sticky top-[var(--topbar-h)] z-30 px-4 pt-2 pointer-events-none">
      <div
        role="alert"
        className="pointer-events-auto mx-auto max-w-page flex items-center gap-3 rounded-btn border border-ink bg-lemon px-3.5 py-2.5 shadow-float"
      >
        <AlertTriangle className="w-4 h-4 shrink-0 text-ink" aria-hidden="true" />
        <p className="flex-1 text-sm text-ink">
          <span className="font-semibold">Sepolia 네트워크가 아니에요.</span>{" "}
          <span className="hidden sm:inline">전환하면 도장을 찍을 수 있어요.</span>
        </p>
        <button
          type="button"
          onClick={() => switchChain({ chainId: sepolia.id })}
          disabled={isSwitching}
          className="shrink-0 h-8 px-3 rounded-full bg-ink text-white text-xs font-semibold disabled:opacity-50"
        >
          {isSwitching ? "전환 중" : "전환하기"}
        </button>
      </div>
    </div>
  );
}
