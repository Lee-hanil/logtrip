"use client";

import React from "react";
import { getRegionColor } from "@/theme/regions";

const INK = "#14193A";
const POINT = "#3D5AFE";

// locationId와 timestamp로 만든 32비트 시드 (새로고침해도 같은 잉크와 각도)
function stampSeed(locationId: number | bigint, timestamp: number | bigint): number {
  const loc = Number(locationId);
  const ts = Number(timestamp);
  let h = Math.imul(loc ^ 0x9e3779b9, 2654435761) ^ Math.imul(ts, 1597334677);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return Math.abs(h ^ (h >>> 16));
}

/**
 * 방문 한 번의 도장 잉크: 잉크 네이비, 일렉트릭 블루, 그 명소의 지역색 중 하나 (방문마다 결정론적)
 */
export function getStampInk(
  locationId: number | bigint,
  timestamp: number | bigint,
  region?: string | null
): string {
  const inks = [INK, POINT, getRegionColor(region).fill];
  return inks[stampSeed(locationId, timestamp) % inks.length];
}

// 도장 기울기 -10° ~ +10°
function getStampAngle(locationId: number | bigint, timestamp: number | bigint): number {
  return (stampSeed(locationId, timestamp) % 21) - 10;
}

export function formatStampDate(timestamp: number | bigint): string {
  const date = new Date(Number(timestamp) * 1000);
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}.${mm}.${dd}`;
}

/**
 * 둥근 방문 도장: 이중 링 + 명소 이름 + 별 + 날짜.
 * onPhoto: 사진 위에 붙일 때 흰 원 스티커 바탕을 깔아 잉크가 묻히지 않게 함
 * slamAnimation: 체크인 완료 때 쾅 찍히는 연출 (prefers-reduced-motion이면 꺼짐)
 */
export function PassportStamp({
  locationId,
  locationName,
  region,
  timestamp,
  size = 112,
  onPhoto = false,
  slamAnimation = false,
}: {
  locationId: number;
  locationName: string;
  region?: string | null;
  timestamp: number | bigint;
  size?: number;
  onPhoto?: boolean;
  slamAnimation?: boolean;
}) {
  const ink = getStampInk(locationId, timestamp, region);
  const angle = getStampAngle(locationId, timestamp);
  const filterId = `stamp-ink-${locationId}-${Number(timestamp)}`;
  const dateStr = formatStampDate(timestamp);
  const name = locationName.length > 8 ? locationName.slice(0, 8) : locationName;

  return (
    <div
      style={
        {
          width: size,
          height: size,
          color: ink,
          transform: `rotate(${angle}deg)`,
          "--stamp-rot": `${angle}deg`,
        } as React.CSSProperties
      }
      className={`inline-block shrink-0 select-none pointer-events-none ${
        onPhoto ? "rounded-full bg-white border-4 border-white shadow-sticker" : ""
      } ${slamAnimation ? "animate-stamp-slam" : ""}`}
    >
      <svg viewBox="0 0 120 120" className="w-full h-full overflow-visible" role="img" aria-label={`${locationName} ${dateStr} 도장`}>
        <defs>
          {/* 잉크가 종이에 번진 듯한 아주 약한 거칠기 */}
          <filter id={filterId} x="-10%" y="-10%" width="120%" height="120%">
            <feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves="2" seed={stampSeed(locationId, timestamp) % 97} result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.8" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
        <g filter={`url(#${filterId})`} opacity={0.92}>
          <circle cx="60" cy="60" r="52" fill="none" stroke="currentColor" strokeWidth="3.2" />
          <circle cx="60" cy="60" r="45" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <text x="60" y="38" textAnchor="middle" fill="currentColor" fontSize="13" fontWeight="800" letterSpacing="-0.3">
            {name}
          </text>
          {/* 가운데 별 */}
          <path
            d="M60 47 L63.5 55.5 L72.5 56 L65.5 61.8 L67.8 70.5 L60 65.6 L52.2 70.5 L54.5 61.8 L47.5 56 L56.5 55.5 Z"
            fill="currentColor"
          />
          <text x="60" y="88" textAnchor="middle" fill="currentColor" fontSize="10.5" fontWeight="600" style={{ fontVariantNumeric: "tabular-nums" }}>
            {dateStr}
          </text>
        </g>
      </svg>
    </div>
  );
}
