"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { Footprints } from "lucide-react";
import { type FootprintEntry, type MyStamp, type Passport, type PassportPlace, type RegionProgress } from "@/types";
import { BottomSheet } from "@/components/BottomSheet";
import { MasterBadge, NationwideBadge } from "@/components/MasterBadge";
import { RegionTag } from "@/components/RegionTag";
import { StampSticker } from "@/components/StampSticker";
import { StampProof } from "@/components/passport/StampProof";
import { PageContainer } from "@/components/shell/PageContainer";
import { useFootprintHistory, useMyPlaceStamps, usePassport, useToggleShare } from "@/hooks/usePassport";
import { useSession } from "@/hooks/useSession";
import { getRegionColor } from "@/theme/regions";
import { FOOTPRINT_REASON_SHORT, PHOTO_REJECT_TEXT } from "@/utils/footprint";
import { getPhotoUrl } from "@/utils/ipfs";

function formatKoreanDate(iso: string): string {
  return new Date(iso).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" });
}

function formatShortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" });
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

function ShareSwitch({ stamp }: { stamp: MyStamp }) {
  const toggle = useToggleShare();
  const shared = toggle.isPending ? !stamp.shared : stamp.shared;
  return (
    <span className="flex items-center gap-2">
      <span className="text-xs font-semibold text-muted">피드 공개</span>
      <button
        type="button"
        role="switch"
        aria-checked={shared}
        aria-label="피드에 공개"
        disabled={toggle.isPending}
        onClick={() => toggle.mutate({ id: stamp.id, shared: !stamp.shared })}
        className={`relative w-10 h-6 shrink-0 rounded-full disabled:opacity-60 ${shared ? "bg-point" : "bg-line"}`}
      >
        <span
          className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow-sticker ${shared ? "translate-x-4" : "translate-x-0"}`}
          aria-hidden="true"
        />
      </button>
    </span>
  );
}

/** 스티커를 누르면 열리는 시트: 그 장소의 내 도장 기록 최신순 (날짜, 사진, 한 줄, 발자국, 피드 공개) */
function PlaceHistory({ place }: { place: PassportPlace }) {
  const { data, isPending, isError, refetch } = useMyPlaceStamps(place.placeId);
  if (isPending) return <p className="text-sm text-muted">기록을 불러오는 중이에요</p>;
  if (isError) {
    return (
      <div role="alert" className="flex items-center justify-between gap-3 rounded-btn bg-bg px-3 py-2.5 text-sm text-ink">
        <span>기록을 불러오지 못했어요.</span>
        <button type="button" onClick={() => void refetch()} className="shrink-0 font-semibold underline underline-offset-4">
          다시 시도
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <ol className="space-y-3">
        {data.items.map((stamp) => {
          const photoUrl = getPhotoUrl(stamp.photoCid);
          return (
            <li key={stamp.id} className="rounded-card border border-line p-4 space-y-3">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="font-semibold text-ink">{formatKoreanDate(stamp.createdAt)}</span>
                {stamp.footprintStatus === "granted" ? (
                  <span className="h-6 px-2 rounded-full bg-lemon text-[11px] font-extrabold text-ink flex items-center gap-1">
                    <Footprints className="w-3 h-3" aria-hidden="true" />
                    발자국 +1
                  </span>
                ) : stamp.footprintStatus === "pending" ? (
                  <span className="h-6 px-2 rounded-full border border-ink text-[11px] font-extrabold text-ink flex items-center">
                    확인 중
                  </span>
                ) : (
                  stamp.footprintReason && (
                    <span className="h-6 px-2 rounded-full border border-line text-[11px] font-semibold text-muted flex items-center">
                      {FOOTPRINT_REASON_SHORT[stamp.footprintReason]}
                    </span>
                  )
                )}
              </div>
              {photoUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- IPFS 게이트웨이 이미지를 그대로 lazy 로드
                <img src={photoUrl} alt={`${place.name} 방문 사진`} loading="lazy" className="w-full max-h-72 object-cover rounded-btn bg-bg" />
              )}
              {stamp.memo && <p className="text-sm text-ink leading-relaxed break-words">{stamp.memo}</p>}
              {stamp.footprintStatus === "pending" && (
                <p className="text-xs text-muted">사진 확인 중이에요. 확인되면 발자국이 들어와요.</p>
              )}
              {stamp.footprintReason === "photo_rejected" && stamp.verifyReason && PHOTO_REJECT_TEXT[stamp.verifyReason] && (
                <p className="text-xs text-muted leading-relaxed">{PHOTO_REJECT_TEXT[stamp.verifyReason]}</p>
              )}
              <div className="flex justify-end">
                <ShareSwitch stamp={stamp} />
              </div>
              <StampProof stampId={stamp.id} />
            </li>
          );
        })}
      </ol>
      <Link
        href={`/feed/${place.placeId}`}
        className="block w-full py-3.5 rounded-btn border border-line text-center text-sm font-semibold text-ink"
      >
        이 장소의 피드 보기
      </Link>
    </div>
  );
}

const LEDGER_LABEL: Record<FootprintEntry["kind"], string> = {
  earn: "적립",
  spend: "쿠폰 받음",
  dev_grant: "테스트 지급",
  welcome: "첫 도장 환영",
};

/** 발자국: 잔액, 오늘 남은 수, 적립·사용 내역 */
function FootprintSection({ passport }: { passport: Passport }) {
  const history = useFootprintHistory();
  const entries = history.data?.pages.flatMap((page) => page.items) ?? [];
  const { balance, today } = passport.footprints;
  return (
    <section className="rounded-card bg-card border border-line p-4 space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-ink">발자국</h2>
          <p className="mt-1 text-xs text-muted">사진과 함께 처음 찍은 장소마다 1개, 하루 {today.limit}개까지 모여요.</p>
        </div>
        <span
          className="sticker shrink-0 inline-flex items-center gap-1.5 h-10 px-4 rounded-full bg-lemon text-lg font-extrabold text-ink tabular-nums"
          style={{ "--tilt": "3deg" } as React.CSSProperties}
        >
          <Footprints className="w-5 h-5" aria-hidden="true" />
          {balance}
        </span>
      </div>
      <p className="text-sm text-ink tabular-nums">
        오늘 {today.remaining}개 더 받을 수 있어요 <span className="text-muted">({today.used}/{today.limit})</span>
      </p>
      {passport.footprints.held > 0 && (
        <p className="flex items-center gap-2 text-sm text-ink tabular-nums">
          <span className="h-6 px-2 rounded-full bg-lemon text-[11px] font-extrabold flex items-center">홀드 중</span>
          쿠폰을 받는 중이라 발자국 {passport.footprints.held}개를 잡아 뒀어요. 받지 못하면 돌려드려요.
        </p>
      )}
      {passport.footprints.pending > 0 && (
        <p className="flex items-center gap-2 text-sm text-ink tabular-nums">
          <span className="h-6 px-2 rounded-full border border-ink text-[11px] font-extrabold flex items-center">확인 중</span>
          사진을 확인하고 있는 발자국 {passport.footprints.pending}개는 확인되면 들어와요.
        </p>
      )}

      {history.isError && entries.length === 0 ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-btn bg-bg px-3 py-2.5 text-sm text-ink">
          <span>내역을 불러오지 못했어요.</span>
          <button type="button" onClick={() => void history.refetch()} className="shrink-0 font-semibold underline underline-offset-4">
            다시 시도
          </button>
        </div>
      ) : entries.length > 0 ? (
        <ul className="divide-y divide-line border-t border-line">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-center gap-3 py-2.5 text-sm">
              <span className="w-12 shrink-0 text-xs text-muted tabular-nums">{formatShortDate(entry.createdAt)}</span>
              <span className="flex-1 min-w-0 truncate text-ink">
                {entry.placeName ?? entry.campaignTitle ?? LEDGER_LABEL[entry.kind]}
                {(entry.placeName || entry.campaignTitle) && <span className="text-muted"> {LEDGER_LABEL[entry.kind]}</span>}
              </span>
              <span className={`shrink-0 font-extrabold tabular-nums ${entry.amount > 0 ? "text-point" : "text-ink"}`}>
                {entry.amount > 0 ? `+${entry.amount}` : entry.amount}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        !history.isPending && <p className="text-sm text-muted">사진과 함께 도장을 찍으면 여기에 쌓여요.</p>
      )}
      {history.hasNextPage && (
        <button
          type="button"
          onClick={() => void history.fetchNextPage()}
          disabled={history.isFetchingNextPage}
          className="w-full h-11 rounded-btn border border-line text-sm font-semibold text-ink disabled:opacity-50"
        >
          {history.isFetchingNextPage ? "불러오는 중" : "내역 더 보기"}
        </button>
      )}
    </section>
  );
}

// 꼭 가볼 명소 = 서버 등급 S·A (마스터 조건)
function nextText(region: RegionProgress): string | null {
  const next = region.next;
  if (!next) return null;
  const title = `${region.shortName} ${next.label}`;
  if (next.remaining === 0 && next.remainingTop === 0) return `다음 도장을 찍으면 ${title} 뱃지를 받아요.`;
  if (next.remaining === 0) return `꼭 가볼 명소 ${next.remainingTop}곳을 더 찍으면 ${title}예요.`;
  const top = next.remainingTop > 0 ? ` 그중 꼭 가볼 명소 ${next.remainingTop}곳이 필요해요.` : "";
  return `${next.remaining}곳 더 가면 ${title}예요.${top}`;
}

function PassportBody({ passport, onOpenPlace }: { passport: Passport; onOpenPlace: (id: number) => void }) {
  const { regions, places, totals, sigungus, nationwide } = passport;
  // 도장이 있는 지역 (숨긴 장소·축제만 있어도 스티커는 보여 줌)
  const started = regions.filter((r) => places.some((p) => p.regionCode === r.code));
  const untouched = regions.filter((r) => !started.includes(r) && r.places > 0);
  const tiered = regions.filter((r) => r.tier !== null);

  // 다음 단계까지 남은 곳이 가장 적은 지역 (도장을 찍은 지역 중)
  const nextRegion = useMemo(() => {
    const candidates = regions.filter((r) => r.next && r.stamped > 0);
    if (candidates.length === 0) return null;
    const left = (r: RegionProgress) => Math.max(r.next!.remaining, r.next!.remainingTop);
    return candidates.reduce((best, r) => (left(r) < left(best) ? r : best));
  }, [regions]);

  if (places.length === 0) {
    return (
      <div className="space-y-5">
        <div className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-base font-extrabold text-ink">아직 도장이 없어요</p>
          <p className="text-sm text-muted">지도에서 가까운 장소를 골라 첫 도장을 찍어 보세요.</p>
          <Link href="/" className="inline-flex h-12 px-6 items-center rounded-btn bg-point text-white text-sm font-extrabold">
            지도에서 찾기
          </Link>
        </div>
        <FootprintSection passport={passport} />
      </div>
    );
  }

  const goal = nationwide.anyOf.map((c) => `${c.label} ${c.count}개`).join(" 또는 ");
  const reached = nationwide.anyOf.map((c) => `${c.label} ${c.reached}개`).join(", ");

  return (
    <div className="space-y-5">
      {/* 요약: 큰 숫자 두 개. 도장은 서로 다른 장소 수, 방문 횟수는 보조 문구로만 */}
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-card bg-card border border-line p-4">
          <p className="text-4xl font-extrabold text-ink tabular-nums leading-none">{totals.places}</p>
          <p className="mt-2 text-sm font-semibold text-ink">도장</p>
          <p className="mt-0.5 text-xs text-muted tabular-nums">총 방문 {totals.stamps}번</p>
        </div>
        <div className="rounded-card bg-card border border-line p-4">
          <p className="text-4xl font-extrabold text-ink tabular-nums leading-none">
            {started.length}
            <span className="text-xl text-muted">/{regions.length}</span>
          </p>
          <p className="mt-2 text-sm font-semibold text-ink">방문한 지역</p>
        </div>
      </div>

      <FootprintSection passport={passport} />

      {/* 뱃지: 지역마다 받은 가장 높은 단계 + 전국 일주, 다음 목표 */}
      <section className="rounded-card bg-card border border-line p-4 space-y-4">
        <h2 className="text-base font-extrabold text-ink">뱃지</h2>
        {(tiered.length > 0 || nationwide.earnedAt) && (
          <div className="flex flex-wrap items-center gap-4 pt-1">
            {nationwide.earnedAt && <NationwideBadge title={nationwide.title} caption={reached} />}
            {tiered.map((r, i) => {
              const tier = r.tiers.find((t) => t.tier === r.tier);
              return (
                <MasterBadge
                  key={r.code}
                  title={`${r.shortName} ${tier?.label ?? ""}`}
                  caption={tier ? `${tier.need}곳 완성` : "받음"}
                  region={r.shortName}
                  tilt={i % 2 === 0 ? -3 : 2}
                />
              );
            })}
          </div>
        )}
        <p className="text-sm text-muted leading-relaxed">
          {nextRegion
            ? `${nextRegion.shortName}에서 ${nextText(nextRegion)}`
            : tiered.length === 0
              ? "한 지역에서 서로 다른 장소의 도장을 모으면 첫발, 탐험가, 마스터 뱃지를 차례로 받아요."
              : "새 지역에서 도장을 모아 보세요."}
        </p>
        {!nationwide.earnedAt && (
          <p className="text-sm text-muted leading-relaxed tabular-nums">
            {goal}를 모으면 {nationwide.title} 뱃지가 붙어요. 지금 {reached}예요.
          </p>
        )}
      </section>

      {/* 시·군·구 마스터: 도장을 찍은 곳과 받은 곳 */}
      {sigungus.length > 0 && (
        <section className="rounded-card bg-card border border-line p-4 space-y-3">
          <div>
            <h2 className="text-base font-extrabold text-ink">시·군·구 마스터</h2>
            <p className="mt-1 text-xs text-muted">관광지가 많은 시·군·구에서 정해진 곳 수를 채우면 받아요.</p>
          </div>
          <ul className="divide-y divide-line border-t border-line">
            {sigungus.map((s) => {
              const regionName = regions.find((r) => r.code === s.regionCode)?.shortName ?? "";
              const color = getRegionColor(regionName);
              return (
                <li key={`${s.regionCode}:${s.code}`} className="flex items-center gap-3 py-2.5 text-sm">
                  <span className="w-2 h-2 shrink-0 rounded-full" style={{ backgroundColor: color.fill }} aria-hidden="true" />
                  <span className="flex-1 min-w-0 truncate text-ink">
                    {s.title}
                    <span className="text-muted"> {regionName}</span>
                  </span>
                  {s.earnedAt ? (
                    <span className="h-6 px-2 rounded-full bg-lemon text-[11px] font-extrabold text-ink flex items-center">받음</span>
                  ) : (
                    <span className="shrink-0 font-semibold text-ink tabular-nums">
                      {s.stamped}/{s.need}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* 지역별 스티커 섹션 (서버의 지역 순서) */}
      {started.map((region) => {
        const color = getRegionColor(region.shortName);
        const regionPlaces = places.filter((p) => p.regionCode === region.code);
        const goalNeed = region.next ? region.tiers.find((t) => t.tier === region.next!.tier)!.need : region.tiers.at(-1)?.need ?? 0;
        const ratio = goalNeed > 0 ? Math.min(1, region.stamped / goalNeed) : 0;
        const tierLabel = region.tiers.find((t) => t.tier === region.tier)?.label;
        const hint = nextText(region);
        return (
          <section key={region.code} className="rounded-card bg-card border border-line p-4 sm:p-5 space-y-5">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <h2
                  className="inline-flex items-center h-8 px-3.5 rounded-full text-base font-extrabold"
                  style={{ backgroundColor: color.fill, color: color.on }}
                >
                  {region.shortName}
                </h2>
                <span className="flex items-center gap-2 text-sm font-semibold text-ink tabular-nums">
                  {tierLabel && (
                    <span className="h-6 px-2 rounded-full bg-lemon text-[11px] font-extrabold text-ink flex items-center">{tierLabel}</span>
                  )}
                  {goalNeed > 0 && `${Math.min(region.stamped, goalNeed)}/${goalNeed}`}
                </span>
              </div>
              {goalNeed > 0 && (
                <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: color.tint }} aria-hidden="true">
                  <div className="h-full rounded-full" style={{ width: `${Math.round(ratio * 100)}%`, backgroundColor: color.fill }} />
                </div>
              )}
              <p className="flex flex-wrap items-center gap-2 text-xs text-muted leading-relaxed tabular-nums">
                <span>{hint ?? (region.tier === "master" ? "이 지역 마스터를 모두 채웠어요." : "지금은 이 지역에 지도에 있는 관광지가 없어요.")}</span>
                {region.festivalStamped > 0 && (
                  <span className="h-5 px-2 rounded-full border border-line text-[11px] font-semibold text-ink flex items-center">
                    축제 도장 +{region.festivalStamped}
                  </span>
                )}
              </p>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-4 gap-x-2 gap-y-5 justify-items-center">
              {regionPlaces.map((place) => (
                <StampSticker key={place.placeId} place={place} region={region.shortName} onOpen={() => onOpenPlace(place.placeId)} />
              ))}
            </div>
          </section>
        );
      })}

      {untouched.length > 0 && (
        <p className="text-sm text-muted">
          아직 도장이 없는 지역 {untouched.length}곳: {untouched.map((r) => r.shortName).join(", ")}
        </p>
      )}
    </div>
  );
}

export default function PassportPage() {
  const { status: sessionStatus } = useSession();
  const isLoggedIn = sessionStatus === "user";
  const { data: passport, isPending, isError, refetch } = usePassport(isLoggedIn);

  // 표지: "closed"(표지) -> "opening"(열림 연출 1회) -> "opened"(내지)
  const [coverState, setCoverState] = useState<"closed" | "opening" | "opened">("closed");
  const [openPlaceId, setOpenPlaceId] = useState<number | null>(null);
  const closeSheet = useCallback(() => setOpenPlaceId(null), []);

  const handleOpenCover = () => {
    if (coverState !== "closed") return;
    const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setCoverState(reduced ? "opened" : "opening");
  };

  const openPlace = passport?.places.find((p) => p.placeId === openPlaceId) ?? null;
  const openRegion = openPlace ? passport?.regions.find((r) => r.code === openPlace.regionCode)?.shortName : null;

  const body = (() => {
    if (sessionStatus === "loading" || (isLoggedIn && isPending)) {
      return (
        <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">
          도장을 불러오는 중이에요
        </p>
      );
    }
    if (!isLoggedIn) {
      return (
        <div className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-base font-extrabold text-ink">로그인하면 모은 도장이 보여요</p>
          <Link href="/login" className="inline-flex h-12 px-6 items-center rounded-btn bg-point text-white text-sm font-extrabold">
            로그인하고 도장 모으기
          </Link>
        </div>
      );
    }
    if (isError || !passport) {
      return (
        <div role="alert" className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-sm text-ink leading-relaxed">여권을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.</p>
          <button type="button" onClick={() => void refetch()} className="h-11 px-5 rounded-btn bg-ink text-white text-sm font-extrabold">
            다시 시도
          </button>
        </div>
      );
    }
    return <PassportBody passport={passport} onOpenPlace={setOpenPlaceId} />;
  })();

  return (
    <PageContainer>
      <div className="relative">
        {coverState !== "opened" && (
          <PassportCover opening={coverState === "opening"} onOpen={handleOpenCover} onOpened={() => setCoverState("opened")} />
        )}

        {coverState !== "closed" && (
          <div className="space-y-5">
            <h1 className="text-2xl font-extrabold text-ink">내 여권</h1>
            {body}
          </div>
        )}
      </div>

      <BottomSheet
        open={openPlace !== null}
        onClose={closeSheet}
        title={
          openPlace && (
            <div className="space-y-1.5">
              <RegionTag region={openRegion} />
              <p className="text-xl font-extrabold text-ink leading-tight">{openPlace.name}</p>
              <p className="text-xs text-muted tabular-nums">방문 {openPlace.visits}번</p>
            </div>
          )
        }
      >
        {openPlace && <PlaceHistory place={openPlace} />}
      </BottomSheet>
    </PageContainer>
  );
}
