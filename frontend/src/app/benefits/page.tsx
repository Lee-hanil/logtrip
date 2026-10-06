"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAccount, useConnect, useReadContract } from "wagmi";
import { type Partner, type Visit } from "@/types";
import { TRAVEL_LOG_ADDRESS, TRAVEL_LOG_ABI } from "@/config/contract";
import { PassportStamp } from "@/components/PassportStamp";
import { RegionTag } from "@/components/RegionTag";
import { useLocations } from "@/hooks/useLocations";
import { useRegions } from "@/hooks/useRegions";
import { fetchPartners, latestVisitByLocation } from "@/utils/benefits";
import { getLocationName } from "@/utils/locationName";
import { getRegionOrder } from "@/utils/regions";
import { PageContainer } from "@/components/shell/PageContainer";

const chipClassName = (active: boolean) =>
  `shrink-0 px-2.5 py-1 text-xs border rounded-[2px] flex items-center gap-1.5 ${
    active
      ? "bg-cover-navy text-paper border-cover-navy font-semibold"
      : "bg-paper text-ink-black border-guilloche"
  }`;

export default function BenefitsPage() {
  const { address, isConnected } = useAccount();
  const { connectors, connect, isPending: isConnecting } = useConnect();

  const [partners, setPartners] = useState<Partner[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [selectedRegion, setSelectedRegion] = useState<string | null>(null);

  // 제휴업체의 지역은 연결 명소의 region으로 찾음. 명소 목록을 못 불러오면 칩만 숨기고 목록은 그대로 표시
  const { locations, getLocation } = useLocations();
  const { regions } = useRegions();

  useEffect(() => {
    fetchPartners()
      .then(setPartners)
      .catch(() => setLoadError(true));
  }, []);

  // 내 지갑의 방문 기록 (명소별 방문 여부와 도장 날짜 계산용)
  const { data: rawVisits, isLoading: isLoadingVisits } = useReadContract({
    address: TRAVEL_LOG_ADDRESS,
    abi: TRAVEL_LOG_ABI,
    functionName: "getVisits",
    args: address ? [address] : undefined,
    query: {
      enabled: Boolean(isConnected && address),
    },
  });

  // 제휴업체가 있는 지역만 /regions 순서대로, 지역별 업체 수와 함께
  const regionChips = useMemo(() => {
    if (!partners) return [];
    return getRegionOrder(locations, regions)
      .map((name) => ({
        name,
        count: partners.filter((p) => getLocation(p.locationId)?.region === name).length,
      }))
      .filter((chip) => chip.count > 0);
  }, [partners, locations, regions, getLocation]);

  const visiblePartners = useMemo(
    () =>
      (partners ?? []).filter(
        (p) => selectedRegion === null || getLocation(p.locationId)?.region === selectedRegion
      ),
    [partners, selectedRegion, getLocation]
  );

  const visitedAt = useMemo(
    () => latestVisitByLocation(rawVisits as Visit[] | undefined),
    [rawVisits]
  );

  return (
    <PageContainer>
      <div className="max-w-[640px] mx-auto border-2 border-cover-navy bg-paper passport-guilloche-sheet">
        <header className="p-5 sm:p-7 border-b-2 border-cover-navy bg-paper/90 space-y-2">
          <h1 className="font-display text-3xl tracking-tight text-ink-black">제휴 혜택</h1>
          <p className="text-xs text-ink-black/80 max-w-[44ch] leading-relaxed">
            연결된 명소의 방문 도장이 있으면 제휴업체에서 혜택을 받을 수 있어요. 혜택을 받아도
            방문 기록은 그대로 남아요.
          </p>
        </header>

        {!isConnected && (
          <div className="p-5 border-b border-guilloche flex items-center justify-between gap-3">
            <p className="text-xs text-ink-black max-w-[40ch]">
              방문 인증 상태를 보려면 지갑을 연결하세요.
            </p>
            <button
              type="button"
              onClick={() => connect({ connector: connectors[0] })}
              disabled={isConnecting}
              className="px-3 py-2 bg-cover-navy text-paper text-xs font-semibold rounded-[2px] shrink-0 disabled:opacity-50"
            >
              {isConnecting ? "연결 중" : "지갑 연결하기"}
            </button>
          </div>
        )}

        {loadError ? (
          <p className="p-8 text-sm text-ink-red text-center">
            제휴업체 목록을 불러오지 못했어요. 백엔드 서버가 켜져 있는지 확인하고 새로고침하세요.
          </p>
        ) : !partners ? (
          <p className="p-8 font-mono text-xs text-ink-black text-center">
            제휴업체 목록을 불러오는 중입니다...
          </p>
        ) : (
          <>
            {regionChips.length > 0 && (
              <div className="px-5 sm:px-7 py-3 border-b border-guilloche flex gap-1.5 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setSelectedRegion(null)}
                  aria-pressed={selectedRegion === null}
                  className={chipClassName(selectedRegion === null)}
                >
                  <span>전체</span>
                  <span className="font-mono text-[10px] opacity-80">{partners.length}</span>
                </button>
                {regionChips.map((chip) => (
                  <button
                    key={chip.name}
                    type="button"
                    onClick={() => setSelectedRegion(chip.name)}
                    aria-pressed={selectedRegion === chip.name}
                    className={chipClassName(selectedRegion === chip.name)}
                  >
                    <span>{chip.name}</span>
                    <span className="font-mono text-[10px] opacity-80">{chip.count}</span>
                  </button>
                ))}
              </div>
            )}

            <ul>
              {visiblePartners.map((partner) => {
                const timestamp = visitedAt.get(partner.locationId);
                const isVerified = timestamp !== undefined;
                const locationName = getLocationName(partner.locationName, partner.locationId);
                const region = getLocation(partner.locationId)?.region;

                return (
                  <li
                    key={partner.id}
                    className="relative p-5 sm:p-6 border-b border-guilloche last:border-b-0 min-h-[168px]"
                  >
                    <div className="space-y-2 pr-28">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] px-1.5 py-0.5 border border-cover-navy text-cover-navy">
                          {partner.category}
                        </span>
                        <span className="font-mono text-[11px] text-ink-black/60">
                          연결 명소 · {locationName}
                        </span>
                        <RegionTag region={region} />
                      </div>
                      <h2 className="font-display text-xl tracking-tight text-ink-black">
                        {partner.name}
                      </h2>
                      <p className="text-sm text-ink-black/90">{partner.benefit}</p>

                      <div className="pt-2 flex flex-wrap items-center gap-3 text-xs">
                        {!isConnected ? (
                          <span className="font-mono text-ink-black/50">지갑 미연결</span>
                        ) : isLoadingVisits ? (
                          <span className="font-mono text-ink-black/60">확인 중</span>
                        ) : isVerified ? (
                          <span className="font-mono font-semibold text-ink-teal">방문 인증됨</span>
                        ) : (
                          <span className="font-mono text-ink-red">방문 기록 없음</span>
                        )}

                        {isConnected && !isLoadingVisits && !isVerified ? (
                          <Link
                            href={`/check-in/${partner.locationId}`}
                            className="font-semibold text-cover-navy underline underline-offset-4"
                          >
                            {locationName} 체크인하기
                          </Link>
                        ) : (
                          <Link
                            href={`/benefits/${partner.id}`}
                            className="px-3 py-1.5 bg-cover-navy text-paper font-semibold rounded-[2px]"
                          >
                            혜택 받기
                          </Link>
                        )}
                      </div>
                    </div>

                    {/* 방문 인증된 업체는 실제 방문일로 명소 도장을 찍어 보여줌 */}
                    {isVerified && (
                      <div className="absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none">
                        <PassportStamp
                          locationId={partner.locationId}
                          locationName={locationName}
                          timestamp={timestamp}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </PageContainer>
  );
}
