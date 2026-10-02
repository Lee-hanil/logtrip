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
import {
  MapPin,
  Navigation,
  ShieldCheck,
  Upload,
  CheckCircle2,
  AlertTriangle,
  ArrowLeft,
  Loader2,
  ExternalLink,
  Compass,
  Clock,
  BookOpen,
  MessageSquare,
  Image as ImageIcon,
  Sparkles,
  RefreshCw,
} from "lucide-react";
import { type LocationItem, type VerifyVisitResponse } from "@/types";
import { calculateDistanceMeters } from "@/utils/haversine";
import { TRAVEL_LOG_ADDRESS, TRAVEL_LOG_ABI } from "@/config/contract";

// 백엔드 미실행 시 사용할 기본 명소 데이터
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

export default function CheckInPage() {
  const params = useParams();
  const locationId = Number(params?.id || 1);

  const { address, isConnected, chainId } = useAccount();
  const { connectors, connect, isPending: isConnecting } = useConnect();
  const { switchChain, isPending: isSwitching } = useSwitchChain();

  const isWrongNetwork = isConnected && chainId !== sepolia.id;

  // 명소 상태
  const [location, setLocation] = useState<LocationItem | null>(null);
  const [loadingLocation, setLoadingLocation] = useState(true);

  // GPS 좌표 상태
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [isMockMode, setIsMockMode] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  // 1단계: 백엔드 GPS 검증 & 서명 상태
  const [verifyingGps, setVerifyingGps] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<VerifyVisitResponse | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  // 2단계: 사진(IPFS) & 메모 입력 상태
  const [memo, setMemo] = useState("");
  const [photoIPFS, setPhotoIPFS] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadingIpfs, setUploadingIpfs] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // 기존 방문 여부 조회 (hasVisited)
  const { data: alreadyVisited, refetch: refetchVisited } = useReadContract({
    address: TRAVEL_LOG_ADDRESS,
    abi: TRAVEL_LOG_ABI,
    functionName: "hasVisited",
    args: address ? [address, BigInt(locationId)] : undefined,
    query: {
      enabled: Boolean(address && locationId),
    },
  });

  // 온체인 방문 기록 트랜잭션 (recordVisit)
  const {
    data: txHash,
    writeContract,
    isPending: isSigningTx,
    error: writeError,
    reset: resetWrite,
  } = useWriteContract();

  const {
    isLoading: isConfirmingTx,
    isSuccess: isTxConfirmed,
    error: receiptError,
  } = useWaitForTransactionReceipt({
    hash: txHash,
  });

  // 1. 명소 정보 로드
  useEffect(() => {
    const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000";
    setLoadingLocation(true);

    fetch(`${backendUrl}/locations`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to fetch locations");
        return res.json();
      })
      .then((data: LocationItem[]) => {
        const found = data.find((item) => item.id === locationId);
        setLocation(found || DEFAULT_LOCATIONS.find((item) => item.id === locationId) || null);
      })
      .catch(() => {
        const fallback = DEFAULT_LOCATIONS.find((item) => item.id === locationId) || null;
        setLocation(fallback);
      })
      .finally(() => {
        setLoadingLocation(false);
      });
  }, [locationId]);

  // 2. 초기 GPS 좌표 확보 (쿼리 파라미터 / localStorage Mock / 실제 Geolocation)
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
        // ignore parse error
      }
    }

    requestRealGps();
  }, []);

  // 실제 브라우저 GPS 요청 함수
  const requestRealGps = () => {
    if (typeof window === "undefined" || !("geolocation" in navigator)) {
      setGpsError("이 브라우저에서는 GPS 위치 기능을 지원하지 않습니다.");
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
      (err) => {
        console.warn("Geolocation error:", err);
        setGpsError(
          "실제 GPS 위치를 가져올 수 없습니다. 위치 권한을 허용하거나 우측의 [개발용 Mock 위치] 버튼을 사용해 주세요."
        );
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  // 개발용 Mock 위치로 즉시 이동 (현재 명소 좌표로 설정)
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

  // 서명 유효기간(deadline) 카운트다운 타이머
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

  // 트랜잭션 성공 시 방문 여부 갱신
  useEffect(() => {
    if (isTxConfirmed) {
      refetchVisited();
    }
  }, [isTxConfirmed, refetchVisited]);

  // 현재 명소와의 거리 계산
  const distanceMeters =
    userCoords && location
      ? calculateDistanceMeters(userCoords.lat, userCoords.lng, location.lat, location.lng)
      : null;

  const isWithinRadius =
    distanceMeters !== null && location ? distanceMeters <= location.radiusMeter : false;

  // 1단계: 백엔드 POST /verify-visit 호출하여 서명 발급받기
  const handleVerifyGps = async () => {
    if (!address) {
      setVerifyError("먼저 MetaMask 지갑을 연결해 주세요.");
      return;
    }
    if (!userCoords || !location) {
      setVerifyError("GPS 좌표가 아직 준비되지 않았습니다.");
      return;
    }

    setVerifyingGps(true);
    setVerifyError(null);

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
        throw new Error(data.error || "위치 인증에 실패했습니다.");
      }

      setVerifyResult({
        nonce: data.nonce,
        deadline: data.deadline,
        signature: data.signature,
      });
    } catch (err: any) {
      setVerifyResult(null);
      setVerifyError(
        err.message || "백엔드 서버(localhost:4000) 연결을 확인해 주세요."
      );
    } finally {
      setVerifyingGps(false);
    }
  };

  // 사진 파일 선택 및 Pinata 업로드 시도 (/api/upload 구현 시 자동 연동)
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setSelectedFile(file);
    setUploadError(null);

    // 로컬 미리보기 생성
    const localUrl = URL.createObjectURL(file);
    setPreviewUrl(localUrl);

    // /api/upload 엔드포인트가 있으면 Pinata IPFS 업로드 수행
    setUploadingIpfs(true);
    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });

      if (res.ok) {
        const data = await res.json();
        const ipfsUri = data.ipfsUri || (data.cid ? `ipfs://${data.cid}` : "");
        if (ipfsUri) {
          setPhotoIPFS(ipfsUri);
        }
      } else {
        // 아직 /api/upload 미구현이거나 키 미설정 시 파일명 기반 임시 URI 세팅
        setPhotoIPFS(`ipfs://local-${Date.now()}-${encodeURIComponent(file.name)}`);
        setUploadError(
          "Pinata 업로드 API 연동 전이거나 설정되지 않아 테스트용 IPFS URI로 자동 대체되었습니다."
        );
      }
    } catch {
      setPhotoIPFS(`ipfs://local-${Date.now()}-${encodeURIComponent(file.name)}`);
      setUploadError(
        "Pinata 업로드 API 연동 전이거나 설정되지 않아 테스트용 IPFS URI로 자동 대체되었습니다."
      );
    } finally {
      setUploadingIpfs(false);
    }
  };

  // 2단계: TravelLog.sol의 recordVisit() 온체인 트랜잭션 전송
  const handleRecordVisitOnChain = () => {
    if (!verifyResult || !location) return;
    if (remainingSeconds <= 0) {
      setVerifyError("서명 유효시간(5분)이 만료되었습니다. GPS 위치 인증을 다시 진행해 주세요.");
      return;
    }
    if (!memo.trim()) {
      alert("여행 기록 메모를 입력해 주세요.");
      return;
    }

    resetWrite();

    const finalPhotoIpfs =
      photoIPFS.trim() || `ipfs://logtrip-spot-${location.id}-${Date.now()}`;

    writeContract({
      address: TRAVEL_LOG_ADDRESS,
      abi: TRAVEL_LOG_ABI,
      functionName: "recordVisit",
      args: [
        BigInt(location.id),
        finalPhotoIpfs,
        memo.trim(),
        BigInt(verifyResult.nonce),
        BigInt(verifyResult.deadline),
        verifyResult.signature,
      ],
    });
  };

  if (loadingLocation) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="flex items-center gap-2 text-slate-600 font-medium">
          <Loader2 className="w-5 h-5 animate-spin text-ocean-600" />
          <span>명소 정보를 불러오는 중...</span>
        </div>
      </div>
    );
  }

  if (!location) {
    return (
      <div className="max-w-xl mx-auto w-full px-4 py-12 text-center">
        <div className="bg-white rounded-2xl p-8 shadow-sm border border-slate-200">
          <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto mb-3" />
          <h1 className="text-lg font-bold text-slate-900 mb-2">
            존재하지 않는 명소입니다
          </h1>
          <p className="text-xs text-slate-500 mb-6">
            요청하신 명소 ID(#{locationId})를 찾을 수 없습니다.
          </p>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-ocean-600 text-white rounded-xl text-xs font-bold hover:bg-ocean-700 transition"
          >
            <ArrowLeft className="w-4 h-4" />
            명소 지도로 돌아가기
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto w-full px-4 py-8">
      {/* 상단 뒤로가기 & 명소 헤더 */}
      <div className="mb-6">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 mb-3 transition"
        >
          <ArrowLeft className="w-4 h-4" />
          강릉 명소 지도로 돌아가기
        </Link>

        <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-200">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="text-xs font-bold text-ocean-700 bg-ocean-100 px-2.5 py-0.5 rounded-full">
                  Spot #{location.id}
                </span>
                {Boolean(alreadyVisited) && (
                  <span className="flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    온체인 방문 완료 명소
                  </span>
                )}
              </div>
              <h1 className="text-2xl font-bold text-slate-900">{location.name}</h1>
              <p className="text-sm text-slate-600 mt-1">{location.description}</p>
            </div>
          </div>

          <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <div className="flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-ocean-600" />
              <span>
                목표 좌표: {location.lat.toFixed(4)}, {location.lng.toFixed(4)} (허용 반경{" "}
                {location.radiusMeter}m)
              </span>
            </div>
            <Link
              href={`/feed/${location.id}`}
              className="text-ocean-600 font-semibold hover:underline flex items-center gap-1"
            >
              <span>방문자 전용 피드 보기</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>

      {/* 지갑 연결 또는 네트워크 확인 안내 */}
      {!isConnected ? (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 mb-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-6 h-6 text-amber-600 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-amber-900">지갑 연결이 필요합니다</h3>
              <p className="text-xs text-amber-700 mt-0.5">
                GPS 서명 발급 및 Sepolia 온체인 기록을 위해 MetaMask 지갑을 연결해 주세요.
              </p>
            </div>
          </div>
          <button
            onClick={() => connect({ connector: connectors[0] })}
            disabled={isConnecting}
            className="px-4 py-2 bg-amber-600 text-white rounded-xl text-xs font-bold hover:bg-amber-700 transition shrink-0"
          >
            {isConnecting ? "연결 중..." : "지갑 연결"}
          </button>
        </div>
      ) : isWrongNetwork ? (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 mb-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-6 h-6 text-amber-600 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-amber-900">
                Sepolia 네트워크로 전환해 주세요
              </h3>
              <p className="text-xs text-amber-700 mt-0.5">
                현재 다른 네트워크에 연결되어 있습니다. Sepolia 테스트넷에서만 체크인이 가능합니다.
              </p>
            </div>
          </div>
          <button
            onClick={() => switchChain({ chainId: sepolia.id })}
            disabled={isSwitching}
            className="px-4 py-2 bg-amber-600 text-white rounded-xl text-xs font-bold hover:bg-amber-700 transition shrink-0"
          >
            {isSwitching ? "전환 중..." : "Sepolia 전환"}
          </button>
        </div>
      ) : null}

      {/* STEP 1: GPS 위치 확인 및 백엔드 서명 발급 */}
      <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-200 mb-6">
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-ocean-600 text-white text-xs font-bold flex items-center justify-center">
              1
            </span>
            <h2 className="font-bold text-slate-900 text-base">
              GPS 위치 인증 & 서명 발급
            </h2>
          </div>

          {/* 위치 모드 전환 버튼들 */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={requestRealGps}
              disabled={gpsLoading}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 text-slate-700 hover:bg-slate-200 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${gpsLoading ? "animate-spin" : ""}`} />
              실제 GPS 갱신
            </button>
            <button
              type="button"
              onClick={enableMockAtCurrentLocation}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                isMockMode
                  ? "bg-ocean-100 text-ocean-700 border border-ocean-300"
                  : "bg-slate-900 text-white hover:bg-slate-800"
              }`}
            >
              <Compass className="w-3.5 h-3.5" />
              {isMockMode ? "Mock 위치 적용됨" : "개발용 Mock 위치 켜기"}
            </button>
          </div>
        </div>

        {/* 현재 내 좌표 및 거리 상태 박스 */}
        <div className="bg-slate-50 rounded-xl p-4 border border-slate-100 mb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Navigation className="w-3.5 h-3.5 text-ocean-600" />
                <span>
                  내 현재 좌표:{" "}
                  {userCoords ? (
                    <strong className="text-slate-800 font-mono">
                      {userCoords.lat.toFixed(4)}, {userCoords.lng.toFixed(4)}
                    </strong>
                  ) : (
                    "좌표 확인 중..."
                  )}
                </span>
                {isMockMode && (
                  <span className="text-[10px] font-bold bg-ocean-100 text-ocean-700 px-1.5 py-0.5 rounded">
                    MOCK
                  </span>
                )}
              </div>

              <div className="text-xs text-slate-600">
                명소까지 거리:{" "}
                {distanceMeters !== null ? (
                  <strong
                    className={
                      isWithinRadius ? "text-emerald-600 font-bold" : "text-rose-600 font-bold"
                    }
                  >
                    {distanceMeters}m
                  </strong>
                ) : (
                  "-"
                )}{" "}
                (허용 기준: {location.radiusMeter}m 이내)
              </div>
            </div>

            <div>
              {isWithinRadius ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  반경 100m 이내 (인증 가능)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-rose-100 text-rose-700">
                  <AlertTriangle className="w-4 h-4 text-rose-600" />
                  반경 밖 ({distanceMeters !== null ? `${distanceMeters}m` : "위치 미확인"})
                </span>
              )}
            </div>
          </div>

          {gpsError && (
            <p className="mt-2 text-xs text-amber-700 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
              {gpsError}
            </p>
          )}
        </div>

        {/* 백엔드 에러 메시지 */}
        {verifyError && (
          <div className="mb-4 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{verifyError}</span>
          </div>
        )}

        {/* 서명 발급 결과 또는 인증 요청 버튼 */}
        {verifyResult && remainingSeconds > 0 ? (
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-emerald-800 font-bold text-sm">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                <span>백엔드 GPS 검증 완료 (서명 발급됨)</span>
              </div>
              <span className="flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-white px-2.5 py-1 rounded-full border border-emerald-200">
                <Clock className="w-3.5 h-3.5" />
                유효시간 {Math.floor(remainingSeconds / 60)}분 {remainingSeconds % 60}초
              </span>
            </div>
            <div className="text-[11px] text-emerald-700 font-mono break-all bg-white/80 p-2.5 rounded-lg border border-emerald-100">
              <div>Nonce: {verifyResult.nonce}</div>
              <div className="truncate">Signature: {verifyResult.signature}</div>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleVerifyGps}
            disabled={!isConnected || isWrongNetwork || !userCoords || verifyingGps}
            className="w-full py-3 px-4 bg-ocean-600 text-white rounded-xl font-bold text-sm hover:bg-ocean-700 active:scale-[0.99] transition shadow-md shadow-ocean-600/20 disabled:opacity-50 disabled:pointer-events-none flex items-center justify-center gap-2"
          >
            {verifyingGps ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>백엔드 GPS 검증 및 서명 발급 중...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" />
                <span>GPS 위치 인증하고 서명 받기</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* STEP 2: 여행 사진 & 메모 작성 후 온체인 기록 */}
      <div
        className={`bg-white rounded-2xl p-6 shadow-sm border border-slate-200 transition ${
          !verifyResult || remainingSeconds <= 0 ? "opacity-60" : ""
        }`}
      >
        <div className="flex items-center gap-2 mb-4">
          <span className="w-6 h-6 rounded-full bg-ocean-600 text-white text-xs font-bold flex items-center justify-center">
            2
          </span>
          <h2 className="font-bold text-slate-900 text-base">
            여행 기록 작성 & Sepolia 온체인 저장
          </h2>
        </div>

        <div className="space-y-4">
          {/* 사진 업로드 영역 */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
              <ImageIcon className="w-4 h-4 text-ocean-600" />
              <span>인증 사진 (선택 / Pinata IPFS 연동)</span>
            </label>

            <div className="flex flex-col sm:flex-row gap-3">
              <label className="flex-1 flex flex-col items-center justify-center border-2 border-dashed border-slate-200 rounded-xl p-4 cursor-pointer hover:border-ocean-500 hover:bg-ocean-50/30 transition text-center">
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt="미리보기"
                    className="h-32 w-full object-cover rounded-lg mb-2"
                  />
                ) : (
                  <Upload className="w-6 h-6 text-slate-400 mb-1.5" />
                )}
                <span className="text-xs font-semibold text-slate-700">
                  {selectedFile ? selectedFile.name : "클릭하여 여행 사진 선택"}
                </span>
                <span className="text-[11px] text-slate-400 mt-0.5">
                  JPG, PNG, WEBP 지원
                </span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  disabled={!verifyResult || isSigningTx || isConfirmingTx}
                  className="hidden"
                />
              </label>
            </div>

            {uploadingIpfs && (
              <div className="mt-2 flex items-center gap-1.5 text-xs text-ocean-600 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>IPFS에 사진 업로드 중...</span>
              </div>
            )}

            {uploadError && (
              <p className="mt-1.5 text-[11px] text-amber-600">{uploadError}</p>
            )}

            <div className="mt-2">
              <input
                type="text"
                value={photoIPFS}
                onChange={(e) => setPhotoIPFS(e.target.value)}
                placeholder="직접 IPFS URI 입력 가능 (예: ipfs://Qm... 또는 비워두면 자동 생성)"
                disabled={!verifyResult || isSigningTx || isConfirmingTx}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-ocean-500 font-mono text-slate-700"
              />
            </div>
          </div>

          {/* 여행 메모 영역 */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
              <MessageSquare className="w-4 h-4 text-ocean-600" />
              <span>여행 한줄 기록 (온체인 영구 저장) *</span>
            </label>
            <textarea
              rows={3}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder={`${location.name}에서의 순간을 기록해 보세요! (이 기록은 Sepolia 블록체인에 영구 저장됩니다)`}
              disabled={!verifyResult || isSigningTx || isConfirmingTx}
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-ocean-500 text-slate-800"
            />
          </div>

          {/* 트랜잭션 에러 표시 */}
          {(writeError || receiptError) && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
              <p className="font-bold mb-1">트랜잭션 실패</p>
              <p className="break-all">
                {(writeError as any)?.shortMessage ||
                  writeError?.message ||
                  receiptError?.message}
              </p>
            </div>
          )}

          {/* 온체인 기록 제출 버튼 */}
          {!isTxConfirmed && (
            <button
              type="button"
              onClick={handleRecordVisitOnChain}
              disabled={
                !verifyResult ||
                remainingSeconds <= 0 ||
                !memo.trim() ||
                isSigningTx ||
                isConfirmingTx ||
                uploadingIpfs
              }
              className="w-full py-3.5 px-4 bg-slate-900 text-white rounded-xl font-bold text-sm hover:bg-slate-800 active:scale-[0.99] transition shadow-lg disabled:opacity-50 disabled:pointer-events-none flex items-center justify-center gap-2"
            >
              {isSigningTx ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>MetaMask 지갑에서 서명을 승인해 주세요...</span>
                </>
              ) : isConfirmingTx ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Sepolia 블록체인에 기록 중입니다...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  <span>온체인 방문 기록 남기기 (recordVisit)</span>
                </>
              )}
            </button>
          )}

          {/* 트랜잭션 해시 및 성공 안내 */}
          {txHash && (
            <div
              className={`p-5 rounded-2xl border ${
                isTxConfirmed
                  ? "bg-emerald-50 border-emerald-200"
                  : "bg-ocean-50 border-ocean-200"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  {isTxConfirmed ? (
                    <>
                      <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                      <span>온체인 방문 기록이 완료되었습니다!</span>
                    </>
                  ) : (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-ocean-600" />
                      <span>트랜잭션 블록 확인 대기 중...</span>
                    </>
                  )}
                </span>

                <a
                  href={`https://sepolia.etherscan.io/tx/${txHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-ocean-700 hover:underline flex items-center gap-1"
                >
                  <span>Sepolia Etherscan</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              <p className="text-[11px] font-mono text-slate-500 break-all mb-4">
                TX: {txHash}
              </p>

              {isTxConfirmed && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-emerald-200/70">
                  <Link
                    href="/passport"
                    className="flex items-center justify-center gap-1.5 py-2.5 px-4 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 transition shadow-sm"
                  >
                    <BookOpen className="w-4 h-4" />
                    디지털 여권에서 스탬프 확인
                  </Link>
                  <Link
                    href={`/feed/${location.id}`}
                    className="flex items-center justify-center gap-1.5 py-2.5 px-4 bg-white text-slate-800 border border-slate-200 rounded-xl text-xs font-bold hover:bg-slate-50 transition"
                  >
                    <MessageSquare className="w-4 h-4 text-ocean-600" />
                    {location.name} 인증 피드 가기
                  </Link>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}