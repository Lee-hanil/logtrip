"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { sepolia } from "wagmi/chains";
import { MapPin, BookOpen, Wallet, AlertTriangle, LogOut, CheckCircle2 } from "lucide-react";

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
    <header className="sticky top-0 z-50 bg-white/95 backdrop-blur-md border-b border-sand-200">
      {/* 잘못된 네트워크 경고 배너 */}
      {isWrongNetwork && (
        <div className="bg-amber-500 text-white px-4 py-2 text-sm flex items-center justify-between shadow-inner">
          <div className="flex items-center gap-2 max-w-4xl mx-auto w-full justify-between">
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>LogTrip은 <strong>Ethereum Sepolia</strong> 네트워크 전용 서비스입니다.</span>
            </div>
            <button
              onClick={() => switchChain({ chainId: sepolia.id })}
              disabled={isSwitching}
              className="px-3 py-1 bg-white text-amber-700 rounded-md font-semibold text-xs shadow hover:bg-amber-50 transition"
            >
              {isSwitching ? "전환 중..." : "Sepolia로 전환"}
            </button>
          </div>
        </div>
      )}

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        {/* 로고 & 네비게이션 */}
        <div className="flex items-center gap-8">
          <Link href="/" className="flex items-center gap-2 group">
            <div className="w-10 h-10 rounded-xl bg-ocean-600 flex items-center justify-center text-white shadow-md group-hover:bg-ocean-700 transition">
              <MapPin className="w-6 h-6" />
            </div>
            <div className="flex flex-col">
              <span className="font-bold text-lg text-slate-900 tracking-tight flex items-center gap-1.5">
                LogTrip
                <span className="text-[10px] uppercase font-semibold tracking-wider px-1.5 py-0.5 rounded bg-ocean-100 text-ocean-700">
                  Sepolia
                </span>
              </span>
              <span className="text-xs text-slate-500 font-medium">온체인 강릉 여행 기록</span>
            </div>
          </Link>

          <nav className="hidden md:flex items-center gap-2">
            <Link
              href="/"
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition ${
                pathname === "/"
                  ? "bg-ocean-50 text-ocean-700"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
              }`}
            >
              <MapPin className="w-4 h-4" />
              명소 지도
            </Link>
            <Link
              href="/passport"
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition ${
                pathname === "/passport"
                  ? "bg-ocean-50 text-ocean-700"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
              }`}
            >
              <BookOpen className="w-4 h-4" />
              디지털 여권
            </Link>
          </nav>
        </div>

        {/* 지갑 연결 영역 */}
        <div className="flex items-center gap-3">
          {isConnected && address ? (
            <div className="flex items-center gap-2">
              {/* 네트워크 상태 */}
              <div
                className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
                  isWrongNetwork
                    ? "bg-amber-100 text-amber-800"
                    : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                }`}
              >
                {isWrongNetwork ? (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                    <span>잘못된 네트워크</span>
                  </>
                ) : (
                  <>
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                    <span>Sepolia</span>
                  </>
                )}
              </div>

              {/* 지갑 주소 & 해제 */}
              <div className="flex items-center gap-1.5 bg-slate-100 rounded-lg p-1 pr-2 border border-slate-200">
                <div className="w-6 h-6 rounded-md bg-white flex items-center justify-center text-slate-700 shadow-sm text-xs font-bold">
                  🦊
                </div>
                <span className="text-xs font-mono font-medium text-slate-700">
                  {formatAddress(address)}
                </span>
                <button
                  onClick={() => disconnect()}
                  title="지갑 연결 해제"
                  className="p-1 text-slate-400 hover:text-slate-700 rounded transition ml-1"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={() => connect({ connector: connectors[0] })}
              disabled={isConnecting}
              className="flex items-center gap-2 px-4 py-2 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800 transition shadow-sm active:scale-95 disabled:opacity-50"
            >
              <Wallet className="w-4 h-4" />
              {isConnecting ? "연결 중..." : "MetaMask 연결"}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
