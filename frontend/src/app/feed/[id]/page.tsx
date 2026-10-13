"use client";

import { useParams } from "next/navigation";
import Link from "next/link";
import { RotateCw } from "lucide-react";
import { type FeedItem, type PlaceItem } from "@/types";
import { PassportStamp } from "@/components/PassportStamp";
import { RegionTag } from "@/components/RegionTag";
import { FestivalBadge } from "@/components/map/FestivalBadge";
import { PageContainer } from "@/components/shell/PageContainer";
import { usePlace, usePlaceFeed } from "@/hooks/usePlace";
import { useSession } from "@/hooks/useSession";
import { getPhotoUrl } from "@/utils/ipfs";

function formatKoreanDate(iso: string): string {
  return new Date(iso).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" });
}

/** 피드 카드: 사진을 크게, 도장은 사진 위에 스티커로. 사진이 없으면 한 줄 옆에 도장 */
function FeedCard({ item, place }: { item: FeedItem; place: PlaceItem }) {
  const photoUrl = getPhotoUrl(item.photoCid);
  const stamp = (size: number) => (
    <PassportStamp
      locationId={place.id}
      locationName={place.name}
      region={place.regionName}
      timestamp={Math.floor(Date.parse(item.createdAt) / 1000)}
      size={size}
      onPhoto
    />
  );

  return (
    <article className="rounded-card bg-card border border-line overflow-hidden">
      {photoUrl && (
        <div className="relative aspect-[4/3] bg-bg">
          {/* eslint-disable-next-line @next/next/no-img-element -- IPFS 게이트웨이 이미지를 그대로 lazy 로드 */}
          <img src={photoUrl} alt={`${place.name} 방문 사진`} loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover" />
          <div className="absolute right-3 bottom-3">{stamp(84)}</div>
        </div>
      )}
      <div className="p-4 space-y-2.5">
        <div className="flex items-center gap-1.5 text-sm">
          <span className="font-semibold text-ink truncate">{item.nickname}</span>
          <span className="ml-auto shrink-0 text-xs text-muted">{formatKoreanDate(item.createdAt)}</span>
        </div>
        {(item.memo || !photoUrl) && (
          <div className="flex items-start gap-3">
            {item.memo && <p className="flex-1 min-w-0 text-sm text-ink leading-relaxed break-words">{item.memo}</p>}
            {!photoUrl && <div className="shrink-0 ml-auto">{stamp(72)}</div>}
          </div>
        )}
      </div>
    </article>
  );
}

/** 장소별 피드: 공개한 도장만 최신순 (로그인 없이 볼 수 있음) */
export default function PlaceFeedPage() {
  const params = useParams();
  const placeId = Number(params?.id);
  const { status: sessionStatus } = useSession();
  const { data: place, isPending: loadingPlace, isError: placeError, refetch: refetchPlace } = usePlace(placeId);
  const feed = usePlaceFeed(placeId);
  const items = feed.data?.pages.flatMap((page) => page.items) ?? [];

  if (loadingPlace && Number.isInteger(placeId) && placeId > 0) {
    return (
      <PageContainer>
        <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">
          피드를 불러오는 중이에요
        </p>
      </PageContainer>
    );
  }

  if (placeError) {
    return (
      <PageContainer>
        <div role="alert" className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-sm text-ink">장소 정보를 불러오지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.</p>
          <button type="button" onClick={() => void refetchPlace()} className="h-11 px-5 rounded-btn bg-ink text-white text-sm font-extrabold">
            다시 시도
          </button>
        </div>
      </PageContainer>
    );
  }

  if (!place) {
    return (
      <PageContainer>
        <div className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-base font-extrabold text-ink">지금은 없는 장소예요</p>
          <p className="text-sm text-muted">지도에서 장소를 다시 골라 주세요.</p>
          <Link href="/" className="inline-flex h-12 px-6 items-center rounded-btn bg-ink text-white text-sm font-extrabold">
            지도로 가기
          </Link>
        </div>
      </PageContainer>
    );
  }

  const canCheckIn = !place.hidden && (place.festival === null || place.festival.state === "ongoing");

  return (
    <PageContainer className="pb-28">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Link href="/" className="text-sm font-semibold text-muted">
            지도로 돌아가기
          </Link>
          <button
            type="button"
            onClick={() => void feed.refetch()}
            disabled={feed.isFetching}
            className="h-8 px-3 rounded-full border border-line text-xs font-semibold text-ink flex items-center gap-1 disabled:opacity-50"
          >
            <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
            {feed.isFetching ? "불러오는 중" : "새로 고침"}
          </button>
        </div>

        <header className="rounded-card bg-card border border-line p-5 space-y-2">
          <span className="flex items-center gap-1.5">
            <RegionTag region={place.regionName} />
            {place.festival && <FestivalBadge festival={place.festival} />}
          </span>
          <h1 className="text-2xl font-extrabold text-ink leading-tight">{place.name}</h1>
          {place.address && <p className="text-sm text-muted leading-relaxed">{place.address}</p>}
        </header>

        {feed.isPending ? (
          <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">
            방문 기록을 불러오는 중이에요
          </p>
        ) : feed.isError && items.length === 0 ? (
          <div role="alert" className="rounded-card bg-card border border-line p-8 text-center space-y-4">
            <p className="text-sm text-ink">방문 기록을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.</p>
            <button type="button" onClick={() => void feed.refetch()} className="h-11 px-5 rounded-btn bg-ink text-white text-sm font-extrabold">
              다시 시도
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-card bg-card border border-line p-8 text-center space-y-1.5">
            <p className="text-base font-extrabold text-ink">아직 공개된 기록이 없어요</p>
            <p className="text-sm text-muted">직접 가서 첫 도장을 찍어 보세요.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {items.map((item) => (
              <FeedCard key={item.id} item={item} place={place} />
            ))}
            {feed.hasNextPage && (
              <button
                type="button"
                onClick={() => void feed.fetchNextPage()}
                disabled={feed.isFetchingNextPage}
                className="w-full h-12 rounded-btn border border-line text-sm font-semibold text-ink disabled:opacity-50"
              >
                {feed.isFetchingNextPage ? "불러오는 중" : "더 보기"}
              </button>
            )}
          </div>
        )}
      </div>

      {/* 하단 탭바 바로 위에 고정 */}
      {canCheckIn && (
        <div className="fixed left-0 right-0 bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] sm:bottom-24 z-30 bg-card/95 backdrop-blur border-t border-line px-4 py-3">
          <div className="max-w-page mx-auto">
            <Link
              href={sessionStatus === "user" ? `/check-in/${place.id}` : "/login"}
              className="block w-full py-4 rounded-btn bg-point text-white text-center text-base font-extrabold"
            >
              {sessionStatus === "user" ? "직접 가서 도장 찍기" : "로그인하고 도장 모으기"}
            </Link>
          </div>
        </div>
      )}
    </PageContainer>
  );
}
