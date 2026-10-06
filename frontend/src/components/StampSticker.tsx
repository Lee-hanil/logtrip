"use client";

import React from "react";
import { type SpotStamp } from "@/hooks/useMyVisits";
import { PassportStamp } from "@/components/PassportStamp";
import { getRegionColor } from "@/theme/regions";
import { getPhotoUrl } from "@/utils/ipfs";

// 스티커 기울기 -5° ~ +5° (명소별로 고정)
function stickerTilt(locationId: number): number {
  return ((locationId * 37) % 11) - 5;
}

/**
 * 여권의 명소 스티커 한 장: 흰 테두리 + 약한 기울기. 가장 최근 방문의 사진(없으면 지역 연한 색)과 도장을 겹치고,
 * 두 번 이상 방문했으면 레몬 "×N" 배지를 붙입니다.
 */
export function StampSticker({ stamp, onOpen }: { stamp: SpotStamp; onOpen: () => void }) {
  const { location, latest, count } = stamp;
  const color = getRegionColor(location.region);
  const photoUrl = getPhotoUrl(latest.photoIPFS);

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${location.name} 도장${count > 1 ? `, ${count}번 방문` : ""}`}
      className="flex flex-col items-center gap-2 text-center"
    >
      <span className="relative">
        <span
          className="sticker relative block w-[88px] h-[88px] sm:w-[104px] sm:h-[104px] rounded-card overflow-hidden"
          style={{ "--tilt": `${stickerTilt(location.id)}deg`, backgroundColor: color.tint } as React.CSSProperties}
        >
          {photoUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- IPFS 게이트웨이 이미지를 그대로 lazy 로드
            <img src={photoUrl} alt="" loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover" />
          )}
          <span className={`absolute ${photoUrl ? "right-1 bottom-1" : "inset-0 flex items-center justify-center"}`}>
            <PassportStamp
              locationId={location.id}
              locationName={location.name}
              region={location.region}
              timestamp={latest.timestamp}
              size={photoUrl ? 44 : 72}
              onPhoto={Boolean(photoUrl)}
            />
          </span>
        </span>
        {count > 1 && (
          <span className="absolute -top-2 -right-2 z-10 min-w-[28px] h-6 px-1.5 rounded-full bg-lemon border-2 border-white text-xs font-extrabold text-ink tabular-nums flex items-center justify-center shadow-sticker">
            ×{count}
          </span>
        )}
      </span>
      <span className="max-w-[104px] text-xs font-semibold text-ink leading-tight line-clamp-2">{location.name}</span>
    </button>
  );
}

/** 아직 안 간 명소 자리: 지역색 점선 빈칸 + 이름 */
export function EmptyStampSlot({ name, region }: { name: string; region?: string | null }) {
  const color = getRegionColor(region);
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <span
        className="block w-[88px] h-[88px] sm:w-[104px] sm:h-[104px] rounded-card border-2 border-dashed"
        style={{ borderColor: color.fill, backgroundColor: `${color.tint}80` }}
        aria-hidden="true"
      />
      <span className="max-w-[104px] text-xs text-muted leading-tight line-clamp-2">{name}</span>
    </div>
  );
}
