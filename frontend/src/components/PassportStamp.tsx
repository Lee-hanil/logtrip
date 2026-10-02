"use client";

import React from "react";

const INK_COLORS = [
  "#5B3FA8", // ink-violet
  "#C23A2B", // ink-red
  "#1F7A7A", // ink-teal
  "#1B1B1F", // ink-black
] as const;

export interface StampTransform {
  inkColor: string;
  angleDeg: number;
  offsetX: number;
  offsetY: number;
  turbulenceSeed: number;
}

/**
 * locationId와 timestamp를 시드로 결정론적(Deterministic) 도장 속성 계산
 * 새로고침해도 항상 동일한 색상, 각도(-14°~+14°), 위치 오프셋을 반환합니다.
 */
export function computeDeterministicStamp(
  locationId: number | bigint,
  timestamp: number | bigint
): StampTransform {
  const loc = Number(locationId);
  const ts = Number(timestamp);

  // 32비트 정수 해시 결합
  let h = Math.imul(loc ^ 0x9e3779b9, 2654435761) ^ Math.imul(ts, 1597334677);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  const seed = Math.abs(h ^ (h >>> 16));

  const inkColor = INK_COLORS[seed % INK_COLORS.length];
  // -14° ~ +14° 회전각
  const angleDeg = (seed % 29) - 14;
  // 가로 -10px ~ +10px, 세로 -6px ~ +6px 오프셋
  const offsetX = ((seed >> 5) % 21) - 10;
  const offsetY = ((seed >> 10) % 13) - 6;
  const turbulenceSeed = (seed % 97) + 1;

  return {
    inkColor,
    angleDeg,
    offsetX,
    offsetY,
    turbulenceSeed,
  };
}

/**
 * 명소 번호별 중앙 미니 심볼 (외부 이미지 없이 SVG 패스로 직접 그림)
 */
function SpotSymbol({ locationId }: { locationId: number }) {
  switch (locationId) {
    case 1: // 경포해변: 파도와 소나무
      return (
        <path
          d="M48 60 Q54 55 60 60 T72 60 M48 65 Q54 60 60 65 T72 65"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      );
    case 2: // 안목해변 커피거리: 커피잔
      return (
        <g fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M51 56 H66 V63 A6 6 0 0 1 60 69 H57 A6 6 0 0 1 51 63 Z" />
          <path d="M66 58 H69 A2.5 2.5 0 0 1 69 63 H66" />
        </g>
      );
    case 3: // 정동진역: 해돋이와 수평선
      return (
        <g fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M47 65 H73" />
          <path d="M52 65 A8 8 0 0 1 68 65" />
          <path d="M60 53 V50 M50 56 L48 54 M70 56 L72 54" />
        </g>
      );
    case 4: // 오죽헌: 대나무 마디
      return (
        <g fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M57 51 V71 M63 51 V71" />
          <path d="M55 58 H59 M61 62 H65 M57 55 L52 52 M63 59 L68 56" />
        </g>
      );
    case 5: // 강릉 선교장: 기와 지붕선
      return (
        <g fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M46 62 Q60 52 74 62" />
          <path d="M50 62 V69 M70 62 V69 M48 69 H72" />
        </g>
      );
    case 6: // 하슬라아트월드: 조형 기하학 심볼
      return (
        <g fill="none" stroke="currentColor" strokeWidth="1.6">
          <polygon points="60,52 69,67 51,67" />
          <circle cx="60" cy="62" r="2.5" />
        </g>
      );
    default: // 강릉 중앙시장 등: 전통 등불
      return (
        <g fill="none" stroke="currentColor" strokeWidth="1.6">
          <ellipse cx="60" cy="61" rx="7" ry="8" />
          <path d="M56 53 H64 M56 69 H64 M60 53 V69" />
        </g>
      );
  }
}

export function formatStampDate(timestamp: number | bigint): string {
  const date = new Date(Number(timestamp) * 1000);
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}.${mm}.${dd}`;
}

export function PassportStamp({
  locationId,
  locationName,
  timestamp,
  slamAnimation = false,
}: {
  locationId: number;
  locationName: string;
  timestamp: number | bigint;
  slamAnimation?: boolean;
}) {
  const { inkColor, angleDeg, offsetX, offsetY, turbulenceSeed } =
    computeDeterministicStamp(locationId, timestamp);

  const filterId = `stamp-ink-${locationId}-${Number(timestamp)}`;
  const dateStr = formatStampDate(timestamp);
  const cleanName =
    locationName.length > 8 ? locationName.slice(0, 8) : locationName;

  return (
    <div
      style={
        {
          color: inkColor,
          opacity: 0.85,
          mixBlendMode: "multiply",
          transform: `translate(${offsetX}px, ${offsetY}px) rotate(${angleDeg}deg)`,
          "--stamp-rot": `${angleDeg}deg`,
        } as React.CSSProperties
      }
      className={`inline-block select-none pointer-events-none ${
        slamAnimation ? "animate-stamp-slam" : ""
      }`}
    >
      <svg
        viewBox="0 0 120 120"
        className="w-28 h-28 overflow-visible"
        role="img"
        aria-label={`${locationName} ${dateStr} 출입국 도장`}
      >
        <defs>
          <filter id={filterId} x="-10%" y="-10%" width="120%" height="120%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.09"
              numOctaves="3"
              seed={turbulenceSeed}
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="2.4"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>

        <g filter={`url(#${filterId})`}>
          {/* 바깥 이중 원 테두리 */}
          <circle
            cx="60"
            cy="60"
            r="52"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.8"
          />
          <circle
            cx="60"
            cy="60"
            r="47"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
          />

          {/* 안쪽 원 테두리 */}
          <circle
            cx="60"
            cy="60"
            r="26"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.1"
            strokeDasharray="4 2"
          />

          {/* 상단 명소 이름 */}
          <text
            x="60"
            y="29"
            textAnchor="middle"
            fill="currentColor"
            className="font-display text-[13px] tracking-tight"
          >
            {cleanName}
          </text>

          {/* 가운데 명소 심볼 */}
          <SpotSymbol locationId={locationId} />

          {/* 하단 방문 날짜 */}
          <text
            x="60"
            y="98"
            textAnchor="middle"
            fill="currentColor"
            className="font-mono text-[10px] font-semibold tracking-tighter"
          >
            {dateStr}
          </text>
        </g>
      </svg>
    </div>
  );
}