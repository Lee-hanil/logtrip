"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { type Visit } from "@/types";
import { BottomSheet } from "@/components/BottomSheet";
import { LocationsStatus } from "@/components/LocationsStatus";
import { MasterBadge, NationwideBadge } from "@/components/MasterBadge";
import { RegionTag } from "@/components/RegionTag";
import { EmptyStampSlot, StampSticker } from "@/components/StampSticker";
import { PageContainer } from "@/components/shell/PageContainer";
import { ConnectWalletButton } from "@/components/shell/ConnectWalletButton";
import { useMyVisits, type SpotStamp } from "@/hooks/useMyVisits";
import { useRegionProgress } from "@/hooks/useRegionProgress";
import { useLegacyRegions } from "@/hooks/useLegacyRegions";
import { getRegionColor } from "@/theme/regions";
import { getPhotoUrl } from "@/utils/ipfs";
import { NATIONWIDE_TARGET, getRegionOrder } from "@/utils/regions";
import { useVisitLogs } from "@/utils/visitLogs";

function formatKoreanDate(timestamp: bigint): string {
  return new Date(Number(timestamp) * 1000).toLocaleDateString("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/** 여권 표지: 탭하면 한 번 열리는 연출(animate-cover-open) 뒤 내지가 보임 */
function PassportCover({ opening, onOpen, onOpened }: { opening: boolean; onOpen: () => void; onOpened: () => void }) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      onAnimationEnd={onOpened}
      className={`cursor-pointer select-none bg-ink text-white rounded-sheet min-h-[480px] p-8 flex flex-col items-center justify-between text-center ${
        opening ? "fixed sm:absolute inset-0 z-30 animate-cover-open" : "relative z-20"
      }`}
    >
      <div className="pt-6 space-y-1">
        <p className="text-sm font-semibold text-white/70">LogTrip</p>
        <p className="text-4xl font-extrabold tracking-tight">여권</p>
      </div>

      {/* 레몬 엠블럼 스티커 */}
      <div
        className="sticker w-28 h-28 rounded-full bg-lemon flex items-center justify-center"
        style={{ "--tilt": "-6deg" } as React.CSSProperties}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" className="w-12 h-12">
          <path d="M12 2 L14.6 8.6 L21.6 9 L16.2 13.5 L18 20.4 L12 16.6 L6 20.4 L7.8 13.5 L2.4 9 L9.4 8.6 Z" fill="#14193A" />
        </svg>
      </div>

      <p className="pb-4 text-sm text-white/70">눌러서 여권을 펼쳐요</p>
    </div>
  );
}

