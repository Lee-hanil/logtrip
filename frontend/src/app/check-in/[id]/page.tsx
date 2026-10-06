"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  useAccount,
  useConnect,
  useSwitchChain,
  useReadContract,
  useWriteContract,
  useWaitForTransactionReceipt,
} from "wagmi";
import { sepolia } from "wagmi/chains";
import { type LocationItem, type VerifyVisitResponse } from "@/types";
import { calculateDistanceMeters } from "@/utils/haversine";
import {
  TRAVEL_LOG_ADDRESS,
  TRAVEL_LOG_ABI,
  SEPOLIA_CHAIN_ID,
} from "@/config/contract";
import { PassportStamp } from "@/components/PassportStamp";
import { PastedPhoto } from "@/components/PastedPhoto";
import { LocationsStatus } from "@/components/LocationsStatus";
import { useLocations } from "@/hooks/useLocations";
import { getLocationName } from "@/utils/locationName";
import { RegionTag } from "@/components/RegionTag";
import { MAX_PHOTO_BYTES, isAcceptedPhotoType, resizePhotoToJpeg } from "@/utils/image";
import { PageContainer } from "@/components/shell/PageContainer";

// 도장 찍기 진행 단계: 사진 업로드 -> 서명 받기 -> 지갑 승인 -> 블록 확정
type StampStep = "idle" | "uploading" | "signing" | "wallet";

const PROGRESS_STEPS = [
  { key: "uploading", label: "사진 업로드 중" },
  { key: "signing", label: "서명 받는 중" },
  { key: "wallet", label: "지갑 승인 대기" },
  { key: "confirming", label: "블록 확정 대기" },
] as const;

type FlowErrorKind = "photo-format" | "photo-size" | "photo-upload" | "general";

interface FlowError {
  kind: FlowErrorKind;
  message: string;
}

const PHOTO_FORMAT_ERROR = "JPG, PNG, WEBP 사진만 올릴 수 있어요. 다른 사진을 고르세요.";
const PHOTO_SIZE_ERROR = "사진이 5MB를 넘어요. 더 작은 사진을 고르세요.";
const PHOTO_UPLOAD_ERROR = "사진을 올리지 못했어요. 네트워크를 확인하고 다시 누르세요.";

class FlowFailure extends Error {
  constructor(public kind: FlowErrorKind, message: string) {
    super(message);
  }
}

/**
 * 에러 상황을 사과 없이 원인과 해결 방법으로 안내하는 한국어 변환 함수
 */
function parseTransactionError(error: unknown, currentChainId?: number): string {
  if (currentChainId && currentChainId !== SEPOLIA_CHAIN_ID) {
    return "연결된 네트워크가 Sepolia가 아닙니다. 지갑에서 Sepolia로 전환한 뒤 다시 시도하세요.";
  }

  const rawMessage =
    (error as any)?.shortMessage ||
    (error as any)?.details ||
    (error as any)?.message ||
    String(error || "");

  const lower = rawMessage.toLowerCase();

  if (
    lower.includes("user rejected") ||
    lower.includes("user denied") ||
    lower.includes("rejected the request") ||
    (error as any)?.code === 4001
  ) {
    return "지갑에서 트랜잭션 승인을 취소했어요. 도장을 찍으려면 다시 버튼을 눌러 승인하세요.";
  }

  if (lower.includes("signature expired")) {
    return "위치 확인 서명의 유효시간 5분이 지났어요. 다시 시도하면 새 서명을 받아요.";
  }

  if (lower.includes("nonce already used")) {
    return "이미 도장을 찍는 데 사용한 서명이에요. 다시 시도하면 새 서명을 받아요.";
  }

  if (lower.includes("invalid signature") || lower.includes("ecdsainvalidsignature")) {
    return "서명한 지갑 주소와 현재 지갑 주소가 달라요. 같은 지갑으로 다시 시도하세요.";
  }

  return `트랜잭션을 처리하지 못했어요. 네트워크 상태를 확인하고 다시 시도하세요. (${rawMessage})`;
}

