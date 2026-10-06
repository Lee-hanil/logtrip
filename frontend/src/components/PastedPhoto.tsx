"use client";

import { computeDeterministicStamp } from "@/components/PassportStamp";

/**
 * 비자 페이지에 종이 테이프로 붙여놓은 사진.
 * 기울기는 도장과 같은 시드(locationId + timestamp)로 정해져 새로고침해도 같습니다.
 */
export function PastedPhoto({
  src,
  alt,
  locationId,
  timestamp,
  className = "",
}: {
  src: string;
  alt: string;
  locationId: number;
  timestamp: number | bigint;
  className?: string;
}) {
  const { angleDeg } = computeDeterministicStamp(locationId, timestamp);
  // 도장 각도(-14°~+14°)를 사진용으로 -4°~+4°로 줄이고, 도장과 반대 방향으로 기울임
  const tilt = -Math.round((angleDeg / 14) * 4 * 10) / 10 || 2;

  return (
    <figure
      className={`pasted-photo relative shrink-0 ${className}`}
      style={{ transform: `rotate(${tilt}deg)` }}
    >
      <span className="pasted-photo-tape" aria-hidden="true" />
      {/* eslint-disable-next-line @next/next/no-img-element -- IPFS 게이트웨이 이미지는 원본 그대로 lazy 로드 */}
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        className="block w-full h-full object-cover bg-guilloche/30"
      />
    </figure>
  );
}