/** 스티커를 누르면 열리는 시트: 그 명소의 방문 기록 최신순 (날짜, 메모, 사진, 트랜잭션 링크) */
function VisitHistory({ stamp, address }: { stamp: SpotStamp; address: `0x${string}` }) {
  // getVisits에는 트랜잭션 해시가 없어 VisitRecorded 이벤트를 시각으로 맞춰 링크를 찾음
  const { items: logs, isLoading, errorMessage, retry } = useVisitLogs({
    locationId: stamp.location.id,
    user: address,
  });
  const txByTimestamp = useMemo(() => {
    const map = new Map<string, `0x${string}`>();
    logs.forEach((log) => map.set(log.timestamp.toString(), log.transactionHash));
    return map;
  }, [logs]);

  return (
    <div className="space-y-4">
      {errorMessage && (
        <div className="flex items-center justify-between gap-3 rounded-btn bg-bg px-3 py-2.5 text-xs text-ink">
          <span>트랜잭션 링크를 불러오지 못했어요.</span>
          <button type="button" onClick={() => void retry()} className="shrink-0 font-semibold underline underline-offset-4">
            다시 시도
          </button>
        </div>
      )}
      <ol className="space-y-3">
        {stamp.visits.map((visit: Visit, index) => {
          const photoUrl = getPhotoUrl(visit.photoIPFS);
          const txHash = txByTimestamp.get(visit.timestamp.toString());
          return (
            <li key={`${visit.timestamp.toString()}-${index}`} className="rounded-card border border-line p-4 space-y-3">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="font-semibold text-ink">{formatKoreanDate(visit.timestamp)}</span>
                <span className="flex items-center gap-1.5">
                  {/* 피드에 공유하지 않은 기록: 내 여권에서만 보임 (온체인 기록은 그대로 공개) */}
                  {!visit.shared && (
                    <span className="h-5 px-2 rounded-full border border-line text-[11px] font-semibold text-muted flex items-center">
                      나만 보기
                    </span>
                  )}
                  {index === 0 && stamp.count > 1 && (
                    <span className="text-[11px] font-semibold text-muted">가장 최근</span>
                  )}
                </span>
              </div>
              {photoUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- IPFS 게이트웨이 이미지를 그대로 lazy 로드
                <img src={photoUrl} alt={`${stamp.location.name} 방문 사진`} loading="lazy" className="w-full max-h-72 object-cover rounded-btn bg-bg" />
              )}
              {visit.memo && <p className="text-sm text-ink leading-relaxed break-words">{visit.memo}</p>}
              <div className="text-xs">
                {txHash ? (
                  <a
                    href={`https://sepolia.etherscan.io/tx/${txHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-point"
                  >
                    트랜잭션 보기
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                ) : isLoading ? (
                  <span className="text-muted">트랜잭션 링크를 찾는 중이에요</span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      <Link
        href={`/feed/${stamp.location.id}`}
        className="block w-full py-3.5 rounded-btn border border-line text-center text-sm font-semibold text-ink"
      >
        이 명소의 방문자 기록 보기
      </Link>
    </div>
  );
}

export default function PassportPage() {
  const my = useMyVisits();
  const { regions } = useLegacyRegions();

  // 표지: "closed"(표지) -> "opening"(열림 연출 1회) -> "opened"(내지)
  const [coverState, setCoverState] = useState<"closed" | "opening" | "opened">("closed");
  const [openStampId, setOpenStampId] = useState<number | null>(null);
  const closeSheet = useCallback(() => setOpenStampId(null), []);

  const handleOpenCover = () => {
    if (coverState !== "closed") return;
    const reduced =
      typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setCoverState(reduced ? "opened" : "opening");
  };

  // 지역 진행도와 마스터 뱃지: 컨트랙트 getRegionProgress / isRegionMaster 결과만 씀 (프론트에서 계산하지 않음)
  const chain = useRegionProgress();
  const chainReady = chain.status === "ready";
  const progressByName = useMemo(() => new Map(chain.progress.map((p) => [p.name, p])), [chain.progress]);
  const onchainRegions = chain.progress.filter((p) => p.total > 0);
  const completedRegions = onchainRegions.filter((p) => p.isMaster);
  const startedCount = onchainRegions.filter((p) => p.visited > 0).length;
  const untouchedRegions = onchainRegions.filter((p) => p.visited === 0);
  const isNationwide = completedRegions.length >= NATIONWIDE_TARGET;

  // 아직 완성하지 못한 지역 중 남은 곳이 가장 적은 지역
  const nextRegion = useMemo(() => {
    const candidates = chain.progress.filter((p) => !p.isMaster && p.visited > 0);
    if (candidates.length === 0) return null;
    return candidates.reduce((best, p) => (p.total - p.visited < best.total - best.visited ? p : best));
  }, [chain.progress]);

  // 스티커 섹션 순서: /regions 순서. 도장이 있는 지역만 섹션으로 보여줌 (화면 배치용, 진행도 계산 아님)
  const regionOrder = useMemo(() => getRegionOrder(my.locations, regions), [my.locations, regions]);
  const stampRegions = useMemo(
    () => regionOrder.filter((name) => my.stamps.some((stamp) => stamp.location.region === name)),
    [regionOrder, my.stamps]
  );

  const openStamp = openStampId !== null ? my.stampByLocation.get(openStampId) ?? null : null;

  const body = (() => {
    if (my.status === "disconnected") {
      return (
        <div className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-base font-extrabold text-ink">지갑을 연결하면 모은 도장이 보여요</p>
          <ConnectWalletButton variant="large" />
        </div>
      );
    }
    if (my.status === "locationsError") {
      return (
        <LocationsStatus
          isError
          isRetrying={my.isRetryingLocations}
          onRetry={my.retryLocations}
          className="rounded-card bg-card border border-line p-8"
        />
      );
    }
    if (my.status === "loading") {
      return (
        <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">
          도장을 불러오는 중이에요
        </p>
      );
    }
    if (my.status === "visitsError") {
      return (
        <div role="alert" className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-sm text-ink leading-relaxed">
            방문 기록을 불러오지 못했어요. 지갑과 네트워크 연결을 확인하고 다시 시도해 주세요.
          </p>
          <button type="button" onClick={my.refetchVisits} className="h-11 px-5 rounded-btn bg-ink text-white text-sm font-extrabold">
            다시 시도
          </button>
        </div>
      );
    }
    if (my.stamps.length === 0) {
      return (
        <div className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-base font-extrabold text-ink">아직 도장이 없어요</p>
          <p className="text-sm text-muted">지도에서 가까운 명소를 골라 첫 도장을 찍어 보세요.</p>
          <Link href="/" className="inline-flex h-12 px-6 items-center rounded-btn bg-point text-white text-sm font-extrabold">
            지도에서 찾기
          </Link>
        </div>
      );
    }

    return (
      <div className="space-y-5">
        {/* 요약: 큰 숫자 두 개. 도장은 서로 다른 명소 수, 방문 횟수는 보조 문구로만 */}
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-card bg-card border border-line p-4">
            <p className="text-4xl font-extrabold text-ink tabular-nums leading-none">{my.stamps.length}</p>
            <p className="mt-2 text-sm font-semibold text-ink">도장</p>
            <p className="mt-0.5 text-xs text-muted tabular-nums">총 방문 {my.totalVisits}번</p>
          </div>
          <div className="rounded-card bg-card border border-line p-4">
            <p className="text-4xl font-extrabold text-ink tabular-nums leading-none">
              {chainReady ? startedCount : "–"}
              {chainReady && <span className="text-xl text-muted">/{onchainRegions.length}</span>}
            </p>
            <p className="mt-2 text-sm font-semibold text-ink">방문한 지역</p>
          </div>
        </div>

        {/* 뱃지: 마스터 뱃지와 다음 목표 */}
        <section className="rounded-card bg-card border border-line p-4 space-y-4">
          <h2 className="text-base font-extrabold text-ink">뱃지</h2>
          {chain.status === "loading" && <p className="text-sm text-muted">블록체인에서 뱃지를 확인하는 중이에요</p>}
          {chain.status === "error" && (
            <div role="alert" className="flex items-center justify-between gap-3 rounded-btn bg-bg px-3 py-2.5 text-sm text-ink">
              <span>지역 진행도를 블록체인에서 불러오지 못했어요. 네트워크를 확인하고 다시 시도해 주세요.</span>
              <button type="button" onClick={chain.retry} className="shrink-0 font-semibold underline underline-offset-4">
                다시 시도
              </button>
            </div>
          )}
          {completedRegions.length > 0 && (
            <div className="flex flex-wrap items-center gap-4 pt-1">
              {isNationwide && <NationwideBadge completedCount={completedRegions.length} />}
              {completedRegions.map((p) => (
                <MasterBadge key={p.name} region={p.name} total={p.total} />
              ))}
            </div>
          )}
          {chainReady && (
          <p className="text-sm text-muted leading-relaxed">
            {nextRegion
              ? `${nextRegion.name} ${nextRegion.total - nextRegion.visited}곳만 더 가면 ${nextRegion.name} 마스터예요.`
              : completedRegions.length === 0
                ? "한 지역의 명소를 모두 모으면 마스터 뱃지를 받아요."
                : "새 지역에서 도장을 모아 보세요."}{" "}
            {!isNationwide && `마스터 뱃지 ${NATIONWIDE_TARGET}개를 모으면 전국 일주 뱃지가 붙어요.`}
          </p>
          )}
        </section>

        {/* 지역별 스티커 섹션: 방문한 명소는 스티커, 아직 안 간 명소는 점선 빈칸 */}
        {stampRegions.map((regionName) => {
          const color = getRegionColor(regionName);
          const spots = my.locations.filter((loc) => loc.region === regionName);
          const progress = progressByName.get(regionName);
          const ratio = progress && progress.total > 0 ? progress.visited / progress.total : 0;
          return (
            <section key={regionName} className="rounded-card bg-card border border-line p-4 sm:p-5 space-y-5">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <h2
                    className="inline-flex items-center h-8 px-3.5 rounded-full text-base font-extrabold"
                    style={{ backgroundColor: color.fill, color: color.on }}
                  >
                    {regionName}
                  </h2>
                  <span className="flex items-center gap-2 text-sm font-semibold text-ink tabular-nums">
                    {progress?.isMaster && (
                      <span className="h-6 px-2 rounded-full bg-lemon text-[11px] font-extrabold text-ink flex items-center">
                        마스터
                      </span>
                    )}
                    {progress ? `${progress.visited}/${progress.total}` : "–"}
                  </span>
                </div>
                <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: color.tint }} aria-hidden="true">
                  <div className="h-full rounded-full" style={{ width: `${Math.round(ratio * 100)}%`, backgroundColor: color.fill }} />
                </div>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-4 gap-x-2 gap-y-5 justify-items-center">
                {spots.map((loc) => {
                  const stamp = my.stampByLocation.get(loc.id);
                  return stamp ? (
                    <StampSticker key={loc.id} stamp={stamp} onOpen={() => setOpenStampId(loc.id)} />
                  ) : (
                    <EmptyStampSlot key={loc.id} name={loc.name} region={loc.region} />
                  );
                })}
              </div>
            </section>
          );
        })}

        {untouchedRegions.length > 0 && (
          <p className="text-sm text-muted">
            아직 도장이 없는 지역 {untouchedRegions.length}곳: {untouchedRegions.map((p) => p.name).join(", ")}
          </p>
        )}
      </div>
    );
  })();

  return (
    <PageContainer>
      <div className="relative">
        {coverState !== "opened" && (
          <PassportCover
            opening={coverState === "opening"}
            onOpen={handleOpenCover}
            onOpened={() => setCoverState("opened")}
          />
        )}

        {coverState !== "closed" && (
          <div className="space-y-5">
            <h1 className="text-2xl font-extrabold text-ink">내 여권</h1>
            {body}
            {my.status === "ready" && my.hiddenCount > 0 && (
              <p className="pt-2 text-center text-xs text-muted">
                지금은 없는 명소의 기록 {my.hiddenCount}개는 숨겼어요.
              </p>
            )}
          </div>
        )}
      </div>

      <BottomSheet
        open={openStamp !== null && Boolean(my.address)}
        onClose={closeSheet}
        title={
          openStamp && (
            <div className="space-y-1.5">
              <RegionTag region={openStamp.location.region} />
              <p className="text-xl font-extrabold text-ink leading-tight">{openStamp.location.name}</p>
              <p className="text-xs text-muted tabular-nums">방문 {openStamp.count}번</p>
            </div>
          )
        }
      >
        {openStamp && my.address && <VisitHistory stamp={openStamp} address={my.address} />}
      </BottomSheet>
    </PageContainer>
  );
}