export default function CheckInPage() {
  const params = useParams();
  const locationId = Number(params?.id || 1);

  const { address, isConnected, chainId } = useAccount();
  const { connectors, connect, isPending: isConnecting } = useConnect();
  const { switchChain, isPending: isSwitching } = useSwitchChain();

  const isWrongNetwork = isConnected && chainId !== SEPOLIA_CHAIN_ID;

  const {
    isLoading: loadingLocations,
    isError: locationsError,
    isRetrying: retryingLocations,
    retry: retryLocations,
    getLocation,
  } = useLocations();
  const location = getLocation(locationId) ?? null;

  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [isMockMode, setIsMockMode] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const [memo, setMemo] = useState("");
  const [stampedTimestamp, setStampedTimestamp] = useState<number>(() =>
    Math.floor(Date.now() / 1000)
  );

  // 사진 선택 / 미리보기 / 업로드 완료 CID (같은 사진이면 재시도 시 다시 올리지 않음)
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [uploadedPhoto, setUploadedPhoto] = useState<{ file: File; cid: string } | null>(null);

  const [step, setStep] = useState<StampStep>("idle");
  const [flowError, setFlowError] = useState<FlowError | null>(null);

  const { data: alreadyVisited, refetch: refetchVisited } = useReadContract({
    address: TRAVEL_LOG_ADDRESS,
    abi: TRAVEL_LOG_ABI,
    functionName: "hasVisited",
    args: address ? [address, BigInt(locationId)] : undefined,
    query: {
      enabled: Boolean(address && locationId),
    },
  });

  const { data: txHash, writeContractAsync, reset: resetWrite } = useWriteContract();

  const {
    isLoading: isWaitingBlockConfirmation,
    isSuccess: isTxConfirmed,
    error: receiptError,
  } = useWaitForTransactionReceipt({
    hash: txHash,
    chainId: SEPOLIA_CHAIN_ID,
  });

  // 초기 GPS 좌표 로드 (명소 정보는 useLocations에서 가져옴)
  useEffect(() => {
    if (typeof window === "undefined") return;

    const searchParams = new URLSearchParams(window.location.search);
    const mockLat = searchParams.get("mockLat");
    const mockLng = searchParams.get("mockLng");

    if (mockLat && mockLng && !isNaN(Number(mockLat)) && !isNaN(Number(mockLng))) {
      setUserCoords({ lat: Number(mockLat), lng: Number(mockLng) });
      setIsMockMode(true);
      return;
    }

    const savedMock = localStorage.getItem("logtrip_mock_coords");
    if (savedMock) {
      try {
        const parsed = JSON.parse(savedMock);
        if (typeof parsed.lat === "number" && typeof parsed.lng === "number") {
          setUserCoords({ lat: parsed.lat, lng: parsed.lng });
          setIsMockMode(true);
          return;
        }
      } catch {
        // ignore
      }
    }

    requestRealGps();
  }, []);

  const requestRealGps = () => {
    if (typeof window === "undefined" || !("geolocation" in navigator)) {
      setGpsError("브라우저에서 위치 기능을 사용할 수 없어요. 모의 위치를 켜서 시도하세요.");
      return;
    }

    setGpsLoading(true);
    setGpsError(null);
    setIsMockMode(false);
    localStorage.removeItem("logtrip_mock_coords");

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        setGpsLoading(false);
      },
      () => {
        setGpsError("현재 위치를 가져오지 못했어요. 위치 권한을 허용하거나 모의 위치를 켜세요.");
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const disableMock = () => {
    // 지도에서 넘어온 ?mockLat=&mockLng= 를 지워 새로고침해도 다시 켜지지 않게 함
    window.history.replaceState(null, "", window.location.pathname);
    requestRealGps();
  };

  const enableMockAtCurrentLocation = () => {
    if (!location) return;
    const mockCoords = { lat: location.lat, lng: location.lng };
    setUserCoords(mockCoords);
    setIsMockMode(true);
    setGpsError(null);
    localStorage.setItem(
      "logtrip_mock_coords",
      JSON.stringify({ ...mockCoords, locationId: location.id })
    );
  };

  // 미리보기 URL 생성/해제
  useEffect(() => {
    if (!photoFile) {
      setPhotoPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(photoFile);
    setPhotoPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photoFile]);

  useEffect(() => {
    if (isTxConfirmed) {
      setStampedTimestamp(Math.floor(Date.now() / 1000));
      refetchVisited();
    }
  }, [isTxConfirmed, refetchVisited]);

  const distanceMeters =
    userCoords && location
      ? calculateDistanceMeters(userCoords.lat, userCoords.lng, location.lat, location.lng)
      : null;

  const isWithinRadius =
    distanceMeters !== null && location ? distanceMeters <= location.radiusMeter : false;

  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000";

  const isBusy = step !== "idle" || isWaitingBlockConfirmation;
  const currentProgressKey = step !== "idle" ? step : isWaitingBlockConfirmation ? "confirming" : null;

  // 사진 선택: 형식만 먼저 확인하고, 크기는 축소 후 확인
  const handlePhotoChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (!isAcceptedPhotoType(file.type)) {
      setFlowError({ kind: "photo-format", message: PHOTO_FORMAT_ERROR });
      return;
    }

    setFlowError(null);
    setPhotoFile(file);
  };

  const openPhotoPicker = () => photoInputRef.current?.click();

  // 1단계: 브라우저에서 줄인 사진을 백엔드 /upload로 올리고 CID를 받음
  const uploadPhoto = async (file: File): Promise<string> => {
    if (uploadedPhoto?.file === file) return uploadedPhoto.cid;

    let resized: Blob;
    try {
      resized = await resizePhotoToJpeg(file);
    } catch {
      throw new FlowFailure("photo-format", "사진을 읽지 못했어요. JPG, PNG, WEBP 사진을 고르세요.");
    }
    if (resized.size > MAX_PHOTO_BYTES) {
      throw new FlowFailure("photo-size", PHOTO_SIZE_ERROR);
    }

    const formData = new FormData();
    formData.append("photo", resized, "photo.jpg");

    let response: Response;
    try {
      response = await fetch(`${backendUrl}/upload`, { method: "POST", body: formData });
    } catch {
      throw new FlowFailure("photo-upload", PHOTO_UPLOAD_ERROR);
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 400) throw new FlowFailure("photo-format", PHOTO_FORMAT_ERROR);
      if (response.status === 413) throw new FlowFailure("photo-size", PHOTO_SIZE_ERROR);
      if (response.status === 429) {
        throw new FlowFailure(
          "photo-upload",
          data.error || "사진 업로드 횟수 제한을 넘었어요. 10분 뒤 다시 시도하세요."
        );
      }
      // 서버 설정 문제(500), Pinata 실패(502) 등은 서버가 알려준 원인을 그대로 보여줌
      throw new FlowFailure("photo-upload", data.error || PHOTO_UPLOAD_ERROR);
    }
    if (typeof data.cid !== "string" || !data.cid) {
      throw new FlowFailure("photo-upload", PHOTO_UPLOAD_ERROR);
    }

    setUploadedPhoto({ file, cid: data.cid });
    return data.cid;
  };

  // 2단계: 백엔드 위치 확인 + 서명 발급 (요청 형식은 기존과 동일)
  const requestVisitSignature = async (
    userAddress: `0x${string}`,
    target: LocationItem,
    coords: { lat: number; lng: number }
  ): Promise<VerifyVisitResponse> => {
    let response: Response;
    try {
      response = await fetch(`${backendUrl}/verify-visit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          userAddress,
          locationId: target.id,
          lat: coords.lat,
          lng: coords.lng,
        }),
      });
    } catch {
      throw new FlowFailure(
        "general",
        "위치 확인 서버에 연결하지 못했어요. 백엔드 서버 실행 상태를 확인하세요."
      );
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (response.status === 403) {
        const allowedRadius = data.allowedRadiusMeter ?? target.radiusMeter;
        throw new FlowFailure(
          "general",
          `명소에서 ${allowedRadius}m 넘게 떨어져 있어요. 더 가까이 가서 다시 시도하세요.`
        );
      }
      throw new FlowFailure("general", data.error || "위치 확인에 실패했어요. 다시 시도하세요.");
    }

    return {
      nonce: data.nonce,
      deadline: data.deadline,
      signature: data.signature,
    };
  };

  // 도장 찍기: 사진 업로드 -> 서명 받기 -> recordVisit (서명 유효시간 5분이라 업로드를 먼저 끝냄)
  const handleStamp = async () => {
    if (isBusy) return;
    resetWrite();

    if (!isConnected || !address) {
      setFlowError({ kind: "general", message: "지갑이 연결되어 있지 않아요. 먼저 지갑을 연결하세요." });
      return;
    }
    if (chainId !== SEPOLIA_CHAIN_ID) {
      setFlowError({ kind: "general", message: "연결된 네트워크가 Sepolia가 아닙니다. Sepolia로 전환하세요." });
      return;
    }
    if (!userCoords || !location) {
      setFlowError({ kind: "general", message: "아직 현재 위치 좌표를 확인하지 못했어요. 내 위치를 새로고침하세요." });
      return;
    }
    if (!photoFile) {
      setFlowError({ kind: "general", message: "도장 옆에 붙일 사진을 먼저 고르세요." });
      return;
    }
    if (!memo.trim()) {
      setFlowError({ kind: "general", message: "여권에 남길 짧은 기록을 적어주세요." });
      return;
    }

    setFlowError(null);

    try {
      setStep("uploading");
      const cid = await uploadPhoto(photoFile);

      setStep("signing");
      const signed = await requestVisitSignature(address, location, userCoords);

      setStep("wallet");
      try {
        await writeContractAsync({
          chainId: SEPOLIA_CHAIN_ID,
          address: TRAVEL_LOG_ADDRESS,
          abi: TRAVEL_LOG_ABI,
          functionName: "recordVisit",
          args: [
            BigInt(location.id),
            cid,
            memo.trim(),
            BigInt(signed.nonce),
            BigInt(signed.deadline),
            signed.signature,
          ],
        });
      } catch (err) {
        throw new FlowFailure("general", parseTransactionError(err, chainId));
      }
    } catch (err) {
      setFlowError(
        err instanceof FlowFailure
          ? { kind: err.kind, message: err.message }
          : { kind: "general", message: "도장을 찍지 못했어요. 다시 시도하세요." }
      );
    } finally {
      setStep("idle");
    }
  };

  const displayedError: FlowError | null =
    flowError ||
    (receiptError ? { kind: "general", message: parseTransactionError(receiptError, chainId) } : null);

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

  if (!location) {
    return (
      <div className="max-w-[390px] mx-auto w-full px-4 py-12 text-center space-y-4">
        <p className="text-sm text-ink-black">
          {getLocationName(null, locationId)}예요. 지도에서 명소를 다시 고르세요.
        </p>
        <Link
          href="/"
          className="inline-block px-4 py-2 bg-cover-navy text-paper text-xs font-semibold rounded-[2px]"
        >
          지도로 돌아가기
        </Link>
      </div>
    );
  }

  return (
    <PageContainer>
      {/* 체크인 트랜잭션 확정 시: 전체 화면에 도장이 위에서 쾅 찍히는 연출 */}
      {isTxConfirmed && txHash && (
        <div className="fixed inset-0 z-50 bg-paper passport-guilloche-sheet flex flex-col items-center justify-center p-6 text-center">
          <div className="max-w-[390px] w-full border-2 border-cover-navy bg-paper p-8 space-y-6">
            {/* 위에서 쾅 찍히는 명소 도장 (120% -> 100%, 0.25s, 살짝 흔들린 뒤 정지) */}
            <div className="py-4 flex items-center justify-center">
              <div className="scale-125">
                <PassportStamp
                  locationId={location.id}
                  locationName={location.name}
                  timestamp={stampedTimestamp}
                  slamAnimation={true}
                />
              </div>
            </div>

            <div className="space-y-2">
              <h2 className="font-display text-3xl tracking-tight text-ink-black">
                도장이 찍혔어요
              </h2>
              <p className="text-xs text-ink-black/80 max-w-[40ch] mx-auto">
                {location.name} 방문 기록이 온체인 여권에 날인되었습니다.
              </p>
            </div>

            <div className="space-y-3 pt-2">
              <Link
                href="/passport"
                className="block w-full py-3 bg-cover-navy text-paper text-sm font-bold rounded-[2px]"
              >
                내 여권 보기
              </Link>

              <a
                href={`https://sepolia.etherscan.io/tx/${txHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block font-mono text-[11px] text-ink-black/60 underline underline-offset-4"
              >
                Etherscan에서 트랜잭션 확인 ({txHash.slice(0, 10)}...)
              </a>
            </div>
          </div>
        </div>
      )}

      {/* 모바일(390px) 기준, 데스크톱에서는 여권 단일 면 폭(480px)으로 제한 */}
      <div className="max-w-[480px] mx-auto border-2 border-cover-navy bg-paper passport-guilloche-sheet">
        {/* 상단 명소 헤더 */}
        <header className="p-5 border-b-2 border-cover-navy bg-paper/90 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <Link href="/" className="text-ink-black/70 underline underline-offset-4">
              지도로 돌아가기
            </Link>
            <span className="font-mono text-xs text-ink-black">
              {Boolean(alreadyVisited) ? "방문 도장 있음" : "첫 방문"}
            </span>
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h1 className="font-display text-3xl tracking-tight text-ink-black">
                {location.name}
              </h1>
              <RegionTag region={location.region} />
            </div>
            <p className="text-xs text-ink-black/80 mt-1 max-w-[40ch] leading-relaxed">
              {location.description}
            </p>
          </div>
        </header>

        {/* 지갑 미연결 / 네트워크 불일치 안내 */}
        {!isConnected ? (
          <div className="p-5 border-b border-guilloche bg-paper flex items-center justify-between gap-3">
            <p className="text-xs text-ink-black max-w-[40ch]">
              도장을 찍으려면 먼저 지갑을 연결하세요.
            </p>
            <button
              type="button"
              onClick={() => connect({ connector: connectors[0] })}
              disabled={isConnecting}
              className="px-3 py-2 bg-cover-navy text-paper text-xs font-semibold rounded-[2px] shrink-0"
            >
              {isConnecting ? "연결 중" : "지갑 연결하기"}
            </button>
          </div>
        ) : isWrongNetwork ? (
          <div className="p-5 border-b border-guilloche bg-ink-red text-paper flex items-center justify-between gap-3">
            <p className="text-xs max-w-[40ch]">
              네트워크가 Sepolia가 아닙니다. Sepolia로 전환하세요.
            </p>
            <button
              type="button"
              onClick={() => switchChain({ chainId: sepolia.id })}
              disabled={isSwitching}
              className="px-3 py-2 bg-paper text-ink-black text-xs font-semibold rounded-[2px] shrink-0"
            >
              {isSwitching ? "전환 중" : "Sepolia로 전환하기"}
            </button>
          </div>
        ) : null}

        {/* 1단계: 현재 위치 확인 및 서명 발급 */}
        <section className="p-5 border-b border-guilloche space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg text-ink-black">1. 위치 확인</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={requestRealGps}
                disabled={gpsLoading}
                className="px-2 py-1 border border-guilloche text-[11px] text-ink-black bg-paper rounded-[2px]"
              >
                {gpsLoading ? "확인 중" : "내 위치 새로고침"}
              </button>
              <button
                type="button"
                onClick={isMockMode ? disableMock : enableMockAtCurrentLocation}
                aria-pressed={isMockMode}
                className={`px-2 py-1 border text-[11px] font-mono rounded-[2px] ${
                  isMockMode
                    ? "bg-cover-navy text-foil-gold border-cover-navy"
                    : "bg-paper text-ink-black border-guilloche"
                }`}
              >
                {isMockMode ? "모의 위치 켜짐" : "모의 위치 꺼짐"}
              </button>
            </div>
          </div>

          {/* 좌표 및 거리 데이터 표 */}
          <div className="border border-guilloche bg-paper p-3 space-y-1.5 font-mono text-xs">
            <div className="flex justify-between">
              <span className="font-sans text-ink-black/70">명소 좌표</span>
              <span>
                {location.lat.toFixed(4)}, {location.lng.toFixed(4)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-ink-black/70">내 좌표</span>
              <span>
                {userCoords
                  ? `${userCoords.lat.toFixed(4)}, ${userCoords.lng.toFixed(4)}`
                  : "확인 중"}
              </span>
            </div>
            <div className="flex justify-between pt-1 border-t border-guilloche/50">
              <span className="font-sans text-ink-black/70">떨어진 거리</span>
              <span
                className={`font-semibold ${
                  isWithinRadius ? "text-ink-teal" : "text-ink-red"
                }`}
              >
                {distanceMeters !== null
                  ? `${distanceMeters}m (허용 ${location.radiusMeter}m)`
                  : "계산 중"}
              </span>
            </div>
          </div>

          {gpsError && (
            <p className="text-xs text-ink-red max-w-[40ch]">{gpsError}</p>
          )}

          <p className="text-[11px] text-ink-black/70 max-w-[40ch]">
            도장 찍기를 누르면 이 위치로 서버 확인을 받아요.
          </p>
        </section>

        {/* 2단계: 사진 + 메모 작성 후 도장 찍기 (업로드 -> 서명 -> recordVisit) */}
        <section className="p-5 space-y-4">
          <h2 className="font-display text-lg text-ink-black">2. 사진과 기록 남기기</h2>

          {/* 사진 선택(필수) 및 미리보기 */}
          <div className="space-y-2">
            <span className="block text-xs text-ink-black/80">
              도장 옆에 붙일 사진 <span className="text-ink-red">(필수)</span>
            </span>
            <input
              ref={photoInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handlePhotoChange}
              disabled={isBusy}
              className="sr-only"
              aria-label="도장 옆에 붙일 사진 고르기"
            />

            {photoPreviewUrl ? (
              <div className="flex items-end gap-5 pt-3 pl-2">
                <PastedPhoto
                  src={photoPreviewUrl}
                  alt={`${location.name} 사진 미리보기`}
                  locationId={location.id}
                  timestamp={stampedTimestamp}
                  className="w-32 h-40"
                />
                <div className="space-y-1.5">
                  {uploadedPhoto?.file === photoFile && (
                    <p className="font-mono text-[11px] text-ink-teal">업로드 완료</p>
                  )}
                  <button
                    type="button"
                    onClick={openPhotoPicker}
                    disabled={isBusy}
                    className="px-3 py-2 border border-guilloche bg-paper text-xs text-ink-black rounded-[2px] disabled:opacity-40"
                  >
                    다른 사진 고르기
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={openPhotoPicker}
                disabled={isBusy}
                className="w-full max-w-[40ch] py-6 border border-dashed border-cover-navy/60 bg-paper text-xs text-ink-black rounded-[2px] disabled:opacity-40"
              >
                사진 고르기
                <span className="block mt-1 font-mono text-[11px] text-ink-black/60">
                  JPG · PNG · WEBP
                </span>
              </button>
            )}
          </div>

          <div>
            <label className="block text-xs text-ink-black/80 mb-1.5">
              비자 페이지에 남길 한줄 기록
            </label>
            <textarea
              rows={3}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder={`${location.name}에서 남길 짧은 기록을 적어주세요.`}
              disabled={isBusy}
              className="w-full p-3 text-sm bg-paper border border-guilloche rounded-[2px] focus:outline-none focus:border-cover-navy text-ink-black max-w-[40ch]"
            />
          </div>

          {/* 진행 단계: 사진 업로드 중 -> 서명 받는 중 -> 지갑 승인 대기 -> 블록 확정 대기 */}
          {currentProgressKey && (
            <ol className="border border-guilloche bg-paper p-3 space-y-1.5 font-mono text-xs" aria-live="polite">
              {PROGRESS_STEPS.map((item, index) => {
                const currentIndex = PROGRESS_STEPS.findIndex((s) => s.key === currentProgressKey);
                const state =
                  index < currentIndex ? "done" : index === currentIndex ? "current" : "pending";
                return (
                  <li
                    key={item.key}
                    aria-current={state === "current" ? "step" : undefined}
                    className={`flex items-center gap-2 ${
                      state === "done"
                        ? "text-ink-teal"
                        : state === "current"
                        ? "text-ink-black font-semibold"
                        : "text-ink-black/40"
                    }`}
                  >
                    <span className="w-4 text-center">
                      {state === "done" ? "✓" : state === "current" ? "▶" : "·"}
                    </span>
                    <span>
                      {index + 1}. {item.label}
                    </span>
                  </li>
                );
              })}
              {currentProgressKey === "wallet" && (
                <li className="pt-1 font-sans text-[11px] text-ink-black/70">
                  MetaMask에서 트랜잭션을 승인하세요.
                </li>
              )}
            </ol>
          )}

          {displayedError && !isBusy && (
            <div className="border border-ink-red bg-paper p-3 space-y-2.5 max-w-[40ch]">
              <p className="text-xs text-ink-red">{displayedError.message}</p>
              {displayedError.kind === "photo-format" || displayedError.kind === "photo-size" ? (
                <button
                  type="button"
                  onClick={openPhotoPicker}
                  className="px-3 py-1.5 bg-cover-navy text-paper text-xs font-semibold rounded-[2px]"
                >
                  다른 사진 고르기
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStamp}
                  className="px-3 py-1.5 bg-cover-navy text-paper text-xs font-semibold rounded-[2px]"
                >
                  다시 시도하기
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={handleStamp}
            disabled={!isConnected || isWrongNetwork || !userCoords || !photoFile || isBusy}
            className="w-full py-3 bg-cover-navy text-foil-gold text-sm font-bold rounded-[2px] disabled:opacity-40"
          >
            {currentProgressKey
              ? `${PROGRESS_STEPS.find((s) => s.key === currentProgressKey)?.label}...`
              : !photoFile
              ? "사진을 고르면 도장을 찍을 수 있어요"
              : "도장 찍기"}
          </button>
        </section>
      </div>
    </PageContainer>
  );
}