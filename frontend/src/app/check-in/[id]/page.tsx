"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  useAccount,
  usePublicClient,
  useSwitchChain,
  useReadContract,
  useWriteContract,
  useWaitForTransactionReceipt,
} from "wagmi";
import { sepolia } from "wagmi/chains";
import { BaseError, ContractFunctionRevertedError, parseEventLogs } from "viem";
import { type LocationItem, type VerifyVisitResponse } from "@/types";
import { calculateDistanceMeters } from "@/utils/haversine";
import {
  TRAVEL_LOG_ADDRESS,
  TRAVEL_LOG_ABI,
  SEPOLIA_CHAIN_ID,
} from "@/config/contract";
import { Check, ImagePlus, LocateFixed, Minus } from "lucide-react";
import { DEMO_MODE, MOCK_COORDS_KEY } from "@/config/demo";
import { PassportStamp } from "@/components/PassportStamp";
import { LocationsStatus } from "@/components/LocationsStatus";
import { formatDistance } from "@/components/map/SpotCard";
import { useLocations } from "@/hooks/useLocations";
import { useLegacyRegions } from "@/hooks/useLegacyRegions";
import { RegionTag } from "@/components/RegionTag";
import { MAX_PHOTO_BYTES, isAcceptedPhotoType, resizePhotoToJpeg } from "@/utils/image";
import { PageContainer } from "@/components/shell/PageContainer";
import { ConnectWalletButton } from "@/components/shell/ConnectWalletButton";

// 도장 찍기 진행 단계: 사진 업로드 -> 서명 받기 -> 지갑 승인 -> 블록 확정
type StampStep = "idle" | "uploading" | "signing" | "wallet";

// short: 스텝 UI 라벨 / status: 진행 중일 때 버튼과 안내 문구
const PROGRESS_STEPS = [
  { key: "uploading", short: "사진", status: "사진을 올리는 중이에요" },
  { key: "signing", short: "서명", status: "위치를 확인하고 서명을 받는 중이에요" },
  { key: "wallet", short: "승인", status: "지갑에서 승인해 주세요" },
  { key: "confirming", short: "확정", status: "블록에 기록되는 중이에요" },
] as const;

// 블록 확정이 이 시간을 넘기면 늦어진다는 안내를 보여줌 (오류로 처리하지 않음)
const CONFIRM_SLOW_MS = 45_000;

type FlowErrorKind = "photo-format" | "photo-size" | "photo-upload" | "general";

interface FlowError {
  kind: FlowErrorKind;
  message: string;
}

const PHOTO_FORMAT_ERROR = "JPG, PNG, WEBP 사진만 올릴 수 있어요. 다른 사진을 골라 주세요.";
const PHOTO_SIZE_ERROR = "사진이 5MB를 넘어요. 더 작은 사진을 골라 주세요.";
const PHOTO_UPLOAD_ERROR = "사진을 올리지 못했어요. 네트워크를 확인하고 다시 눌러 주세요.";

class FlowFailure extends Error {
  constructor(public kind: FlowErrorKind, message: string) {
    super(message);
  }
}

// TravelLog v2 커스텀 에러 -> 원인과 해결 방법
const CONTRACT_ERROR_MESSAGES: Record<string, string> = {
  LocationNotRegistered: "이 명소는 아직 블록체인에 등록되지 않아 도장을 찍을 수 없어요. 지도에서 다른 명소를 골라 주세요.",
  LocationIdOutOfRange: "이 명소는 블록체인에 등록할 수 없는 번호예요. 지도에서 다른 명소를 골라 주세요.",
  EnforcedPause: "지금은 도장 찍기가 잠시 멈춰 있어요. 잠시 후 다시 시도해 주세요.",
  SignatureExpired: "위치 확인 서명의 유효시간 5분이 지났어요. 다시 시도하면 새 서명을 받아요.",
  NonceUsed: "이미 도장을 찍는 데 사용한 서명이에요. 다시 시도하면 새 서명을 받아요.",
  InvalidSignature: "위치 확인 서명이 지금 지갑과 맞지 않아요. 지갑을 바꿨다면 같은 지갑으로 다시 시도하세요.",
};

// 에러 체인에서 컨트랙트 커스텀 에러 이름을 찾음 (simulateContract가 ABI로 디코딩한 값)
function getRevertErrorName(error: unknown): string | null {
  if (!(error instanceof BaseError)) return null;
  const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
  return reverted instanceof ContractFunctionRevertedError ? reverted.data?.errorName ?? null : null;
}

