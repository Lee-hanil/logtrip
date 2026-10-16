"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Footprints, LocateFixed } from "lucide-react";
import { type CheckInResult, type PlaceItem } from "@/types";
import { BACKEND_URL } from "@/config/backend";
import { DEMO_MODE, MOCK_COORDS_KEY } from "@/config/demo";
import { CameraCapture } from "@/components/checkin/CameraCapture";
import { MasterBadge, NationwideBadge } from "@/components/MasterBadge";
import { PassportStamp } from "@/components/PassportStamp";
import { RegionTag } from "@/components/RegionTag";
import { FestivalBadge, formatFestivalPeriod } from "@/components/map/FestivalBadge";
import { formatDistance } from "@/components/map/SpotCard";
import { PageContainer } from "@/components/shell/PageContainer";
import { PASSPORT_QUERY_KEY } from "@/hooks/usePassport";
import { usePlace } from "@/hooks/usePlace";
import { SESSION_QUERY_KEY, useSession } from "@/hooks/useSession";
import { footprintMessage } from "@/utils/footprint";
import { calculateDistanceMeters } from "@/utils/haversine";

type Coords = { lat: number; lng: number };
type Step = "location" | "photo" | "memo";

const MEMO_MAX = 200;

const STEPS: { key: Step; label: string }[] = [
  { key: "location", label: "위치" },
  { key: "photo", label: "사진" },
  { key: "memo", label: "기록" },
];

// 사진이 장소와 잘 맞지 않을 때 서버가 권하는 재촬영 (도장은 아직 없음)
interface RetakeSuggestion {
  message: string;
  retakesLeft: number;
}

interface SubmitError {
  message: string;
  // 이 오류를 고치려면 돌아갈 단계
  step: Step | null;
}

function readSavedMockCoords(): Coords | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(MOCK_COORDS_KEY) ?? "null");
    if (typeof parsed?.lat === "number" && typeof parsed?.lng === "number") return { lat: parsed.lat, lng: parsed.lng };
  } catch {
    // ignore
  }
  return null;
}

function StepChips({ current }: { current: Step }) {
  const index = STEPS.findIndex((s) => s.key === current);
  return (
    <ol className="flex items-center gap-2" aria-label="체크인 단계">
      {STEPS.map((s, i) => (
        <li
          key={s.key}
          aria-current={i === index ? "step" : undefined}
          className={`h-8 px-3 rounded-full flex items-center text-xs font-semibold ${
            i === index ? "bg-ink text-white" : i < index ? "bg-point/10 text-point" : "bg-card border border-line text-muted"
          }`}
        >
          {s.label}
        </li>
      ))}
    </ol>
  );
}

