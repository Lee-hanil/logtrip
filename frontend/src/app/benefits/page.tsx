"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useConnect } from "wagmi";
import { type Partner } from "@/types";
import { LocationsStatus } from "@/components/LocationsStatus";
import { RegionTag } from "@/components/RegionTag";
import { PageContainer } from "@/components/shell/PageContainer";
import { useMyVisits, type MyVisitsStatus } from "@/hooks/useMyVisits";
import { useLocations } from "@/hooks/useLocations";
import { useRegions } from "@/hooks/useRegions";
import { getRegionColor } from "@/theme/regions";
import { fetchPartners } from "@/utils/benefits";
import { getRegionOrder } from "@/utils/regions";

/**
 * 쿠폰 티켓 한 장: 왼쪽 지역 컬러 띠, 가운데 업체와 혜택, 점선 절취선 오른쪽에 상태와 버튼
 */
function CouponTicket({
  partner,
  locationName,
  region,
  visitStatus,
  visited,
}: {
  partner: Partner;
  locationName: string;
  region?: string;
  visitStatus: MyVisitsStatus;
  visited: boolean;
}) {
  const color = getRegionColor(region);
  return (
    <li className="flex rounded-card bg-card border border-line overflow-hidden">
      <span className="w-2.5 shrink-0" style={{ backgroundColor: color.fill }} aria-hidden="true" />

      <div className="flex-1 min-w-0 p-4 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <span className="font-semibold">{partner.category}</span>
          <RegionTag region={region} />
        </div>
        <h2 className="text-lg font-extrabold text-ink leading-snug">{partner.name}</h2>
        <p className="text-sm text-ink">{partner.benefit}</p>
        <p className="text-xs text-muted">{locationName} 도장이 있으면 받을 수 있어요</p>
      </div>

      {/* 절취선: 점선 + 위아래 반원 홈 */}
      <div className="relative w-[108px] shrink-0 border-l-2 border-dashed border-line p-3 flex flex-col items-center justify-center gap-2 text-center">
        <span className="absolute -top-2.5 -left-[10px] w-[18px] h-[18px] rounded-full bg-bg border border-line" aria-hidden="true" />
        <span className="absolute -bottom-2.5 -left-[10px] w-[18px] h-[18px] rounded-full bg-bg border border-line" aria-hidden="true" />

        {visitStatus === "disconnected" ? (
          <>
            <span className="text-xs text-muted">지갑을 연결하면 확인해요</span>
            <Link href={`/benefits/${partner.id}`} className="text-xs font-semibold text-ink underline underline-offset-4">
              자세히
            </Link>
          </>
        ) : visitStatus === "loading" ? (
          <span className="text-xs text-muted">확인하는 중이에요</span>
        ) : visitStatus === "ready" && visited ? (
          <>
            <span className="h-6 px-2 rounded-full bg-lemon text-[11px] font-extrabold text-ink flex items-center">받을 수 있어요</span>
            <Link href={`/benefits/${partner.id}`} className="h-9 px-4 rounded-btn bg-ink text-white text-sm font-extrabold flex items-center">
              받기
            </Link>
          </>
        ) : visitStatus === "ready" ? (
          <>
            <span className="text-xs font-semibold text-ink">도장이 필요해요</span>
            <Link href={`/check-in/${partner.locationId}`} className="h-9 px-3 rounded-btn border border-line text-xs font-semibold text-ink flex items-center">
              도장 찍기
            </Link>
          </>
        ) : (
          <Link href={`/benefits/${partner.id}`} className="text-xs font-semibold text-ink underline underline-offset-4">
            자세히
          </Link>
        )}
      </div>
    </li>
  );
}