/**
 * 에러 상황을 사과 없이 원인과 해결 방법으로 안내하는 한국어 변환 함수
 */
function parseTransactionError(error: unknown, currentChainId?: number): string {
  if (currentChainId && currentChainId !== SEPOLIA_CHAIN_ID) {
    return "연결된 네트워크가 Sepolia가 아니에요. 지갑에서 Sepolia로 바꾼 뒤 다시 눌러 주세요.";
  }

  const errorName = getRevertErrorName(error);
  if (errorName && CONTRACT_ERROR_MESSAGES[errorName]) {
    return CONTRACT_ERROR_MESSAGES[errorName];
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
    return "지갑에서 승인을 취소했어요. 도장을 찍으려면 다시 눌러 승인해 주세요.";
  }

  // 영어 원문은 화면에 붙이지 않음 (호출한 쪽에서 콘솔에만 남김)
  return "트랜잭션을 처리하지 못했어요. 네트워크 상태를 확인하고 다시 눌러 주세요.";
}

export default function CheckInPage() {
  const params = useParams();
  const locationId = Number(params?.id || 1);

  const { address, isConnected, chainId } = useAccount();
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
  const publicClient = usePublicClient({ chainId: SEPOLIA_CHAIN_ID });
  const { regions } = useLegacyRegions();

  // 피드 공유 여부 (기본 켜짐). 서명 대상이 아니라 사용자가 고름
  const [shareToFeed, setShareToFeed] = useState(true);

  const {
    data: receipt,
    isLoading: isWaitingBlockConfirmation,
    isSuccess: isTxConfirmed,
    error: receiptError,
    refetch: refetchReceipt,
  } = useWaitForTransactionReceipt({
    hash: txHash,
    chainId: SEPOLIA_CHAIN_ID,
    // 기본 180초 타임아웃을 끄고 확정될 때까지 계속 확인 (늦어지면 아래 안내만 보여줌)
    timeout: 0,
  });

  // 이 트랜잭션으로 완성한 지역 (RegionCompleted 이벤트, regionId -> GET /v2/regions 이름)
  const completedRegionNames = useMemo(() => {
    if (!receipt || !address) return [];
    try {
      return parseEventLogs({ abi: TRAVEL_LOG_ABI, logs: receipt.logs, eventName: "RegionCompleted" })
        .filter((log) => log.address.toLowerCase() === TRAVEL_LOG_ADDRESS.toLowerCase())
        .map((log) => log.args as { user?: string; regionId?: number })
        .filter((args) => args.user?.toLowerCase() === address.toLowerCase())
        .map((args) => regions.find((r) => r.regionId === Number(args.regionId))?.name)
        .filter((name): name is string => Boolean(name));
    } catch {
      return [];
    }
  }, [receipt, address, regions]);

  // 해시를 받은 뒤 45초가 지나도 확정되지 않으면 "늦어지고 있어요" 안내
  const [isConfirmSlow, setIsConfirmSlow] = useState(false);
  useEffect(() => {
    setIsConfirmSlow(false);
    if (!txHash) return;
    const timer = window.setTimeout(() => setIsConfirmSlow(true), CONFIRM_SLOW_MS);
    return () => window.clearTimeout(timer);
  }, [txHash]);

  // 초기 위치: 데모 모드면 ?mockLat=&mockLng= 또는 저장된 데모 위치를 이어받고, 아니면 실제 GPS만 사용
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!DEMO_MODE) {
      requestRealGps();
      return;
    }

    const searchParams = new URLSearchParams(window.location.search);
    const mockLat = searchParams.get("mockLat");
    const mockLng = searchParams.get("mockLng");

    if (mockLat && mockLng && !isNaN(Number(mockLat)) && !isNaN(Number(mockLng))) {
      setUserCoords({ lat: Number(mockLat), lng: Number(mockLng) });
      setIsMockMode(true);
      return;
    }

    const savedMock = localStorage.getItem(MOCK_COORDS_KEY);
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
      setGpsError(
        DEMO_MODE
          ? "이 브라우저는 위치 기능을 쓸 수 없어요. 데모 위치를 켜서 시도해 주세요."
          : "이 브라우저는 위치 기능을 쓸 수 없어요. 다른 브라우저로 열어 주세요."
      );
      return;
    }

    setGpsLoading(true);
    setGpsError(null);
    setIsMockMode(false);
    if (DEMO_MODE) localStorage.removeItem(MOCK_COORDS_KEY);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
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

  const disableMock = () => {
    // 지도에서 넘어온 ?mockLat=&mockLng= 를 지워 새로고침해도 다시 켜지지 않게 함
    window.history.replaceState(null, "", window.location.pathname);
    requestRealGps();
  };

  const enableMockAtCurrentLocation = () => {
    if (!DEMO_MODE || !location) return;
    const mockCoords = { lat: location.lat, lng: location.lng };
    setUserCoords(mockCoords);
    setIsMockMode(true);
    setGpsError(null);
    localStorage.setItem(
      MOCK_COORDS_KEY,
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

  // 블록 확정 단계 실패 원문은 콘솔에만 남김
  useEffect(() => {
    if (receiptError) console.error("[check-in] 트랜잭션 확정 실패:", receiptError);
  }, [receiptError]);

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

  // 사진은 선택: 고른 사진과 업로드 기록, 사진 관련 에러를 함께 지움
  const removePhoto = () => {
    setPhotoFile(null);
    setUploadedPhoto(null);
    if (flowError && flowError.kind !== "general") setFlowError(null);
  };

  // 1단계: 브라우저에서 줄인 사진을 백엔드 /upload로 올리고 CID를 받음
  const uploadPhoto = async (file: File): Promise<string> => {
    if (uploadedPhoto?.file === file) return uploadedPhoto.cid;

    let resized: Blob;
    try {
      resized = await resizePhotoToJpeg(file);
    } catch {
      throw new FlowFailure("photo-format", "사진을 읽지 못했어요. JPG, PNG, WEBP 사진을 골라 주세요.");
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
          data.error || "사진 업로드 횟수 제한을 넘었어요. 10분 뒤 다시 시도해 주세요."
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
        "위치 확인 서버에 연결하지 못했어요. 백엔드 서버가 켜져 있는지 확인해 주세요."
      );
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (response.status === 403) {
        const allowedRadius = data.allowedRadiusMeter ?? target.radiusMeter;
        throw new FlowFailure(
          "general",
          `명소에서 ${allowedRadius}m 넘게 떨어져 있어요. 더 가까이 가서 다시 눌러 주세요.`
        );
      }
      throw new FlowFailure("general", data.error || "위치를 확인하지 못했어요. 다시 눌러 주세요.");
    }

    return {
      nonce: data.nonce,
      deadline: data.deadline,
      signature: data.signature,
    };
  };

  // 도장 찍기: (사진이 있으면) 사진 업로드 -> 서명 받기 -> recordVisit (서명 유효시간 5분이라 업로드를 먼저 끝냄)
  const handleStamp = async () => {
    if (isBusy) return;
    resetWrite();

    if (!isConnected || !address) {
      setFlowError({ kind: "general", message: "지갑이 연결되어 있지 않아요. 먼저 지갑을 연결해 주세요." });
      return;
    }
    if (chainId !== SEPOLIA_CHAIN_ID) {
      setFlowError({ kind: "general", message: "연결된 네트워크가 Sepolia가 아니에요. Sepolia로 바꿔 주세요." });
      return;
    }
    if (!userCoords || !location) {
      setFlowError({ kind: "general", message: "아직 내 위치를 확인하지 못했어요. 내 위치 다시 찾기를 눌러 주세요." });
      return;
    }
    if (!memo.trim()) {
      setFlowError({ kind: "general", message: "여권에 남길 한 줄을 적어 주세요." });
      return;
    }

    setFlowError(null);

    try {
      // 사진이 없으면 업로드를 건너뛰고 photoIPFS는 빈 문자열
      let cid = "";
      if (photoFile) {
        setStep("uploading");
        cid = await uploadPhoto(photoFile);
      }

      setStep("signing");
      const signed = await requestVisitSignature(address, location, userCoords);

      setStep("wallet");
      // v2 recordVisit(locationId, photoIPFS, memo, shared, nonce, deadline, signature)
      const contractCall = {
        chainId: SEPOLIA_CHAIN_ID,
        address: TRAVEL_LOG_ADDRESS,
        abi: TRAVEL_LOG_ABI,
        functionName: "recordVisit",
        args: [
          BigInt(location.id),
          cid,
          memo.trim(),
          shareToFeed,
          BigInt(signed.nonce),
          BigInt(signed.deadline),
          signed.signature,
        ],
      } as const;
      try {
        // 지갑 승인 전에 미리 실행해 커스텀 에러(미등록 명소, 일시정지 등)를 이름으로 받음. 실패하면 지갑 창을 띄우지 않음
        if (publicClient) {
          await publicClient.simulateContract({ ...contractCall, account: address });
        }
        await writeContractAsync(contractCall);
      } catch (err) {
        console.error("[check-in] recordVisit 실패:", err);
        throw new FlowFailure("general", parseTransactionError(err, chainId));
      }
    } catch (err) {
      setFlowError(
        err instanceof FlowFailure
          ? { kind: err.kind, message: err.message }
          : { kind: "general", message: "도장을 찍지 못했어요. 다시 눌러 주세요." }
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

  const currentStepIndex = currentProgressKey
    ? PROGRESS_STEPS.findIndex((s) => s.key === currentProgressKey)
    : -1;
  const currentStep = currentStepIndex >= 0 ? PROGRESS_STEPS[currentStepIndex] : null;

  return (
    <PageContainer>
      {/* 트랜잭션 확정: 전체 화면에 도장이 쾅 찍히는 연출 */}
      {isTxConfirmed && txHash && (
        <div className="fixed inset-0 z-50 bg-bg flex items-center justify-center p-4">
          <div className="w-full max-w-[400px] rounded-sheet bg-card border border-line p-8 text-center space-y-6">
            <div className="flex justify-center py-2">
              <PassportStamp
                locationId={location.id}
                locationName={location.name}
                region={location.region}
                timestamp={stampedTimestamp}
                size={168}
                slamAnimation
              />
            </div>
            <div className="space-y-2">
              <h2 className="text-2xl font-extrabold text-ink">도장을 받았어요</h2>
              <p className="text-sm text-muted">{location.name} 방문이 여권에 기록됐어요.</p>
            </div>
            {completedRegionNames.length > 0 && (
              <div className="flex flex-wrap justify-center gap-2">
                {completedRegionNames.map((name) => (
                  <span
                    key={name}
                    className="sticker inline-flex items-center h-9 px-4 rounded-full bg-lemon text-sm font-extrabold text-ink"
                    style={{ "--tilt": "-2deg" } as React.CSSProperties}
                  >
                    {name} 마스터 달성!
                  </span>
                ))}
              </div>
            )}
            <div className="space-y-2.5">
              <Link href="/passport" className="block w-full py-4 rounded-btn bg-point text-white text-base font-extrabold">
                내 여권 보기
              </Link>
              <Link href="/" className="block w-full py-3.5 rounded-btn border border-line text-sm font-semibold text-ink">
                지도로 돌아가기
              </Link>
              <a
                href={`https://sepolia.etherscan.io/tx/${txHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block pt-1 text-xs font-semibold text-muted underline underline-offset-4"
              >
                트랜잭션 보기
              </a>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-4">
        <Link href="/" className="inline-block text-sm font-semibold text-muted">
          지도로 돌아가기
        </Link>

        {/* 명소 */}
        <header className="rounded-card bg-card border border-line p-5 space-y-2">
          <div className="flex items-center gap-2">
            <RegionTag region={location.region} />
            {Boolean(alreadyVisited) && (
              <span className="inline-flex items-center gap-1 h-5 px-2 rounded-full bg-lemon text-[11px] font-extrabold text-ink">
                <Check className="w-3 h-3" strokeWidth={3} aria-hidden="true" />
                이미 도장이 있어요
              </span>
            )}
          </div>
          <h1 className="text-2xl font-extrabold text-ink leading-tight">{location.name}</h1>
          <p className="text-sm text-muted leading-relaxed">{location.description}</p>
        </header>

        {/* 지갑 미연결 / 네트워크 불일치 */}
        {!isConnected ? (
          <div className="rounded-card bg-card border border-line p-4 flex items-center justify-between gap-3">
            <p className="text-sm text-ink">도장을 찍으려면 지갑을 연결해 주세요.</p>
            <ConnectWalletButton variant="compact" />
          </div>
        ) : isWrongNetwork ? (
          <div className="rounded-card bg-lemon border border-ink p-4 flex items-center justify-between gap-3">
            <p className="text-sm text-ink">Sepolia 네트워크가 아니에요. 바꾸면 도장을 찍을 수 있어요.</p>
            <button
              type="button"
              onClick={() => switchChain({ chainId: sepolia.id })}
              disabled={isSwitching}
              className="shrink-0 h-10 px-4 rounded-btn bg-ink text-white text-sm font-extrabold disabled:opacity-50"
            >
              {isSwitching ? "바꾸는 중" : "전환하기"}
            </button>
          </div>
        ) : null}

        {/* 위치 */}
        <section className="rounded-card bg-card border border-line p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-extrabold text-ink">내 위치</h2>
            <div className="flex items-center gap-2">
              {DEMO_MODE && (
                <button
                  type="button"
                  onClick={isMockMode ? disableMock : enableMockAtCurrentLocation}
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

          {distanceMeters === null ? (
            <p className="text-sm text-muted">내 위치를 확인하는 중이에요.</p>
          ) : isWithinRadius ? (
            <div className="space-y-0.5">
              <p className="text-lg font-extrabold text-ink">도장을 찍을 수 있는 거리예요</p>
              <p className="text-sm text-muted tabular-nums">
                명소까지 {formatDistance(distanceMeters)}, {location.radiusMeter}m 안이면 찍을 수 있어요.
              </p>
            </div>
          ) : (
            <div className="space-y-0.5">
              <p className="text-lg font-extrabold text-ink tabular-nums">명소까지 {formatDistance(distanceMeters)} 남았어요</p>
              <p className="text-sm text-muted tabular-nums">{location.radiusMeter}m 안으로 가까이 가 주세요.</p>
            </div>
          )}

          {gpsError && <p className="text-sm text-danger">{gpsError}</p>}
        </section>

        {/* 사진 + 한 줄 기록 */}
        <section className="rounded-card bg-card border border-line p-5 space-y-4">
          <h2 className="text-base font-extrabold text-ink">사진 (선택)과 한 줄</h2>
          <input
            ref={photoInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handlePhotoChange}
            disabled={isBusy}
            className="sr-only"
            aria-label="도장과 함께 남길 사진 고르기 (선택)"
          />

          {photoPreviewUrl ? (
            <div className="flex items-end gap-5 pt-1">
              <span
                className="sticker block w-32 h-40 rounded-card overflow-hidden bg-bg"
                style={{ "--tilt": "-3deg" } as React.CSSProperties}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- 로컬 미리보기 blob URL */}
                <img src={photoPreviewUrl} alt={`${location.name} 사진 미리보기`} className="w-full h-full object-cover" />
              </span>
              <div className="space-y-2">
                {uploadedPhoto?.file === photoFile && (
                  <p className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
                    <Check className="w-3.5 h-3.5" strokeWidth={3} aria-hidden="true" />
                    올렸어요
                  </p>
                )}
                <button
                  type="button"
                  onClick={openPhotoPicker}
                  disabled={isBusy}
                  className="block h-10 px-4 rounded-btn border border-line text-sm font-semibold text-ink disabled:opacity-40"
                >
                  다른 사진 고르기
                </button>
                <button
                  type="button"
                  onClick={removePhoto}
                  disabled={isBusy}
                  className="block h-10 px-4 rounded-btn border border-line text-sm font-semibold text-muted disabled:opacity-40"
                >
                  사진 빼기
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={openPhotoPicker}
              disabled={isBusy}
              className="w-full py-8 rounded-card border-2 border-dashed border-line flex flex-col items-center gap-1.5 text-ink disabled:opacity-40"
            >
              <ImagePlus className="w-6 h-6 text-muted" aria-hidden="true" />
              <span className="text-sm font-semibold">사진 고르기 (선택)</span>
              <span className="text-xs text-muted">JPG, PNG, WEBP 사진. 없이 찍어도 돼요</span>
            </button>
          )}

          <label className="block space-y-1.5">
            <span className="block text-sm font-semibold text-ink">여권에 남길 한 줄</span>
            <textarea
              rows={3}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder={`${location.name}에서 남기고 싶은 한 줄을 적어 주세요.`}
              disabled={isBusy}
              className="w-full p-3 text-sm bg-bg border border-line rounded-btn text-ink placeholder:text-muted focus:outline-none focus:border-point"
            />
          </label>

          {/* 피드 공유 선택 (서명 대상 아님). 꺼도 온체인 기록은 공개라는 점을 함께 안내 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <span id="share-to-feed-label" className="text-sm font-semibold text-ink">
                피드에 공유하기
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={shareToFeed}
                aria-labelledby="share-to-feed-label"
                onClick={() => setShareToFeed((v) => !v)}
                disabled={isBusy}
                className={`relative w-12 h-7 shrink-0 rounded-full disabled:opacity-40 ${
                  shareToFeed ? "bg-point" : "bg-line"
                }`}
              >
                <span
                  className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-sticker ${
                    shareToFeed ? "translate-x-5" : "translate-x-0"
                  }`}
                  aria-hidden="true"
                />
              </button>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              공유하지 않아도 블록체인에는 기록이 남아 누구나 조회할 수 있어요. 피드에만 표시되지 않아요.
            </p>
          </div>
        </section>

        {/* 스텝: 사진, 서명, 승인, 확정 */}
        <section className="rounded-card bg-card border border-line p-5 space-y-4" aria-live="polite">
          <ol className="flex items-start">
            {PROGRESS_STEPS.map((item, index) => {
              // 진행 중에는 사진을 바꿀 수 없으므로 지금 사진 유무로 건너뜀을 판단
              const isSkipped = item.key === "uploading" && !photoFile;
              const state = isSkipped
                ? "skipped"
                : index < currentStepIndex
                  ? "done"
                  : index === currentStepIndex
                    ? "current"
                    : "pending";
              return (
                <li
                  key={item.key}
                  aria-current={state === "current" ? "step" : undefined}
                  className="flex-1 flex flex-col items-center gap-1.5 relative"
                >
                  {index > 0 && (
                    <span
                      className={`absolute top-3.5 right-1/2 w-full h-0.5 z-0 ${index <= currentStepIndex ? "bg-point" : "bg-line"}`}
                      aria-hidden="true"
                    />
                  )}
                  <span
                    className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center text-xs font-extrabold tabular-nums ${
                      state === "done"
                        ? "bg-point text-white"
                        : state === "current"
                          ? "bg-white text-point border-2 border-point"
                          : state === "skipped"
                            ? "bg-bg text-muted border border-dashed border-line"
                            : "bg-bg text-muted border border-line"
                    }`}
                  >
                    {state === "done" ? (
                      <Check className="w-4 h-4" strokeWidth={3} aria-hidden="true" />
                    ) : state === "skipped" ? (
                      <Minus className="w-3.5 h-3.5" strokeWidth={3} aria-hidden="true" />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <span className={`text-xs ${state === "pending" || state === "skipped" ? "text-muted" : "text-ink font-semibold"}`}>
                    {state === "skipped" ? `${item.short} 건너뜀` : item.short}
                  </span>
                </li>
              );
            })}
          </ol>

          {currentStep && <p className="text-center text-sm font-semibold text-ink">{currentStep.status}</p>}

          {/* 해시를 받으면 바로 링크를 보여주고, 확정이 늦어지면 다시 확인할 수 있게 함 */}
          {txHash && !isTxConfirmed && !receiptError && (
            <div className="space-y-2.5 text-center">
              {isConfirmSlow && (
                <p className="text-sm text-ink">블록 확정이 늦어지고 있어요. 링크에서 상태를 확인할 수 있어요.</p>
              )}
              <div className="flex items-center justify-center gap-3">
                <a
                  href={`https://sepolia.etherscan.io/tx/${txHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-muted underline underline-offset-4"
                >
                  Etherscan에서 보기
                </a>
                {isConfirmSlow && (
                  <button
                    type="button"
                    onClick={() => void refetchReceipt()}
                    className="h-9 px-4 rounded-btn border border-line text-sm font-semibold text-ink"
                  >
                    상태 다시 확인
                  </button>
                )}
              </div>
            </div>
          )}

          {displayedError && !isBusy && (
            <div role="alert" className="rounded-btn bg-bg p-3.5 space-y-2.5">
              <p className="text-sm text-danger">{displayedError.message}</p>
              <button
                type="button"
                onClick={displayedError.kind === "photo-format" || displayedError.kind === "photo-size" ? openPhotoPicker : handleStamp}
                className="h-9 px-4 rounded-btn bg-ink text-white text-sm font-extrabold"
              >
                {displayedError.kind === "photo-format" || displayedError.kind === "photo-size" ? "다른 사진 고르기" : "다시 시도"}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleStamp}
            disabled={!isConnected || isWrongNetwork || !userCoords || isBusy}
            className="w-full py-4 rounded-btn bg-point text-white text-base font-extrabold disabled:opacity-40"
          >
            {currentStep ? currentStep.status : "도장 찍기"}
          </button>
        </section>
      </div>
    </PageContainer>
  );
}