/** 결과: 도장 slam + 발자국 +1 또는 못 받은 이유 + 첫 도장 환영 발자국 + 새 뱃지 + 오늘 남은 발자국 */
function ResultView({ place, result }: { place: PlaceItem; result: CheckInResult }) {
  const timestamp = Math.floor(Date.parse(result.stamp.createdAt) / 1000);
  const message = footprintMessage(result.footprint.status, result.footprint.reason, result.photo.reason);
  return (
    <div className="fixed inset-0 z-50 bg-bg flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-[400px] rounded-sheet bg-card border border-line p-8 text-center space-y-6">
        <div className="flex justify-center py-2">
          <PassportStamp
            locationId={place.id}
            locationName={place.name}
            region={place.regionName}
            timestamp={timestamp}
            size={168}
            slamAnimation
          />
        </div>
        <div className="space-y-2">
          <h2 className="text-2xl font-extrabold text-ink">도장을 받았어요</h2>
          <p className="text-sm text-muted">{place.name} 도장이 여권에 남았어요.</p>
        </div>

        {result.footprint.granted ? (
          <div
            className="sticker mx-auto inline-flex items-center gap-2 h-11 px-5 rounded-full bg-lemon text-base font-extrabold text-ink"
            style={{ "--tilt": "-2deg" } as React.CSSProperties}
          >
            <Footprints className="w-5 h-5" aria-hidden="true" />
            발자국 +1
          </div>
        ) : (
          message && (
            <div className="rounded-btn bg-bg px-4 py-3 space-y-1.5">
              {result.footprint.status === "pending" && (
                <span className="inline-flex h-6 px-2 rounded-full border border-line bg-card text-[11px] font-extrabold text-ink items-center">
                  확인 중
                </span>
              )}
              <p className="text-sm text-ink leading-relaxed">{message}</p>
            </div>
          )
        )}

        {result.welcome > 0 && (
          <div className="rounded-btn bg-bg px-4 py-3 space-y-2">
            <div
              className="sticker mx-auto inline-flex items-center gap-2 h-10 px-4 rounded-full bg-lemon text-sm font-extrabold text-ink tabular-nums"
              style={{ "--tilt": "2deg" } as React.CSSProperties}
            >
              <Footprints className="w-4 h-4" aria-hidden="true" />
              환영 발자국 +{result.welcome}
            </div>
            <p className="text-sm text-ink">첫 도장을 축하해요! 쿠폰 받기에 보태 쓰세요.</p>
          </div>
        )}

        {result.newBadges.length > 0 && (
          <div className="rounded-card border border-line p-4 space-y-4">
            <p className="text-base font-extrabold text-ink">새 뱃지를 받았어요!</p>
            <div className="flex flex-wrap justify-center gap-4">
              {result.newBadges.map((badge, i) =>
                badge.kind === "nationwide" ? (
                  <NationwideBadge key={`${badge.kind}:${badge.tier}`} title={badge.title} caption="전국을 누볐어요" />
                ) : (
                  <MasterBadge
                    key={`${badge.kind}:${badge.regionCode}:${badge.sigunguCode}:${badge.tier}`}
                    title={badge.title}
                    caption={badge.kind === "sigungu" ? "시·군·구 뱃지" : "새 단계"}
                    region={place.regionName}
                    tilt={i % 2 === 0 ? -3 : 3}
                  />
                )
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 text-left">
          <div className="rounded-card border border-line p-3">
            <p className="text-2xl font-extrabold text-ink tabular-nums">{result.balance}</p>
            <p className="text-xs text-muted">모은 발자국</p>
          </div>
          <div className="rounded-card border border-line p-3">
            <p className="text-2xl font-extrabold text-ink tabular-nums">
              {result.today.remaining}
              <span className="text-sm text-muted">/{result.today.limit}</span>
            </p>
            <p className="text-xs text-muted">오늘 남은 발자국</p>
          </div>
        </div>

        <div className="space-y-2.5">
          <Link href="/passport" className="block w-full py-4 rounded-btn bg-point text-white text-base font-extrabold">
            내 여권 보기
          </Link>
          <Link href="/" className="block w-full py-3.5 rounded-btn border border-line text-sm font-semibold text-ink">
            지도로 돌아가기
          </Link>
        </div>
      </div>
    </div>
  );
}

/**
 * 체크인: 위치 확인 → 앱 카메라 촬영(건너뛰기 가능) → 한 줄과 피드 공개 → 결과.
 * 거리·축제 기간·사진 검사는 서버(POST /check-ins)가 최종 판단하고, 여기서는 안내만 합니다.
 */
export default function CheckInPage() {
  const params = useParams();
  const placeId = Number(params?.id);
  const queryClient = useQueryClient();
  const { status: sessionStatus } = useSession();
  const { data: place, isPending: loadingPlace, isError: placeError, refetch: refetchPlace } = usePlace(placeId);

  const [step, setStep] = useState<Step>("location");
  const [coords, setCoords] = useState<Coords | null>(null);
  const [isMockMode, setIsMockMode] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const [photo, setPhoto] = useState<Blob | null>(null);
  const [skipPhotoAsked, setSkipPhotoAsked] = useState(false);
  const [memo, setMemo] = useState("");
  const [shared, setShared] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<SubmitError | null>(null);
  const [retake, setRetake] = useState<RetakeSuggestion | null>(null);
  const [result, setResult] = useState<CheckInResult | null>(null);

  const requestRealGps = () => {
    if (!("geolocation" in navigator)) {
      setGpsError("이 브라우저는 위치 기능을 쓸 수 없어요. 다른 브라우저로 열어 주세요.");
      return;
    }
    setGpsLoading(true);
    setGpsError(null);
    setIsMockMode(false);
    if (DEMO_MODE) localStorage.removeItem(MOCK_COORDS_KEY);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGpsLoading(false);
      },
      () => {
        setGpsError(
          DEMO_MODE
            ? "현재 위치를 가져오지 못했어요. 위치 권한을 허용하거나 데모 위치를 켜 주세요."
            : "현재 위치를 가져오지 못했어요. 브라우저 설정에서 위치 권한을 허용해 주세요."
        );
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  // 첫 위치: 데모 모드면 지도에서 켠 데모 위치를 이어받고, 아니면 실제 GPS
  useEffect(() => {
    if (DEMO_MODE) {
      const saved = readSavedMockCoords();
      if (saved) {
        setCoords(saved);
        setIsMockMode(true);
        return;
      }
    }
    requestRealGps();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (sessionStatus === "loading" || (loadingPlace && Number.isInteger(placeId) && placeId > 0)) {
    return (
      <PageContainer>
        <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">
          체크인을 준비하는 중이에요
        </p>
      </PageContainer>
    );
  }

  if (sessionStatus !== "user") {
    return (
      <PageContainer>
        <div className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-base font-extrabold text-ink">로그인하면 도장을 받을 수 있어요</p>
          <Link href="/login" className="inline-flex h-12 px-6 items-center rounded-btn bg-point text-white text-sm font-extrabold">
            로그인하고 도장 모으기
          </Link>
        </div>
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

  const festivalClosed = place.festival !== null && place.festival.state !== "ongoing";
  if (place.hidden) {
    return (
      <PageContainer>
        <div className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-base font-extrabold text-ink">지금은 도장을 받을 수 없는 장소예요</p>
          <p className="text-sm text-muted">이미 받은 도장은 여권에 그대로 남아 있어요. 지도에서 다른 장소를 골라 주세요.</p>
          <Link href="/" className="inline-flex h-12 px-6 items-center rounded-btn bg-ink text-white text-sm font-extrabold">
            지도로 가기
          </Link>
        </div>
      </PageContainer>
    );
  }
  const distance = coords ? calculateDistanceMeters(coords.lat, coords.lng, place.lat, place.lng) : null;
  const withinRadius = distance !== null && distance <= place.radiusMeter;

  const enableMockAtPlace = () => {
    if (!DEMO_MODE) return;
    const mock = { lat: place.lat, lng: place.lng };
    setCoords(mock);
    setIsMockMode(true);
    setGpsError(null);
    localStorage.setItem(MOCK_COORDS_KEY, JSON.stringify({ ...mock, placeId: place.id }));
  };

  // stampOnly: 재촬영 권유를 받고 "도장만 받기"를 고름 (발자국 없이 도장만)
  const submit = async (stampOnly = false) => {
    if (!coords || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    setRetake(null);
    const form = new FormData();
    form.append("placeId", String(place.id));
    form.append("lat", String(coords.lat));
    form.append("lng", String(coords.lng));
    form.append("memo", memo.trim());
    form.append("shared", String(shared));
    if (stampOnly) form.append("stampOnly", "true");
    if (photo) form.append("photo", photo, "photo.jpg");
    try {
      const res = await fetch(`${BACKEND_URL}/check-ins`, {
        method: "POST",
        credentials: "include",
        // multipart라 JSON 대신 이 헤더로 CSRF를 막음 (서버가 확인)
        headers: { "X-LogTrip-Client": "web" },
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof data.code === "string" ? data.code : "";
        if (code === "RETAKE_SUGGESTED") {
          setRetake({
            message: typeof data.error === "string" ? data.error : "장소가 잘 보이게 다시 찍어볼래요?",
            retakesLeft: typeof data.retakesLeft === "number" ? data.retakesLeft : 0,
          });
          return;
        }
        setSubmitError({
          message: typeof data.error === "string" ? data.error : "도장을 찍지 못했어요. 다시 시도해 주세요.",
          step: code === "OUT_OF_RANGE" ? "location" : code === "INVALID_PHOTO" ? "photo" : null,
        });
        if (res.status === 401) void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
        return;
      }
      setResult(data as CheckInResult);
      void queryClient.invalidateQueries({ queryKey: PASSPORT_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["feed", place.id] });
    } catch {
      setSubmitError({ message: "서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.", step: null });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageContainer>
      {result && <ResultView place={place} result={result} />}

      <div className="space-y-4">
        <Link href="/" className="inline-block text-sm font-semibold text-muted">
          지도로 돌아가기
        </Link>

        <header className="rounded-card bg-card border border-line p-5 space-y-2">
          <span className="flex items-center gap-1.5">
            <RegionTag region={place.regionName} />
            {place.festival && <FestivalBadge festival={place.festival} />}
          </span>
          <h1 className="text-2xl font-extrabold text-ink leading-tight">{place.name}</h1>
          {place.festival && (
            <p className="text-sm font-semibold text-ink tabular-nums">{formatFestivalPeriod(place.festival)}</p>
          )}
          {place.address && <p className="text-sm text-muted leading-relaxed">{place.address}</p>}
        </header>

        <StepChips current={step} />

        {/* 1. 위치 */}
        {step === "location" && (
          <section className="rounded-card bg-card border border-line p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-extrabold text-ink">내 위치</h2>
              <div className="flex items-center gap-2">
                {DEMO_MODE && (
                  <button
                    type="button"
                    onClick={isMockMode ? requestRealGps : enableMockAtPlace}
                    aria-pressed={isMockMode}
                    className={`h-8 px-3 rounded-full border text-xs font-semibold ${
                      isMockMode ? "bg-lemon border-lemon text-ink" : "bg-card border-line text-muted"
                    }`}
                  >
                    {isMockMode ? "데모 위치 사용 중" : "데모"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={requestRealGps}
                  disabled={gpsLoading}
                  className="h-8 px-3 rounded-full border border-line text-xs font-semibold text-ink flex items-center gap-1 disabled:opacity-50"
                >
                  <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
                  {gpsLoading ? "찾는 중" : "다시 찾기"}
                </button>
              </div>
            </div>

            {festivalClosed ? (
              <p className="text-sm text-ink">축제 기간에만 도장을 받을 수 있어요.</p>
            ) : distance === null ? (
              <p className="text-sm text-muted">내 위치를 확인하는 중이에요.</p>
            ) : withinRadius ? (
              <div className="space-y-0.5">
                <p className="text-lg font-extrabold text-ink">도장을 받을 수 있는 거리예요</p>
                <p className="text-sm text-muted tabular-nums">
                  장소까지 {formatDistance(distance)}, {place.radiusMeter}m 안이면 받을 수 있어요.
                </p>
              </div>
            ) : (
              <div className="space-y-0.5">
                <p className="text-lg font-extrabold text-ink tabular-nums">장소까지 {formatDistance(distance)} 남았어요</p>
                <p className="text-sm text-muted tabular-nums">{place.radiusMeter}m 안으로 가까이 가 주세요.</p>
              </div>
            )}
            {gpsError && <p className="text-sm text-danger">{gpsError}</p>}

            <button
              type="button"
              onClick={() => setStep("photo")}
              disabled={!withinRadius || festivalClosed}
              className="w-full py-4 rounded-btn bg-point text-white text-base font-extrabold disabled:opacity-40"
            >
              사진 찍으러 가기
            </button>
          </section>
        )}

        {/* 2. 사진 (앱 카메라만, 건너뛸 수 있음) */}
        {step === "photo" && (
          <section className="rounded-card bg-card border border-line p-5 space-y-4">
            <div className="space-y-1">
              <h2 className="text-base font-extrabold text-ink">지금 여기서 한 장</h2>
              <p className="text-sm text-muted">그 자리에서 찍은 사진이 있어야 발자국을 받아요.</p>
            </div>
            <CameraCapture
              photo={photo}
              onCapture={(blob) => {
                setPhoto(blob);
                setSkipPhotoAsked(false);
              }}
              onRetake={() => setPhoto(null)}
            />
            {photo ? (
              <button
                type="button"
                onClick={() => setStep("memo")}
                className="w-full py-4 rounded-btn bg-point text-white text-base font-extrabold"
              >
                이 사진으로 계속
              </button>
            ) : skipPhotoAsked ? (
              <div className="rounded-btn bg-bg p-4 space-y-3">
                <p className="text-sm text-ink leading-relaxed">사진이 없으면 도장만 받고 발자국은 받지 못해요.</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setSkipPhotoAsked(false)}
                    className="flex-1 h-11 rounded-btn border border-line text-sm font-semibold text-ink"
                  >
                    사진 찍을게요
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep("memo")}
                    className="flex-1 h-11 rounded-btn bg-ink text-white text-sm font-extrabold"
                  >
                    도장만 받기
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setSkipPhotoAsked(true)}
                className="w-full h-11 text-sm font-semibold text-muted underline underline-offset-4"
              >
                사진 없이 계속
              </button>
            )}
            <button type="button" onClick={() => setStep("location")} className="w-full h-10 text-sm font-semibold text-muted">
              위치로 돌아가기
            </button>
          </section>
        )}

        {/* 3. 한 줄 + 피드 공개 → 도장 찍기 */}
        {step === "memo" && (
          <section className="rounded-card bg-card border border-line p-5 space-y-4">
            <label className="block space-y-1.5">
              <span className="block text-base font-extrabold text-ink">여권에 남길 한 줄</span>
              <textarea
                rows={3}
                maxLength={MEMO_MAX}
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                placeholder={`${place.name}에서 남기고 싶은 한 줄 (안 써도 돼요)`}
                disabled={submitting}
                className="w-full p-3 text-sm bg-bg border border-line rounded-btn text-ink placeholder:text-muted focus:outline-none focus:border-point"
              />
              <span className="block text-right text-xs text-muted tabular-nums">
                {memo.length}/{MEMO_MAX}
              </span>
            </label>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <span id="share-label" className="text-sm font-semibold text-ink">
                  피드에 공개하기
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={shared}
                  aria-labelledby="share-label"
                  onClick={() => setShared((v) => !v)}
                  disabled={submitting}
                  className={`relative w-12 h-7 shrink-0 rounded-full disabled:opacity-40 ${shared ? "bg-point" : "bg-line"}`}
                >
                  <span
                    className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-sticker ${
                      shared ? "translate-x-5" : "translate-x-0"
                    }`}
                    aria-hidden="true"
                  />
                </button>
              </div>
              <p className="text-xs text-muted leading-relaxed">
                공개하면 이 장소 피드에 닉네임, 한 줄, 사진이 보여요. 나중에 여권에서 끌 수 있어요.
              </p>
            </div>

            {!photo && <p className="text-xs text-muted">사진 없이 찍어서 이번에는 도장만 받아요.</p>}

            {retake && (
              <div role="alert" className="rounded-btn bg-lemon/40 border border-lemon p-4 space-y-3">
                <p className="text-sm font-semibold text-ink leading-relaxed">{retake.message}</p>
                <p className="text-xs text-ink/70 tabular-nums">오늘 이 장소에서 {retake.retakesLeft}번 더 찍을 수 있어요.</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void submit(true)}
                    disabled={submitting}
                    className="flex-1 h-11 rounded-btn border border-line bg-card text-sm font-semibold text-ink disabled:opacity-40"
                  >
                    도장만 받기
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRetake(null);
                      setPhoto(null);
                      setStep("photo");
                    }}
                    disabled={submitting}
                    className="flex-1 h-11 rounded-btn bg-ink text-white text-sm font-extrabold disabled:opacity-40"
                  >
                    다시 찍기
                  </button>
                </div>
                <p className="text-xs text-ink/70">도장만 받으면 이번에는 발자국이 없어요.</p>
              </div>
            )}

            {submitError && (
              <div role="alert" className="rounded-btn bg-bg p-3.5 space-y-2.5">
                <p className="text-sm text-danger">{submitError.message}</p>
                {submitError.step && (
                  <button
                    type="button"
                    onClick={() => {
                      if (submitError.step === "photo") setPhoto(null);
                      setStep(submitError.step!);
                      setSubmitError(null);
                    }}
                    className="h-9 px-4 rounded-btn bg-ink text-white text-sm font-extrabold"
                  >
                    {submitError.step === "location" ? "위치 다시 확인" : "사진 다시 찍기"}
                  </button>
                )}
              </div>
            )}

            {!retake && (
              <button
                type="button"
                onClick={() => void submit()}
                disabled={submitting}
                className="w-full py-4 rounded-btn bg-point text-white text-base font-extrabold disabled:opacity-40"
              >
                {submitting ? "사진을 확인하고 도장을 찍는 중이에요" : "도장 찍기"}
              </button>
            )}
            <button
              type="button"
              onClick={() => setStep("photo")}
              disabled={submitting}
              className="w-full h-10 text-sm font-semibold text-muted"
            >
              사진으로 돌아가기
            </button>
          </section>
        )}
      </div>
    </PageContainer>
  );
}
