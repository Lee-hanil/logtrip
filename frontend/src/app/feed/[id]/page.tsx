"use client";

import { useParams } from "next/navigation";
import Link from "next/link";
import { Check, ExternalLink, RotateCw } from "lucide-react";
import { useAccount, useReadContract } from "wagmi";
import { TRAVEL_LOG_ADDRESS, TRAVEL_LOG_ABI } from "@/config/contract";
import { PassportStamp } from "@/components/PassportStamp";
import { LocationsStatus } from "@/components/LocationsStatus";
import { RegionTag } from "@/components/RegionTag";
import { PageContainer } from "@/components/shell/PageContainer";
import { useLocations } from "@/hooks/useLocations";
import { getPhotoUrl } from "@/utils/ipfs";
import { useVisitLogs, type VisitLogItem } from "@/utils/visitLogs";
import { type LocationItem } from "@/types";

function formatShortAddress(addr: string): string {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function formatKoreanDate(timestamp: bigint): string {
  return new Date(Number(timestamp) * 1000).toLocaleDateString("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/** 피드 카드: 사진을 크게, 도장은 사진 위에 스티커로. 사진이 없으면 메모 옆에 도장 */
function FeedCard({ item, location }: { item: VisitLogItem; location: LocationItem }) {
  const photoUrl = getPhotoUrl(item.photoIPFS);
  const stamp = (size: number) => (
    <PassportStamp
      locationId={location.id}
      locationName={location.name}
      region={location.region}
      timestamp={item.timestamp}
      size={size}
      onPhoto
    />
  );

  return (
    <article className="rounded-card bg-card border border-line overflow-hidden">
      {photoUrl && (
        <div className="relative aspect-[4/3] bg-bg">
          {/* eslint-disable-next-line @next/next/no-img-element -- IPFS 게이트웨이 이미지를 그대로 lazy 로드 */}
          <img src={photoUrl} alt={`${location.name} 방문 사진`} loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover" />
          <div className="absolute right-3 bottom-3">{stamp(84)}</div>
        </div>
      )}
      <div className="p-4 space-y-2.5">
        <div className="flex items-center gap-1.5 text-sm">
          <span className="font-semibold text-ink tabular-nums">{formatShortAddress(item.user)}</span>
          <span
            title="온체인으로 인증된 방문"
            aria-label="온체인 인증"
            className="inline-flex w-4 h-4 rounded-full bg-point text-white items-center justify-center"
          >
            <Check className="w-2.5 h-2.5" strokeWidth={4} aria-hidden="true" />
          </span>
          <span className="ml-auto text-xs text-muted">{formatKoreanDate(item.timestamp)}</span>
        </div>
        <div className="flex items-start gap-3">
          {item.memo && <p className="flex-1 min-w-0 text-sm text-ink leading-relaxed break-words">{item.memo}</p>}
          {!photoUrl && <div className="shrink-0 ml-auto">{stamp(72)}</div>}
        </div>
        <a
          href={`https://sepolia.etherscan.io/tx/${item.transactionHash}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-semibold text-muted"
        >
          트랜잭션 보기
          <ExternalLink className="w-3 h-3" aria-hidden="true" />
        </a>
      </div>
    </article>
  );
}

export default function LocationFeedPage() {
  const params = useParams();
  const locationId = Number(params?.id || 1);

  const { address, isConnected } = useAccount();
  const {
    isLoading: loadingLocations,
    isError: locationsError,
    isRetrying: retryingLocations,
    retry: retryLocations,
    getLocation,
  } = useLocations();
  const location = getLocation(locationId);

  // 연결된 지갑이 이 명소에 방문한 적 있는지 (아래 버튼 문구만 바뀜)
  const { data: hasVisited } = useReadContract({
    address: TRAVEL_LOG_ADDRESS,
    abi: TRAVEL_LOG_ABI,
    functionName: "hasVisited",
    args: address ? [address, BigInt(locationId)] : undefined,
    query: { enabled: Boolean(isConnected && address && locationId) },
  });

  // 목록에 있는 명소일 때만 이벤트를 조회
  const { items: allItems, isLoading, errorMessage, retry } = useVisitLogs({
    locationId,
    enabled: Boolean(location),
  });
  // 피드에는 방문자가 공유를 고른 기록(shared=true)만 보여줌
  const items = allItems.filter((item) => item.shared);

  if (loadingLocations || locationsError) {
    return (
      <LocationsStatus
        isError={locationsError}
        isRetrying={retryingLocations}
        onRetry={retryLocations}
        className="flex-1 p-8"
      />
    );
  }

  // 목록에 없는 명소(예전 테스트 기록 등)의 피드는 열지 않음
  if (!location) {
    return (
      <PageContainer>
        <div className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-base font-extrabold text-ink">지금은 없는 명소예요</p>
          <p className="text-sm text-muted">지도에서 명소를 다시 골라 주세요.</p>
          <Link href="/" className="inline-flex h-12 px-6 items-center rounded-btn bg-ink text-white text-sm font-extrabold">
            지도로 가기
          </Link>
        </div>
      </PageContainer>
    );
  }

  const isVisitedUser = Boolean(isConnected && hasVisited);

  return (
    <PageContainer className="pb-28">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Link href="/" className="text-sm font-semibold text-muted">
            지도로 돌아가기
          </Link>
          <button
            type="button"
            onClick={() => void retry()}
            disabled={isLoading}
            className="h-8 px-3 rounded-full border border-line text-xs font-semibold text-ink flex items-center gap-1 disabled:opacity-50"
          >
            <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
            {isLoading ? "불러오는 중" : "새로 고침"}
          </button>
        </div>

        <header className="rounded-card bg-card border border-line p-5 space-y-2">
          <RegionTag region={location.region} />
          <h1 className="text-2xl font-extrabold text-ink leading-tight">{location.name}</h1>
          {location.description && <p className="text-sm text-muted leading-relaxed">{location.description}</p>}
          <p className="pt-1 text-sm font-semibold text-ink tabular-nums">공유된 방문 기록 {items.length}개</p>
        </header>

        {isLoading && items.length === 0 ? (
          <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">
            방문 기록을 불러오는 중이에요
          </p>
        ) : errorMessage ? (
          <div role="alert" className="rounded-card bg-card border border-line p-8 text-center space-y-4">
            <p className="text-sm text-ink">{errorMessage}</p>
            <button type="button" onClick={() => void retry()} className="h-11 px-5 rounded-btn bg-ink text-white text-sm font-extrabold">
              다시 시도
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-card bg-card border border-line p-8 text-center space-y-1.5">
            <p className="text-base font-extrabold text-ink">아직 이 명소에 공유된 기록이 없어요</p>
            <p className="text-sm text-muted">직접 가서 첫 도장을 찍어 보세요.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {items.map((item) => (
              <FeedCard key={item.id} item={item} location={location} />
            ))}
          </div>
        )}
      </div>

      {/* 하단 탭바 바로 위에 고정 */}
      <div className="fixed left-0 right-0 bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] sm:bottom-24 z-30 bg-card/95 backdrop-blur border-t border-line px-4 py-3">
        <div className="max-w-page mx-auto">
          <Link
            href={`/check-in/${locationId}`}
            className="block w-full py-4 rounded-btn bg-point text-white text-center text-base font-extrabold"
          >
            {isVisitedUser ? "한 번 더 도장 찍기" : "직접 가서 도장 찍기"}
          </Link>
        </div>
      </div>
    </PageContainer>
  );
}
