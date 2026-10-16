"use client";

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

/**
 * 지역·시·군·구 뱃지: 레몬 스티커. 이름(title)과 단계는 서버가 정함 (data/badges.json).
 * region은 색 점에 쓰는 시·도 짧은 이름, caption은 위쪽 작은 글씨("첫발", "8곳 완성" 등).
 */
export function MasterBadge({ title, caption, region, tilt = -3 }: { title: string; caption: string; region: string; tilt?: number }) {
  const color = getRegionColor(region);
  return (
    <div
      className="sticker relative w-[124px] rounded-card bg-lemon px-3 py-3 overflow-hidden"
      style={{ "--tilt": `${tilt}deg`, backgroundImage: SHINE } as React.CSSProperties}
    >
      <Sparkle className="absolute top-2 right-2 w-3.5 h-3.5" />
      <Sparkle className="absolute bottom-3 right-6 w-2 h-2" />
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-ink tabular-nums">
        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color.fill }} aria-hidden="true" />
        {caption}
      </span>
      <p className="mt-1 text-base font-extrabold text-ink leading-tight break-keep">{title}</p>
    </div>
  );
}

/** 전국 일주 뱃지: 둥근 레몬 스티커 */
export function NationwideBadge({ title, caption }: { title: string; caption: string }) {
  return (
    <div
      className="sticker relative w-[112px] h-[112px] rounded-full bg-lemon flex flex-col items-center justify-center text-center overflow-hidden"
      style={{ "--tilt": "4deg", backgroundImage: SHINE } as React.CSSProperties}
      aria-label={`${title} 뱃지, ${caption}`}
    >
      <Sparkle className="absolute top-4 right-5 w-4 h-4" />
      <p className="text-lg font-extrabold text-ink leading-none">{title}</p>
      <p className="mt-1 text-[11px] font-semibold text-ink tabular-nums">{caption}</p>
    </div>
  );
}
