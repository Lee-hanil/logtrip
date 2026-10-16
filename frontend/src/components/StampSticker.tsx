"use client";

import React from "react";
import { type PassportPlace } from "@/types";
import { PassportStamp } from "@/components/PassportStamp";
import { getRegionColor } from "@/theme/regions";
import { getPhotoUrl } from "@/utils/ipfs";

// 스티커 기울기 -5° ~ +5° (장소별로 고정)
function stickerTilt(placeId: number): number {
  return ((placeId * 37) % 11) - 5;
}

/**
 * 여권의 장소 스티커 한 장: 흰 테두리 + 약한 기울기. 가장 최근 사진(없으면 지역 연한 색)과 도장을 겹치고,
 * 두 번 이상 방문했으면 레몬 "×N" 배지를 붙입니다. 지금은 지도에 없는(숨긴) 장소면 이름 아래 작게 표시합니다.
 */
export function StampSticker({ place, region, onOpen }: { place: PassportPlace; region: string; onOpen: () => void }) {
  const color = getRegionColor(region);
  const photoUrl = getPhotoUrl(place.latestPhotoCid);
  const count = place.visits;

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${place.name} 도장${count > 1 ? `, ${count}번 방문` : ""}`}
      className="flex flex-col items-center gap-2 text-center"
    >
      <span className="relative">
        <span
          className="sticker relative block w-[88px] h-[88px] sm:w-[104px] sm:h-[104px] rounded-card overflow-hidden"
          style={{ "--tilt": `${stickerTilt(place.placeId)}deg`, backgroundColor: color.tint } as React.CSSProperties}
        >
          {photoUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- IPFS 게이트웨이 이미지를 그대로 lazy 로드
            <img src={photoUrl} alt="" loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover" />
          )}
          <span className={`absolute ${photoUrl ? "right-1 bottom-1" : "inset-0 flex items-center justify-center"}`}>
            <PassportStamp
              locationId={place.placeId}
              locationName={place.name}
              region={region}
              timestamp={Math.floor(Date.parse(place.lastStampedAt) / 1000)}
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
      <span className="max-w-[104px] text-xs font-semibold text-ink leading-tight line-clamp-2">{place.name}</span>
      {place.hidden && <span className="max-w-[104px] -mt-1 text-[10px] text-muted leading-tight">지금은 지도에 없는 장소</span>}
    </button>
  );
}
