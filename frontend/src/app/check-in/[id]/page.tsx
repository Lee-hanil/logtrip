"use client";

import { useEffect, useState } from "react";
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

// 추후 Pinata IPFS 사진 업로드 연동 시 교체할 임시 상수
const PLACEHOLDER_PHOTO_IPFS = "ipfs://placeholder";

const DEFAULT_LOCATIONS: LocationItem[] = [
  {
    id: 1,
    name: "경포해변",
    description: "동해안 최대의 해변이자 소나무 숲이 아름다운 강릉의 대표 명소",
    lat: 37.8055,
    lng: 128.9078,
    radiusMeter: 100,
  },
  {
    id: 2,
    name: "안목해변 커피거리",
    description: "바다를 바라보며 커피를 즐길 수 있는 대한민국 대표 커피거리",
    lat: 37.7718,
    lng: 128.9482,
    radiusMeter: 100,
  },
  {
    id: 3,
    name: "정동진역",
    description: "세계에서 바다와 가장 가까운 간이역이자 일출 명소",
    lat: 37.6918,
    lng: 129.0325,
    radiusMeter: 100,
  },
  {
    id: 4,
    name: "오죽헌",
    description: "신사임당과 율곡 이이가 태어난 유서 깊은 조선시대 고택",
    lat: 37.7792,
    lng: 128.8797,
    radiusMeter: 100,
  },
  {
    id: 5,
    name: "강릉 선교장",
    description: "조선 후기의 전형적인 사대부 저택으로 한국 전통 가옥의 미를 간직한 곳",
    lat: 37.7865,
    lng: 128.8872,
    radiusMeter: 100,
  },
  {
    id: 6,
    name: "하슬라아트월드",
    description: "동해바다를 배경으로 다양한 현대미술품과 조각공원이 어우러진 복합예술공간",
    lat: 37.7081,
    lng: 129.0116,
    radiusMeter: 100,
  },
  {
    id: 7,
    name: "강릉 중앙시장",
    description: "강릉의 전통과 다양한 먹거리가 가득한 대표 전통시장",
    lat: 37.754,
    lng: 128.8988,
    radiusMeter: 100,
  },
];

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
    return "위치 확인 서명의 유효시간 5분이 지났어요. 위치 확인을 다시 진행하세요.";
  }

  if (lower.includes("nonce already used")) {
    return "이미 도장을 찍는 데 사용한 서명이에요. 위치 확인을 다시 눌러 새 서명을 받으세요.";
  }

  if (lower.includes("invalid signature") || lower.includes("ecdsainvalidsignature")) {
    return "서명한 지갑 주소와 현재 지갑 주소가 달라요. 같은 지갑으로 위치 확인을 다시 진행하세요.";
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

  const [location, setLocation] = useState<LocationItem | null>(null);
  const [loadingLocation, setLoadingLocation] = useState(true);

  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [isMockMode, setIsMockMode] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const [verifyingGps, setVerifyingGps] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<VerifyVisitResponse | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  const [memo, setMemo] = useState("");
  const [txValidationError, setTxValidationError] = useState<string | null>(null);
  const [stampedTimestamp, setStampedTimestamp] = useState<number>(() =>
    Math.floor(Date.now() / 1000)
  );

  const { data: alreadyVisited, refetch: refetchVisited } = useReadContract({
    address: TRAVEL_LOG_ADDRESS,
    abi: TRAVEL_LOG_ABI,
    functionName: "hasVisited",
    args: address ? [address, BigInt(locationId)] : undefined,
    query: {
      enabled: Boolean(address && locationId),
    },
  });

  const { data: isCurrentNonceUsed, refetch: refetchNonceUsed } = useReadContract({
    address: TRAVEL_LOG_ADDRESS,
    abi: TRAVEL_LOG_ABI,
    functionName: "isNonceUsed",
    args:
      address && verifyResult
        ? [address, BigInt(verifyResult.nonce)]
        : undefined,
    query: {
      enabled: Boolean(address && verifyResult?.nonce),
    },
  });

  const {
    data: txHash,
    writeContract,
    isPending: isWaitingWalletApproval,
    error: writeError,
    reset: resetWrite,
  } = useWriteContract();

  const {
    isLoading: isWaitingBlockConfirmation,
    isSuccess: isTxConfirmed,
    error: receiptError,
  } = useWaitForTransactionReceipt({
    hash: txHash,
    chainId: SEPOLIA_CHAIN_ID,
  });

  // 1. 명소 정보 로드
  useEffect(() => {
    const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000";
    setLoadingLocation(true);

    fetch(`${backendUrl}/locations`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed");
        return res.json();
      })
      .then((data: LocationItem[]) => {
        const found = data.find((item) => item.id === locationId);
        setLocation(found || DEFAULT_LOCATIONS.find((item) => item.id === locationId) || null);
      })
      .catch(() => {
        setLocation(DEFAULT_LOCATIONS.find((item) => item.id === locationId) || null);
      })
      .finally(() => {
        setLoadingLocation(false);
      });
  }, [locationId]);

  // 2. 초기 GPS 좌표 로드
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
    setVerifyError(null);
    localStorage.setItem(
      "logtrip_mock_coords",
      JSON.stringify({ ...mockCoords, locationId: location.id })
    );
  };

  useEffect(() => {
    if (!verifyResult) {
      setRemainingSeconds(0);
      return;
    }

    const updateTimer = () => {
      const now = Math.floor(Date.now() / 1000);
      const diff = verifyResult.deadline - now;
      setRemainingSeconds(diff > 0 ? diff : 0);
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [verifyResult]);

  useEffect(() => {
    if (isTxConfirmed) {
      setStampedTimestamp(Math.floor(Date.now() / 1000));
      refetchVisited();
      refetchNonceUsed();
    }
  }, [isTxConfirmed, refetchVisited, refetchNonceUsed]);

  const distanceMeters =
    userCoords && location
      ? calculateDistanceMeters(userCoords.lat, userCoords.lng, location.lat, location.lng)
      : null;

  const isWithinRadius =
    distanceMeters !== null && location ? distanceMeters <= location.radiusMeter : false;

  // 백엔드 위치 확인 요청
  const handleVerifyGps = async () => {
    if (!address) {
      setVerifyError("먼저 지갑을 연결하세요.");
      return;
    }
    if (isWrongNetwork) {
      setVerifyError("연결된 네트워크가 Sepolia가 아닙니다. Sepolia로 전환하세요.");
      return;
    }
    if (!userCoords || !location) {
      setVerifyError("아직 현재 위치 좌표를 확인하지 못했어요.");
      return;
    }

    setVerifyingGps(true);
    setVerifyError(null);
    setTxValidationError(null);
    resetWrite();

    try {
      const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000";
      const response = await fetch(`${backendUrl}/verify-visit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          userAddress: address,
          locationId: location.id,
          lat: userCoords.lat,
          lng: userCoords.lng,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        if (response.status === 403) {
          const allowedRadius = data.allowedRadiusMeter ?? location.radiusMeter;
          throw new Error(
            `명소에서 ${allowedRadius}m 넘게 떨어져 있어요. 더 가까이 가서 다시 시도하세요.`
          );
        }
        throw new Error(data.error || "위치 확인에 실패했어요. 다시 시도하세요.");
      }

      setVerifyResult({
        nonce: data.nonce,
        deadline: data.deadline,
        signature: data.signature,
      });
    } catch (err: any) {
      setVerifyResult(null);
      setVerifyError(
        err.message || "위치 확인 서버에 연결하지 못했어요. 백엔드 서버 실행 상태를 확인하세요."
      );
    } finally {
      setVerifyingGps(false);
    }
  };

  // recordVisit 트랜잭션 실행
  const handleRecordVisit = () => {
    setTxValidationError(null);
    resetWrite();

    if (!isConnected || !address) {
      setTxValidationError("지갑이 연결되어 있지 않아요. 먼저 지갑을 연결하세요.");
      return;
    }
    if (chainId !== SEPOLIA_CHAIN_ID) {
      setTxValidationError("연결된 네트워크가 Sepolia가 아닙니다. Sepolia로 전환하세요.");
      return;
    }
    if (!verifyResult || !location) {
      setTxValidationError("먼저 위치 확인을 마쳐야 도장을 찍을 수 있어요.");
      return;
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    if (nowSeconds > verifyResult.deadline || remainingSeconds <= 0) {
      setTxValidationError(
        "위치 확인 서명의 유효시간 5분이 지났어요. 위치 확인을 다시 진행하세요."
      );
      return;
    }

    if (Boolean(isCurrentNonceUsed)) {
      setTxValidationError(
        "이미 사용한 위치 확인 서명이에요. 위치 확인을 다시 눌러 새 서명을 받으세요."
      );
      return;
    }

    if (!memo.trim()) {
      setTxValidationError("여권에 남길 짧은 기록을 적어주세요.");
      return;
    }

    writeContract({
      chainId: SEPOLIA_CHAIN_ID,
      address: TRAVEL_LOG_ADDRESS,
      abi: TRAVEL_LOG_ABI,
      functionName: "recordVisit",
      args: [
        BigInt(location.id),
        PLACEHOLDER_PHOTO_IPFS,
        memo.trim(),
        BigInt(verifyResult.nonce),
        BigInt(verifyResult.deadline),
        verifyResult.signature,
      ],
    });
  };

  const displayedTxError =
    txValidationError ||
    (writeError ? parseTransactionError(writeError, chainId) : null) ||
    (receiptError ? parseTransactionError(receiptError, chainId) : null);

  if (loadingLocation) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <p className="font-mono text-xs text-ink-black">명소 정보를 불러오는 중입니다...</p>
      </div>
    );
  }

  if (!location) {
    return (
      <div className="max-w-[390px] mx-auto w-full px-4 py-12 text-center space-y-4">
        <p className="text-sm text-ink-black">해당 명소를 찾을 수 없어요.</p>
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
    <div className="flex-1 py-6 px-4">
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
            <h1 className="font-display text-3xl tracking-tight text-ink-black">
              {location.name}
            </h1>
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

          {verifyError && (
            <p className="text-xs text-ink-red max-w-[40ch] border border-ink-red p-2.5 bg-paper">
              {verifyError}
            </p>
          )}

          {verifyResult && (
            <div className="border border-ink-teal bg-paper p-3 space-y-1 font-mono text-xs">
              <div className="flex justify-between font-sans">
                <span className="font-semibold text-ink-teal">
                  {isCurrentNonceUsed
                    ? "사용 완료된 서명"
                    : remainingSeconds > 0
                    ? "위치 확인 완료"
                    : "유효시간 만료"}
                </span>
                <span className="font-mono text-ink-black">
                  {remainingSeconds > 0
                    ? `${Math.floor(remainingSeconds / 60)}분 ${remainingSeconds % 60}초 남음`
                    : "다시 확인하세요"}
                </span>
              </div>
              <div className="text-[11px] text-ink-black/70 truncate">
                번호 {verifyResult.nonce}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={handleVerifyGps}
            disabled={!isConnected || isWrongNetwork || !userCoords || verifyingGps}
            className="w-full py-2.5 bg-cover-navy text-paper text-xs font-bold rounded-[2px] disabled:opacity-40"
          >
            {verifyingGps
              ? "위치 확인 중..."
              : verifyResult
              ? "위치 다시 확인하기"
              : "현재 위치 확인하기"}
          </button>
        </section>

        {/* 2단계: 메모 작성 및 도장 찍기 (recordVisit) */}
        <section className="p-5 space-y-4">
          <h2 className="font-display text-lg text-ink-black">2. 도장 찍기</h2>

          <div>
            <label className="block text-xs text-ink-black/80 mb-1.5">
              비자 페이지에 남길 한줄 기록
            </label>
            <textarea
              rows={3}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder={`${location.name}에서 남길 짧은 기록을 적어주세요.`}
              disabled={isWaitingWalletApproval || isWaitingBlockConfirmation}
              className="w-full p-3 text-sm bg-paper border border-guilloche rounded-[2px] focus:outline-none focus:border-cover-navy text-ink-black max-w-[40ch]"
            />
          </div>

          {/* 진행 상태 표시: 지갑 승인 대기 -> 블록 확정 대기 -> 완료 */}
          {(isWaitingWalletApproval || isWaitingBlockConfirmation) && (
            <div className="border border-guilloche bg-paper p-3 font-mono text-xs text-ink-black">
              {isWaitingWalletApproval
                ? "지갑 승인 대기 중입니다. MetaMask에서 서명을 승인하세요."
                : "블록 확정 대기 중입니다. 잠시만 기다리세요."}
            </div>
          )}

          {displayedTxError && (
            <p className="text-xs text-ink-red border border-ink-red p-3 bg-paper max-w-[40ch]">
              {displayedTxError}
            </p>
          )}

          <button
            type="button"
            onClick={handleRecordVisit}
            disabled={
              !verifyResult ||
              isWaitingWalletApproval ||
              isWaitingBlockConfirmation
            }
            className="w-full py-3 bg-cover-navy text-foil-gold text-sm font-bold rounded-[2px] disabled:opacity-40"
          >
            {isWaitingWalletApproval
              ? "지갑 승인 대기 중..."
              : isWaitingBlockConfirmation
              ? "블록 확정 대기 중..."
              : "도장 찍기"}
          </button>
        </section>
      </div>
    </div>
  );
}