"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useAccount, useConnect, useReadContract } from "wagmi";
import { type LocationItem, type Visit } from "@/types";
import { TRAVEL_LOG_ADDRESS, TRAVEL_LOG_ABI } from "@/config/contract";
import { PassportStamp, computeDeterministicStamp } from "@/components/PassportStamp";
import { PastedPhoto } from "@/components/PastedPhoto";
import { LocationsStatus } from "@/components/LocationsStatus";
import { useLocations } from "@/hooks/useLocations";
import { getPhotoUrl } from "@/utils/ipfs";
import { getLocationName } from "@/utils/locationName";

const MASTER_TARGET = 3;

function formatShortAddress(addr: string): string {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function formatKoreanDate(timestamp: bigint): string {
  const date = new Date(Number(timestamp) * 1000);
  return date.toLocaleDateString("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/**
 * 여권 하단 기계판독영역(MRZ) 2줄 생성 (영문 대문자, 숫자, < 기호만 사용)
 * 지갑 주소 일부와 총 방문 횟수, 방문 명소 수를 인코딩합니다.
 */
function buildMrzLines(
  address: string | undefined,
  totalVisits: number,
  uniqueCount: number
): [string, string] {
  const cleanAddr = (address || "00000000000000000000")
    .replace(/^0x/i, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

  const holderPart = cleanAddr.slice(0, 18);
  const tailPart = cleanAddr.slice(-8);
  const vStr = String(totalVisits).padStart(3, "0");
  const uStr = String(uniqueCount).padStart(2, "0");

  const line1 = `P<KORLOGTRIP<<GANGNEUNG<${holderPart}<<<<<<<<<<<<<<<<<<<<`.slice(0, 44);
  const line2 = `SEPOLIA11155111<${vStr}VISITS<${uStr}SPOTS<${tailPart}<<<<<<<<<<`.slice(0, 44);

  return [line1, line2];
}

/**
 * 표지 중앙의 금박 지구본 라인 SVG
 */
function GlobeLineSvg() {
  return (
    <svg
      viewBox="0 0 120 120"
      className="w-24 h-24 text-foil-gold mx-auto"
      aria-hidden="true"
    >
      {/* 외곽 이중 금박 링 */}
      <circle cx="60" cy="60" r="52" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle
        cx="60"
        cy="60"
        r="47"
        fill="none"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeDasharray="3 2"
      />
      {/* 지구본 본체 */}
      <circle cx="60" cy="60" r="36" fill="none" stroke="currentColor" strokeWidth="1.4" />
      {/* 경도선 (세로 타원) */}
      <ellipse cx="60" cy="60" rx="18" ry="36" fill="none" stroke="currentColor" strokeWidth="1" />
      <line x1="60" y1="24" x2="60" y2="96" stroke="currentColor" strokeWidth="1" />
      {/* 위도선 (가로선 및 곡선) */}
      <line x1="24" y1="60" x2="96" y2="60" stroke="currentColor" strokeWidth="1" />
      <path
        d="M29 43 Q60 50 91 43"
        fill="none"
        stroke="currentColor"
        strokeWidth="1"
      />
      <path
        d="M29 77 Q60 70 91 77"
        fill="none"
        stroke="currentColor"
        strokeWidth="1"
      />
    </svg>
  );
}

/**
 * 회녹색 종이(#E3EAE6) 위에 깔리는 가는 물결 무늬(Guilloche Wave) SVG 패턴 배경
 */
function GuillocheWaveBackground() {
  return (
    <svg
      className="pointer-events-none absolute inset-0 w-full h-full"
      aria-hidden="true"
    >
      <defs>
        <pattern
          id="passport-wave-pattern"
          x="0"
          y="0"
          width="120"
          height="28"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M 0 7 Q 30 0, 60 7 T 120 7"
            fill="none"
            stroke="#9DB8B0"
            strokeWidth="0.65"
            strokeOpacity="0.55"
          />
          <path
            d="M 0 14 Q 30 21, 60 14 T 120 14"
            fill="none"
            stroke="#9DB8B0"
            strokeWidth="0.55"
            strokeOpacity="0.4"
          />
          <path
            d="M 0 21 Q 30 14, 60 21 T 120 21"
            fill="none"
            stroke="#9DB8B0"
            strokeWidth="0.65"
            strokeOpacity="0.55"
          />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#passport-wave-pattern)" />
    </svg>
  );
}

export default function PassportPage() {
  const { address, isConnected } = useAccount();
  const { connectors, connect, isPending: isConnecting } = useConnect();

  // 여권 표지 열림 상태: "closed" (초기 표지 표시) -> "opening" (탭 시 1회 열림 모션) -> "opened" (내지 표시)
  const [coverState, setCoverState] = useState<"closed" | "opening" | "opened">("closed");
  const {
    locations,
    isLoading: loadingLocations,
    isError: locationsError,
    isRetrying: retryingLocations,
    retry: retryLocations,
  } = useLocations();

  const locationMap = useMemo(() => {
    const map = new Map<number, LocationItem>();
    locations.forEach((loc) => map.set(loc.id, loc));
    return map;
  }, [locations]);

  // 컨트랙트 getVisits(user) 조회
  const {
    data: rawVisits,
    isLoading,
    isError,
    refetch,
  } = useReadContract({
    address: TRAVEL_LOG_ADDRESS,
    abi: TRAVEL_LOG_ABI,
    functionName: "getVisits",
    args: address ? [address] : undefined,
    query: {
      enabled: Boolean(isConnected && address),
    },
  });

  // 실제 방문 순서 번호(visitOrder: 1부터 시작)를 매긴 뒤 최신 기록이 먼저 오도록 정렬
  const orderedVisits = useMemo(() => {
    const list = (rawVisits as Visit[] | undefined) ?? [];
    const chronological = [...list]
      .sort((a, b) => Number(a.timestamp) - Number(b.timestamp))
      .map((visit, index) => ({
        ...visit,
        visitOrder: index + 1,
      }));
    return chronological.reverse();
  }, [rawVisits]);

  const totalVisits = orderedVisits.length;

  // 방문한 서로 다른 명소 수 계산
  const uniqueSpotCount: number = useMemo(() => {
    const set = new Set<number>();
    orderedVisits.forEach((v) => set.add(Number(v.locationId)));
    return set.size;
  }, [orderedVisits]);

  const isMaster = uniqueSpotCount >= MASTER_TARGET;
  const remainingForMaster = Math.max(0, MASTER_TARGET - uniqueSpotCount);
  const [mrz1, mrz2] = buildMrzLines(address, totalVisits, uniqueSpotCount);

  // 표지 탭 핸들러 (prefers-reduced-motion이면 모션 없이 즉시 열림)
  const handleOpenCover = () => {
    if (coverState !== "closed") return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      setCoverState("opened");
      return;
    }
    setCoverState("opening");
  };

  return (
    <div className="flex-1 py-6 px-3 sm:px-6">
      <div className="relative max-w-[760px] mx-auto">
        {/* 1. 네이비 여권 표지 (진입 시 보이고, 탭하면 한 번 열리면서 내지가 나타남) */}
        {coverState !== "opened" && (
          <div
            role="button"
            tabIndex={0}
            onClick={handleOpenCover}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleOpenCover();
              }
            }}
            onAnimationEnd={() => setCoverState("opened")}
            className={`cursor-pointer select-none bg-cover-navy text-foil-gold border-2 border-foil-gold p-8 sm:p-14 min-h-[540px] flex flex-col items-center justify-between text-center ${
              coverState === "opening"
                ? " fixed sm:absolute inset-0 z-30 animate-cover-open"
                : "relative z-20"
            }`}
          >
            {/* 표지 안쪽 금박 테두리 프레임 */}
            <div className="w-full flex-1 border border-foil-gold/60 p-6 sm:p-10 flex flex-col items-center justify-between">
              {/* 상단 금박 제목 */}
              <div className="space-y-1.5 pt-2">
                <p className="font-display text-4xl sm:text-5xl tracking-tight text-foil-gold">
                  PASSPORT
                </p>
                <p className="font-mono text-sm tracking-widest text-foil-gold/90">
                  LogTrip
                </p>
              </div>

              {/* 중앙 작은 지구본 라인 SVG */}
              <div className="my-8">
                <GlobeLineSvg />
              </div>

              {/* 하단 안내 문구 */}
              <div className="space-y-2 pb-2">
                <div className="w-16 h-[1px] bg-foil-gold/50 mx-auto" />
                <p className="text-xs text-foil-gold/90">
                  표지를 눌러 여권을 펼치세요
                </p>
              </div>
            </div>
          </div>
        )}

        {/* 2. 여권 내지 (표지를 탭해 열면 나타나는 본문) */}
        {coverState !== "closed" && (
          <div className="relative border-2 border-cover-navy bg-paper overflow-hidden">
            {/* 회녹색 종이 위 가는 물결 무늬(Guilloche) SVG 배경 */}
            <GuillocheWaveBackground />

            <div className="relative z-10">
              {/* 상단 정보면 (신원정보 페이지) */}
              <section className="p-5 sm:p-7 border-b-2 border-cover-navy bg-paper/85">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-6">
                  {/* 좌측: 여권 제호 및 지갑 주소/방문 통계 */}
                  <div className="space-y-4 flex-1">
                    <div>
                      <h1 className="font-display text-2xl sm:text-3xl tracking-tight text-ink-black">
                        방문 여권
                      </h1>
                      <p className="text-xs text-ink-black/75 mt-1 max-w-[40ch]">
                        현장 위치 확인을 거친 방문 기록이 비자 페이지에 날인됩니다.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-guilloche">
                      <div>
                        <span className="block text-[11px] text-ink-black/60">
                          소지인 지갑 주소
                        </span>
                        <span className="font-mono text-xs sm:text-sm font-semibold text-ink-black">
                          {isConnected && address
                            ? formatShortAddress(address)
                            : "지갑 미연결"}
                        </span>
                      </div>

                      <div>
                        <span className="block text-[11px] text-ink-black/60">
                          총 방문 횟수
                        </span>
                        <span className="font-mono text-base font-semibold text-ink-black">
                          {isConnected ? `${totalVisits}회` : "-"}
                        </span>
                      </div>

                      <div>
                        <span className="block text-[11px] text-ink-black/60">
                          방문한 명소 수
                        </span>
                        <span className="font-mono text-base font-semibold text-ink-teal">
                          {isConnected ? `${uniqueSpotCount}곳` : "-"}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* 우측: 마스터 뱃지 "비자 스티커" (3곳 이상 시 금박 테두리 + 호버 시 움직이는 홀로그램) */}
                  {isConnected && (
                    <div className="shrink-0 sm:w-56">
                      {isMaster ? (
                        <div className="group relative border-2 border-foil-gold bg-cover-navy text-paper p-3.5 rounded-[2px]">
                          {/* 홀로그램 보안 포일 스트립 (conic-gradient, 호버할 때만 색/각도가 은은히 변화) */}
                          <div
                            className="h-5 w-full mb-2.5 border border-foil-gold/60 transition-[background-position,filter] duration-700 ease-out bg-[length:200%_200%] bg-[position:0%_50%] group-hover:bg-[position:100%_50%] group-hover:hue-rotate-30"
                            style={{
                              backgroundImage:
                                "conic-gradient(from 40deg at 50% 50%, rgba(201,162,75,0.65), rgba(31,122,122,0.55), rgba(91,63,168,0.55), rgba(194,58,43,0.45), rgba(201,162,75,0.65))",
                            }}
                          />
                          <div className="flex items-baseline justify-between">
                            <span className="font-display text-base text-foil-gold tracking-tight">
                              마스터 사증
                            </span>
                            <span className="font-mono text-[10px] text-foil-gold">
                              {uniqueSpotCount}곳 달성
                            </span>
                          </div>
                          <p className="text-[11px] text-paper/85 mt-1 leading-snug">
                            서로 다른 명소 3곳 이상 방문이 확인되었습니다.
                          </p>
                        </div>
                      ) : (
                        <div className="border border-guilloche bg-paper p-3.5 rounded-[2px]">
                          <span className="block text-xs font-semibold text-ink-black">
                            {remainingForMaster}곳 더 방문하면 마스터 뱃지
                          </span>
                          <p className="text-[11px] text-ink-black/70 mt-1 leading-snug">
                            서로 다른 명소 3곳을 방문하면 이곳에 마스터 비자 스티커가 부착됩니다.
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>

              {/* 중단: 비자 페이지(Visa Pages) 영역 */}
              {!isConnected ? (
                <div className="p-12 text-center space-y-4 min-h-[280px] flex flex-col items-center justify-center">
                  <p className="text-sm text-ink-black max-w-[40ch]">
                    여권에 찍힌 도장을 확인하려면 지갑을 연결하세요.
                  </p>
                  <button
                    type="button"
                    onClick={() => connect({ connector: connectors[0] })}
                    disabled={isConnecting}
                    className="px-5 py-2.5 bg-cover-navy text-paper text-xs font-semibold rounded-[2px] disabled:opacity-50"
                  >
                    {isConnecting ? "연결 중" : "지갑 연결하기"}
                  </button>
                </div>
              ) : loadingLocations || locationsError ? (
                <LocationsStatus
                  isError={locationsError}
                  isRetrying={retryingLocations}
                  onRetry={retryLocations}
                  className="p-12 min-h-[280px]"
                />
              ) : isLoading ? (
                <div className="p-12 text-center min-h-[280px] flex items-center justify-center">
                  <p className="font-mono text-xs text-ink-black">
                    방문 기록을 불러오는 중입니다...
                  </p>
                </div>
              ) : isError ? (
                <div className="p-12 text-center space-y-4 min-h-[280px] flex flex-col items-center justify-center">
                  <p className="text-sm text-ink-red max-w-[40ch]">
                    방문 기록을 불러오지 못했어요. 지갑과 네트워크 연결을 확인하고 다시 시도하세요.
                  </p>
                  <button
                    type="button"
                    onClick={() => refetch()}
                    className="px-4 py-2 bg-cover-navy text-paper text-xs font-semibold rounded-[2px]"
                  >
                    다시 시도하기
                  </button>
                </div>
              ) : orderedVisits.length === 0 ? (
                /* 방문이 0개일 때: 도장이 없는 빈 비자 페이지 + 안내 문구 + "지도에서 도장 찍기" 버튼 */
                <div className="p-8 sm:p-12 min-h-[320px] flex flex-col justify-between border-b border-guilloche">
                  <div className="flex items-center justify-between border-b border-guilloche pb-2">
                    <span className="font-mono text-xs text-ink-black/60">
                      비자 페이지 01
                    </span>
                    <span className="font-mono text-xs text-ink-black/50">
                      날인 없음
                    </span>
                  </div>

                  <div className="my-auto py-10 text-center space-y-4">
                    <p className="text-sm text-ink-black max-w-[40ch] mx-auto">
                      아직 찍힌 도장이 없어요. 지도에서 첫 도장을 찍어보세요.
                    </p>
                    <div>
                      <Link
                        href="/"
                        className="inline-block px-5 py-2.5 bg-cover-navy text-paper text-xs font-semibold rounded-[2px]"
                      >
                        지도에서 도장 찍기
                      </Link>
                    </div>
                  </div>
                </div>
              ) : (
                /* 방문 기록이 한 장씩 찍힌 비자 페이지 펼침면 (도장이 약간 겹치거나 가장자리를 넘어가도록 허용) */
                <div className="grid grid-cols-1 md:grid-cols-2">
                  {orderedVisits.map((visit, idx) => {
                    const spotId = Number(visit.locationId);
                    const loc = locationMap.get(spotId);
                    const locationName = getLocationName(loc?.name, spotId);
                    const koreanDate = formatKoreanDate(visit.timestamp);

                    // 시드 기반으로 비자 페이지 안에서의 도장 배치 위치를 결정론적으로 변화
                    const stampMeta = computeDeterministicStamp(spotId, visit.timestamp);
                    const isRightAlignedStamp = idx % 2 === 0;
                    const photoUrl = getPhotoUrl(visit.photoIPFS);

                    return (
                      <article
                        key={`${spotId}-${visit.timestamp.toString()}-${visit.visitOrder}`}
                        className={`relative overflow-visible p-5 sm:p-6 border-b border-guilloche ${
                          idx % 2 === 0 ? "md:border-r md:border-guilloche" : ""
                        } min-h-[240px] flex flex-col justify-between`}
                      >
                        {/* 비자 페이지 상단 실제 방문 순서 번호 & 날짜 */}
                        <div className="flex items-baseline justify-between border-b border-guilloche/70 pb-2">
                          <span className="font-mono text-xs font-semibold text-ink-black">
                            비자 페이지 {String(visit.visitOrder).padStart(2, "0")}
                          </span>
                          <span className="font-mono text-xs text-ink-black/70">
                            {koreanDate}
                          </span>
                        </div>

                        {/* 본문: 명소 이름 + 메모 + (붙여놓은 사진) + 경계를 살짝 넘거나 겹치는 도장 */}
                        {photoUrl ? (
                          <div
                            className={`relative my-auto py-4 flex items-center justify-between gap-3 ${
                              isRightAlignedStamp ? "flex-row" : "flex-row-reverse"
                            }`}
                          >
                            <div
                              className={`flex-1 min-w-0 space-y-2 z-10 ${
                                isRightAlignedStamp ? "" : "text-right"
                              }`}
                            >
                              <h2 className="font-display text-2xl tracking-tight text-ink-black">
                                {locationName}
                              </h2>
                              <p className="text-sm text-ink-black/90 leading-relaxed max-w-[40ch] break-words">
                                {visit.memo}
                              </p>
                            </div>

                            {/* 사진 옆에 도장이 사진 가장자리를 살짝 덮도록 배치 */}
                            <div
                              className={`relative shrink-0 flex items-center ${
                                isRightAlignedStamp ? "flex-row" : "flex-row-reverse"
                              }`}
                            >
                              <PastedPhoto
                                src={photoUrl}
                                alt={locationName}
                                locationId={spotId}
                                timestamp={visit.timestamp}
                                className="w-24 h-28 sm:w-28 sm:h-32"
                              />
                              <div
                                className={`relative z-20 pointer-events-none ${
                                  isRightAlignedStamp ? "-ml-10" : "-mr-10"
                                }`}
                                style={{ marginTop: `${stampMeta.offsetY}px` }}
                              >
                                <PassportStamp
                                  locationId={spotId}
                                  locationName={locationName}
                                  timestamp={visit.timestamp}
                                />
                              </div>
                            </div>
                          </div>
                        ) : (
                        <div className="relative my-auto py-4 flex items-center justify-between gap-2">
                          <div
                            className={`space-y-2 z-10 ${
                              isRightAlignedStamp ? "pr-20" : "pl-20 ml-auto text-right"
                            }`}
                          >
                            <h2 className="font-display text-2xl tracking-tight text-ink-black">
                              {locationName}
                            </h2>

                            <p className="text-sm text-ink-black/90 leading-relaxed max-w-[40ch] break-words">
                              {visit.memo}
                            </p>
                          </div>

                          {/* 도장: 가장자리를 살짝 넘거나 글자와 겹치도록 절대 위치 + 결정론적 오프셋 배치 */}
                          <div
                            className={`absolute top-1/2 -translate-y-1/2 z-20 pointer-events-none ${
                              isRightAlignedStamp ? "-right-2 sm:right-1" : "-left-2 sm:left-1"
                            }`}
                            style={{
                              marginTop: `${stampMeta.offsetY}px`,
                            }}
                          >
                            <PassportStamp
                              locationId={spotId}
                              locationName={locationName}
                              timestamp={visit.timestamp}
                            />
                          </div>
                        </div>
                        )}

                        {/* 하단: 해당 명소 방문자 피드 링크 */}
                        <div className="pt-2 border-t border-guilloche/50 flex items-center justify-between text-xs">
                          <span className="font-mono text-[11px] text-ink-black/60">
                            명소 #{String(spotId).padStart(2, "0")}
                          </span>
                          <Link
                            href={`/feed/${spotId}`}
                            className="text-xs font-semibold text-cover-navy underline underline-offset-4"
                          >
                            방문자 기록 보기
                          </Link>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {/* 맨 아래: 여권 하단 기계판독 영역(MRZ) 2줄 */}
              <footer className="bg-paper border-t-2 border-cover-navy px-4 sm:px-7 py-4">
                <div className="font-mono text-[11px] sm:text-xs leading-relaxed tracking-[0.18em] text-ink-black select-all overflow-x-auto">
                  <div>{mrz1}</div>
                  <div>{mrz2}</div>
                </div>
              </footer>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}