"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { sepolia } from "wagmi/chains";

export function Navbar() {
  const pathname = usePathname();
  const { address, isConnected, chainId } = useAccount();
  const { connectors, connect, isPending: isConnecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: isSwitching } = useSwitchChain();

  const isWrongNetwork = isConnected && chainId !== sepolia.id;

  const formatAddress = (addr: string) => {
    return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
  };

  return (
    <header className="sticky top-0 z-50 bg-cover-navy text-paper border-b border-foil-gold/40">
      {isWrongNetwork && (
        <div className="bg-ink-red text-paper px-4 py-1.5 text-xs border-b border-paper/20">
          <div className="max-w-[780px] mx-auto flex items-center justify-between gap-3">
            <span>지금 연결된 네트워크는 Sepolia가 아닙니다.</span>
            <button
              type="button"
              onClick={() => switchChain({ chainId: sepolia.id })}
              disabled={isSwitching}
              className="px-2.5 py-0.5 bg-paper text-ink-black font-medium text-xs"
            >
              {isSwitching ? "전환 중" : "Sepolia로 전환하기"}
            </button>
          </div>
        </div>
      )}

      <div className="max-w-[780px] mx-auto px-4 h-12 flex items-center justify-between">
        {/* 좌측: 홈(지도) 이동 제호 */}
        <Link href="/" className="font-display text-lg tracking-tight text-foil-gold">
          LogTrip
        </Link>

        {/* 우측: "내 여권"·"혜택" 링크와 지갑 연결 상태만 표시 */}
        <div className="flex items-center gap-4">
          <Link
            href="/benefits"
            className={`text-xs font-semibold pb-0.5 border-b ${
              pathname?.startsWith("/benefits")
                ? "border-foil-gold text-foil-gold"
                : "border-transparent text-paper"
            }`}
          >
            혜택
          </Link>

          <Link
            href="/passport"
            className={`text-xs font-semibold pb-0.5 border-b ${
              pathname === "/passport"
                ? "border-foil-gold text-foil-gold"
                : "border-transparent text-paper"
            }`}
          >
            내 여권
          </Link>

          {isConnected && address ? (
            <button
              type="button"
              onClick={() => disconnect()}
              title="클릭하여 연결 해제"
              className="font-mono text-xs text-paper px-2 py-1 border border-guilloche/50"
            >
              {formatAddress(address)}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => connect({ connector: connectors[0] })}
              disabled={isConnecting}
              className="px-2.5 py-1 bg-foil-gold text-cover-navy text-xs font-bold disabled:opacity-50"
            >
              {isConnecting ? "연결 중" : "지갑 연결하기"}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}