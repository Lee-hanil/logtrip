"use client";

import { ShieldCheck } from "lucide-react";
import { getRegionColor } from "@/theme/regions";

// 정적인 반짝임: 왼쪽 위 하이라이트 + 작은 별 두 개 (움직임 없음)
const SHINE = "linear-gradient(135deg, rgba(255,255,255,0.85) 0%, rgba(255,255,255,0) 42%, rgba(255,255,255,0) 70%, rgba(255,255,255,0.45) 100%)";

function Sparkle({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M12 0 L14.5 9.5 L24 12 L14.5 14.5 L12 24 L9.5 14.5 L0 12 L9.5 9.5 Z" fill="#FFFFFF" />
    </svg>
  );
}

/** 지역 마스터 뱃지: 그 지역 명소를 모두 모으면 붙는 레몬 스티커 (컨트랙트 isRegionMaster로 확인한 것만) */
export function MasterBadge({ region, total }: { region: string; total: number }) {
  const color = getRegionColor(region);
  return (
    <div
      className="sticker relative w-[124px] rounded-card bg-lemon px-3 py-3 overflow-hidden"
      style={{ "--tilt": "-3deg", backgroundImage: SHINE } as React.CSSProperties}
    >
      <Sparkle className="absolute top-2 right-2 w-3.5 h-3.5" />
      <Sparkle className="absolute bottom-3 right-6 w-2 h-2" />
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-ink">
        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color.fill }} aria-hidden="true" />
        {total}곳 완성
      </span>
      <p className="mt-1 text-base font-extrabold text-ink leading-tight">{region} 마스터</p>
      <p className="mt-1.5 inline-flex items-center gap-0.5 text-[10px] font-semibold text-ink/70">
        <ShieldCheck className="w-3 h-3" aria-hidden="true" />
        블록체인에서 확인됨
      </p>
    </div>
  );
}

/** 전국 일주 뱃지: 마스터 뱃지를 정해진 수만큼 모으면 붙는 둥근 레몬 스티커 */
export function NationwideBadge({ completedCount }: { completedCount: number }) {
  return (
    <div
      className="sticker relative w-[112px] h-[112px] rounded-full bg-lemon flex flex-col items-center justify-center text-center overflow-hidden"
      style={{ "--tilt": "4deg", backgroundImage: SHINE } as React.CSSProperties}
      aria-label={`전국 일주 뱃지, ${completedCount}개 지역 완성`}
    >
      <Sparkle className="absolute top-4 right-5 w-4 h-4" />
      <p className="text-lg font-extrabold text-ink leading-none">전국 일주</p>
      <p className="mt-1 text-[11px] font-semibold text-ink tabular-nums">{completedCount}개 지역 완성</p>
    </div>
  );
}