export default function BenefitsPage() {
  const { connectors, connect, isPending: isConnecting } = useConnect();

  const [partners, setPartners] = useState<Partner[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [selectedRegion, setSelectedRegion] = useState<string | null>(null);

  const {
    locations,
    getLocation,
    isLoading: loadingLocations,
    isError: locationsError,
    isRetrying: retryingLocations,
    retry: retryLocations,
  } = useLocations();
  const { regions } = useRegions();
  const my = useMyVisits();

  const loadPartners = () => {
    setLoadError(false);
    fetchPartners()
      .then(setPartners)
      .catch(() => setLoadError(true));
  };
  useEffect(loadPartners, []);

  // 연결 명소가 /locations에 없는 제휴업체는 목록에서 뺌
  const listedPartners = useMemo(
    () => (partners ?? []).filter((p) => getLocation(p.locationId)),
    [partners, getLocation]
  );

  // 제휴업체가 있는 지역만 /regions 순서대로, 지역별 업체 수와 함께
  const regionChips = useMemo(
    () =>
      getRegionOrder(locations, regions)
        .map((name) => ({
          name,
          count: listedPartners.filter((p) => getLocation(p.locationId)?.region === name).length,
        }))
        .filter((chip) => chip.count > 0),
    [listedPartners, locations, regions, getLocation]
  );

  const visiblePartners = listedPartners.filter(
    (p) => selectedRegion === null || getLocation(p.locationId)?.region === selectedRegion
  );

  const body = (() => {
    if (loadError) {
      return (
        <div role="alert" className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-sm text-ink leading-relaxed">
            제휴업체 목록을 불러오지 못했어요. 백엔드 서버가 켜져 있는지 확인하고 다시 시도해 주세요.
          </p>
          <button type="button" onClick={loadPartners} className="h-11 px-5 rounded-btn bg-ink text-white text-sm font-extrabold">
            다시 시도
          </button>
        </div>
      );
    }
    if (locationsError) {
      return (
        <LocationsStatus
          isError
          isRetrying={retryingLocations}
          onRetry={retryLocations}
          className="rounded-card bg-card border border-line p-8"
        />
      );
    }
    if (!partners || loadingLocations) {
      return (
        <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">
          제휴 혜택을 불러오는 중이에요
        </p>
      );
    }
    if (listedPartners.length === 0) {
      return (
        <p className="rounded-card bg-card border border-line p-8 text-center text-sm text-muted">
          지금 받을 수 있는 제휴 혜택이 없어요. 지도에서 도장을 모으며 기다려 주세요.
        </p>
      );
    }

    return (
      <>
        {regionChips.length > 0 && (
          <div className="-mx-4 px-4 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <button
              type="button"
              onClick={() => setSelectedRegion(null)}
              aria-pressed={selectedRegion === null}
              className={`shrink-0 h-9 px-3.5 rounded-full border flex items-center gap-1.5 text-sm ${
                selectedRegion === null ? "bg-ink border-ink text-white font-extrabold" : "bg-card border-line text-ink font-semibold"
              }`}
            >
              전체
              <span className="text-[11px] font-semibold opacity-70 tabular-nums">{listedPartners.length}</span>
            </button>
            {regionChips.map((chip) => {
              const active = selectedRegion === chip.name;
              const color = getRegionColor(chip.name);
              return (
                <button
                  key={chip.name}
                  type="button"
                  onClick={() => setSelectedRegion(chip.name)}
                  aria-pressed={active}
                  className={`shrink-0 h-9 px-3.5 rounded-full border flex items-center gap-1.5 text-sm ${
                    active ? "font-extrabold" : "bg-card border-line text-ink font-semibold"
                  }`}
                  style={active ? { backgroundColor: color.fill, borderColor: color.fill, color: color.on } : undefined}
                >
                  {!active && <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color.fill }} aria-hidden="true" />}
                  {chip.name}
                  <span className="text-[11px] font-semibold opacity-70 tabular-nums">{chip.count}</span>
                </button>
              );
            })}
          </div>
        )}

        <ul className="space-y-3">
          {visiblePartners.map((partner) => {
            const location = getLocation(partner.locationId)!;
            return (
              <CouponTicket
                key={partner.id}
                partner={partner}
                locationName={location.name}
                region={location.region}
                visitStatus={my.status}
                visited={my.visitedIds.has(partner.locationId)}
              />
            );
          })}
        </ul>
      </>
    );
  })();

  return (
    <PageContainer>
      <div className="space-y-4">
        <header className="space-y-1.5">
          <h1 className="text-2xl font-extrabold text-ink">제휴 혜택</h1>
          <p className="text-sm text-muted leading-relaxed">
            연결된 명소의 도장이 있으면 가게에서 혜택을 받을 수 있어요. 받아도 도장은 그대로 남아요.
          </p>
        </header>

        {my.status === "disconnected" && (
          <div className="rounded-card bg-card border border-line p-4 flex items-center justify-between gap-3">
            <p className="text-sm text-ink">지갑을 연결하면 받을 수 있는 혜택이 보여요.</p>
            <button
              type="button"
              onClick={() => connect({ connector: connectors[0] })}
              disabled={isConnecting || connectors.length === 0}
              className="shrink-0 h-10 px-4 rounded-btn bg-ink text-white text-sm font-extrabold disabled:opacity-50"
            >
              {isConnecting ? "연결 중" : "지갑 연결"}
            </button>
          </div>
        )}

        {body}
      </div>
    </PageContainer>
  );
}
