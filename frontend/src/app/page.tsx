"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useAccount, useReadContracts } from "wagmi";
import { type LocationItem } from "@/types";
import { TRAVEL_LOG_ADDRESS, TRAVEL_LOG_ABI } from "@/config/contract";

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

// 도장 잉크 4색 (locationId를 시드로 결정론적 배정)
const STAMP_INK_COLORS = ["#5B3FA8", "#C23A2B", "#1F7A7A", "#1B1B1F"] as const;

function getSpotInkColor(locationId: number): string {
  return STAMP_INK_COLORS[locationId % STAMP_INK_COLORS.length];
}

// 강릉 7개 명소 위경도 범위를 여권 지도 프레임 내 퍼센트(x%, y%) 좌표로 변환
function projectToPassportMap(lat: number, lng: number): { x: number; y: number } {
  const minLat = 37.675;
  const maxLat = 37.825;
  const minLng = 128.86;
  const maxLng = 129.055;

  const x = ((lng - minLng) / (maxLng - minLng)) * 76 + 12;
  const y = ((maxLat - lat) / (maxLat - minLat)) * 72 + 16;

  return {
    x: Math.max(10, Math.min(90, x)),
    y: Math.max(14, Math.min(88, y)),
  };
}

const MOCK_COORDS_KEY = "logtrip_mock_coords";

type Coords = { lat: number; lng: number };

function readSavedMockCoords(): (Coords & { locationId?: number }) | null {
  try {
    const saved = localStorage.getItem(MOCK_COORDS_KEY);
    if (!saved) return null;
    const parsed = JSON.parse(saved);
    if (typeof parsed.lat === "number" && typeof parsed.lng === "number") {
      return {
        lat: parsed.lat,
        lng: parsed.lng,
        locationId: typeof parsed.locationId === "number" ? parsed.locationId : undefined,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

// 내 위치 점: 도장 마커와 구분되는 작은 네이비 점 + 금박 테두리
const MY_LOCATION_DOT_STYLE = {
  width: "14px",
  height: "14px",
  borderRadius: "9999px",
  backgroundColor: "#0F1E3C",
  border: "2px solid #C9A24B",
  boxShadow: "0 0 0 2px #E3EAE6",
} as const;

export default function HomePage() {
  const { address, isConnected } = useAccount();

  const [locations, setLocations] = useState<LocationItem[]>(DEFAULT_LOCATIONS);
  const [selectedLocation, setSelectedLocation] = useState<LocationItem | null>(
    DEFAULT_LOCATIONS[0]
  );
  const [kakaoReady, setKakaoReady] = useState(false);

  // 시연/개발용 모의 위치 상태
  const [isMockEnabled, setIsMockEnabled] = useState(false);
  const [mockCoords, setMockCoords] = useState<Coords | null>(null);

  // 실제 GPS 좌표 (모의 위치가 꺼져 있을 때 사용)
  const [gpsCoords, setGpsCoords] = useState<Coords | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const mapInstanceRef = useRef<any>(null);
  const overlaysRef = useRef<any[]>([]);
  const myLocationOverlayRef = useRef<any>(null);

  const myCoords = isMockEnabled ? mockCoords : gpsCoords;

  // 1. 백엔드 명소 목록 조회
  useEffect(() => {
    const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000";
    fetch(`${backendUrl}/locations`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed");
        return res.json();
      })
      .then((data: LocationItem[]) => {
        if (Array.isArray(data) && data.length > 0) {
          setLocations(data);
          setSelectedLocation((prev) => prev || data[0]);
        }
      })
      .catch(() => {
        setLocations(DEFAULT_LOCATIONS);
      });
  }, []);

  // 2. 각 명소별 hasVisited(user, locationId) 온체인 일괄 조회
  const visitedContracts = useMemo(() => {
    if (!address) return [];
    return locations.map((loc) => ({
      address: TRAVEL_LOG_ADDRESS,
      abi: TRAVEL_LOG_ABI as any,
      functionName: "hasVisited",
      args: [address, BigInt(loc.id)],
    }));
  }, [address, locations]);

  const { data: visitedResults } = useReadContracts({
    contracts: visitedContracts,
    query: {
      enabled: Boolean(isConnected && address && visitedContracts.length > 0),
    },
  });

  // locationId -> 방문 여부(boolean) 매핑
  const visitedMap = useMemo(() => {
    const map = new Map<number, boolean>();
    if (!visitedResults) return map;
    locations.forEach((loc, idx) => {
      const res = visitedResults[idx];
      map.set(loc.id, Boolean(res?.status === "success" && res.result));
    });
    return map;
  }, [locations, visitedResults]);

  // 체크인 화면에서 켜 둔 모의 위치가 있으면 그대로 이어받음
  useEffect(() => {
    const saved = readSavedMockCoords();
    if (saved) {
      const savedLocation = DEFAULT_LOCATIONS.find((loc) => loc.id === saved.locationId);
      if (savedLocation) setSelectedLocation(savedLocation);
      setMockCoords({ lat: saved.lat, lng: saved.lng });
      setIsMockEnabled(true);
    }
  }, []);

  const handleToggleMock = () => {
    if (isMockEnabled) {
      localStorage.removeItem(MOCK_COORDS_KEY);
      setIsMockEnabled(false);
      return;
    }
    setIsMockEnabled(true);
  };

  // 모의 위치 활성화 시 선택한 명소 좌표를 localStorage에 동기화
  useEffect(() => {
    if (!isMockEnabled || !selectedLocation) return;
    const coords = { lat: selectedLocation.lat, lng: selectedLocation.lng };
    setMockCoords(coords);
    localStorage.setItem(
      MOCK_COORDS_KEY,
      JSON.stringify({ ...coords, locationId: selectedLocation.id })
    );
  }, [isMockEnabled, selectedLocation]);

  // 실제 GPS 위치 추적 (모의 위치가 꺼져 있을 때만)
  useEffect(() => {
    if (isMockEnabled) return;
    if (typeof window === "undefined" || !("geolocation" in navigator)) {
      setGpsError("이 브라우저는 위치 기능을 지원하지 않아요. 모의 위치를 켜서 확인하세요.");
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGpsError(null);
      },
      (err) => {
        setGpsError(
          err.code === err.PERMISSION_DENIED
            ? "위치 권한이 꺼져 있어 내 위치를 표시할 수 없어요. 브라우저 설정에서 위치 권한을 허용하세요."
            : "현재 위치를 가져오지 못했어요. 잠시 후 다시 열거나 모의 위치를 켜세요."
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [isMockEnabled]);

  // 3. Kakao Map 초기화 및 원형 도장 마커(CustomOverlay) 렌더링
  useEffect(() => {
    if (typeof window === "undefined") return;

    const kakao = window.kakao;
    if (!kakao || !kakao.maps) {
      setKakaoReady(false);
      return;
    }

    kakao.maps.load(() => {
      const container = document.getElementById("kakao-map");
      if (!container) return;

      if (!mapInstanceRef.current) {
        const defaultCenter = new kakao.maps.LatLng(37.755, 128.945);
        mapInstanceRef.current = new kakao.maps.Map(container, {
          center: defaultCenter,
          level: 8,
        });
        setKakaoReady(true);
      }

      const map = mapInstanceRef.current;
      map.relayout();

      // 기존 오버레이 제거
      overlaysRef.current.forEach((ov) => ov.setMap(null));
      overlaysRef.current = [];

      locations.forEach((loc) => {
        const position = new kakao.maps.LatLng(loc.lat, loc.lng);
        const isVisited = Boolean(visitedMap.get(loc.id));
        const inkColor = getSpotInkColor(loc.id);
        const isSelected = selectedLocation?.id === loc.id;

        // 작은 원형 도장 마커 DOM 엘리먼트 생성
        const btn = document.createElement("button");
        btn.type = "button";
        btn.title = loc.name;
        btn.style.width = isSelected ? "46px" : "40px";
        btn.style.height = isSelected ? "46px" : "40px";
        btn.style.borderRadius = "9999px";
        btn.style.display = "flex";
        btn.style.flexDirection = "column";
        btn.style.alignItems = "center";
        btn.style.justifyContent = "center";
        btn.style.cursor = "pointer";
        btn.style.fontFamily = "var(--font-mono), monospace";
        btn.style.fontSize = "10px";
        btn.style.fontWeight = "600";
        btn.style.lineHeight = "1.1";
        btn.style.transform = `rotate(${((loc.id * 7) % 17) - 8}deg)`;

        if (isVisited) {
          btn.style.backgroundColor = inkColor;
          btn.style.color = "#E3EAE6";
          btn.style.border = "2px solid #E3EAE6";
          btn.style.outline = `2px solid ${inkColor}`;
        } else {
          btn.style.backgroundColor = "rgba(227, 234, 230, 0.92)";
          btn.style.color = "#1B1B1F";
          btn.style.border = "2px dashed #1B1B1F";
          if (isSelected) {
            btn.style.outline = "2px solid #0F1E3C";
          }
        }

        const labelSpan = document.createElement("span");
        labelSpan.textContent = loc.name.slice(0, 3);
        btn.appendChild(labelSpan);

        btn.addEventListener("click", () => {
          setSelectedLocation(loc);
          map.panTo(position);
        });

        const customOverlay = new kakao.maps.CustomOverlay({
          position,
          content: btn,
          yAnchor: 0.5,
          clickable: true,
        });

        customOverlay.setMap(map);
        overlaysRef.current.push(customOverlay);
      });
    });
  }, [locations, visitedMap, selectedLocation]);

  // 4. 내 위치 점 오버레이 (도장 마커와 별도로 관리)
  useEffect(() => {
    const kakao = typeof window !== "undefined" ? window.kakao : undefined;
    const map = mapInstanceRef.current;

    if (myLocationOverlayRef.current) {
      myLocationOverlayRef.current.setMap(null);
      myLocationOverlayRef.current = null;
    }
    if (!kakaoReady || !kakao?.maps || !map || !myCoords) return;

    const dot = document.createElement("div");
    dot.title = "내 위치";
    Object.assign(dot.style, MY_LOCATION_DOT_STYLE);

    const overlay = new kakao.maps.CustomOverlay({
      position: new kakao.maps.LatLng(myCoords.lat, myCoords.lng),
      content: dot,
      yAnchor: 0.5,
      zIndex: 5,
    });
    overlay.setMap(map);
    myLocationOverlayRef.current = overlay;
  }, [kakaoReady, myCoords]);

  // 대체 지도(SVG)에서는 지도 범위 안에 있을 때만 내 위치 점을 표시
  const myFallbackPosition =
    myCoords &&
    myCoords.lat >= 37.675 &&
    myCoords.lat <= 37.825 &&
    myCoords.lng >= 128.86 &&
    myCoords.lng <= 129.055
      ? projectToPassportMap(myCoords.lat, myCoords.lng)
      : null;

  const isSelectedVisited = selectedLocation
    ? Boolean(visitedMap.get(selectedLocation.id))
    : false;

  return (
    <div className="flex-1 py-6 px-3 sm:px-6">
      {/* 제안 1번: 전체 화면(100vw) 대신 /passport와 동일한 여권 펼침면 프레임(최대 폭 760px)에 수납 */}
      <div className="max-w-[760px] mx-auto border-2 border-cover-navy bg-paper passport-guilloche-sheet">
        {/* 여권 페이지 상단 헤더 (출입국 관할 명소 색인 + 위경도 범위) */}
        <header className="px-4 sm:px-6 py-3.5 border-b border-guilloche bg-paper flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
          <div className="flex items-baseline gap-2.5">
            <h1 className="font-display text-xl tracking-tight text-ink-black">
              강릉 출입국 관할 명소 색인
            </h1>
            <span className="font-mono text-[11px] text-ink-black/60">
              PAGE 01
            </span>
          </div>
          <span className="font-mono text-[11px] text-ink-black/70">
            37°41&apos;N - 37°48&apos;N / 128°52&apos;E - 129°02&apos;E
          </span>
        </header>

        {/* 기존 상단 보조 컨트롤 바 유지 */}
        <div className="bg-paper border-b border-guilloche px-4 py-2 flex items-center justify-between text-xs">
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1.5 text-ink-black">
              <span className="inline-block w-3 h-3 rounded-full bg-ink-red" />
              <span>방문한 명소</span>
            </span>
            <span className="flex items-center gap-1.5 text-ink-black/70">
              <span className="inline-block w-3 h-3 rounded-full border border-dashed border-ink-black" />
              <span>안 가본 명소</span>
            </span>
            <span className="flex items-center gap-1.5 text-ink-black/70">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-cover-navy border-2 border-foil-gold" />
              <span>내 위치</span>
            </span>
          </div>

          <button
            type="button"
            onClick={handleToggleMock}
            aria-pressed={isMockEnabled}
            className={`px-2.5 py-1 border text-xs font-mono rounded-[2px] ${
              isMockEnabled
                ? "bg-cover-navy text-foil-gold border-cover-navy"
                : "bg-paper text-ink-black border-guilloche"
            }`}
          >
            {isMockEnabled ? "모의 위치 켜짐" : "모의 위치 꺼짐"}
          </button>
        </div>

        {!isMockEnabled && gpsError && (
          <p className="bg-paper border-b border-guilloche px-4 py-2 text-xs text-ink-red">
            {gpsError}
          </p>
        )}

        {/* 제안 1번: 고정 높이(h-[420px]) 여권 삽화형 지도 영역 + 위경도 격자 및 원형 도장 마커 도면 */}
        <div className="relative h-[420px] w-full border-b-2 border-cover-navy overflow-hidden bg-paper">
          {/* Kakao Map 컨테이너 */}
          <div
            id="kakao-map"
            className={`w-full h-full ${kakaoReady ? "opacity-100" : "opacity-0 pointer-events-none"}`}
          />

          {/* 카카오 타일 미표시 시에도 빈 공간이 되지 않도록 위경도 격자·해안선 SVG와 좌표 비례 원형 도장 마커 표시 */}
          {!kakaoReady && (
            <div className="absolute inset-0 passport-guilloche-sheet">
              <svg
                viewBox="0 0 760 420"
                className="w-full h-full pointer-events-none"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {/* 위경도 보조선 */}
                <line x1="0" y1="105" x2="760" y2="105" stroke="#9DB8B0" strokeWidth="0.8" strokeDasharray="4 4" />
                <line x1="0" y1="210" x2="760" y2="210" stroke="#9DB8B0" strokeWidth="0.8" strokeDasharray="4 4" />
                <line x1="0" y1="315" x2="760" y2="315" stroke="#9DB8B0" strokeWidth="0.8" strokeDasharray="4 4" />
                <line x1="190" y1="0" x2="190" y2="420" stroke="#9DB8B0" strokeWidth="0.8" strokeDasharray="4 4" />
                <line x1="380" y1="0" x2="380" y2="420" stroke="#9DB8B0" strokeWidth="0.8" strokeDasharray="4 4" />
                <line x1="570" y1="0" x2="570" y2="420" stroke="#9DB8B0" strokeWidth="0.8" strokeDasharray="4 4" />

                {/* 강릉 동해안 해안선 윤곽 및 등고선 */}
                <path
                  d="M 270 0 C 310 90, 410 175, 510 265 C 575 320, 640 375, 700 420"
                  fill="none"
                  stroke="#9DB8B0"
                  strokeWidth="2"
                />
                <path
                  d="M 282 0 C 322 90, 422 175, 522 265 C 587 320, 652 375, 712 420"
                  fill="none"
                  stroke="#9DB8B0"
                  strokeWidth="0.8"
                  strokeDasharray="3 3"
                />
                <text
                  x="610"
                  y="120"
                  fill="#9DB8B0"
                  className="font-mono text-[11px] tracking-widest"
                >
                  EAST SEA (동해)
                </text>
              </svg>

              {/* 실제 위경도 비율 위치에 찍힌 7대 명소 원형 도장 마커 */}
              {locations.map((loc) => {
                const pos = projectToPassportMap(loc.lat, loc.lng);
                const visited = Boolean(visitedMap.get(loc.id));
                const ink = getSpotInkColor(loc.id);
                const isSelected = selectedLocation?.id === loc.id;
                const rot = ((loc.id * 7) % 17) - 8;

                return (
                  <button
                    key={loc.id}
                    type="button"
                    onClick={() => setSelectedLocation(loc)}
                    style={{
                      left: `${pos.x}%`,
                      top: `${pos.y}%`,
                      transform: `translate(-50%, -50%) rotate(${rot}deg)`,
                      ...(visited
                        ? {
                            backgroundColor: ink,
                            color: "#E3EAE6",
                            borderColor: "#E3EAE6",
                            outline: isSelected ? "2px solid #0F1E3C" : `2px solid ${ink}`,
                          }
                        : {
                            backgroundColor: "rgba(227, 234, 230, 0.95)",
                            color: "#1B1B1F",
                            borderColor: "#1B1B1F",
                            outline: isSelected ? "2px solid #0F1E3C" : "none",
                          }),
                    }}
                    className={`absolute z-10 rounded-full flex flex-col items-center justify-center font-mono text-[10px] font-semibold leading-tight ${
                      isSelected ? "w-14 h-14" : "w-12 h-12"
                    } ${visited ? "border-2" : "border-2 border-dashed"}`}
                  >
                    <span>{loc.name.slice(0, 3)}</span>
                  </button>
                );
              })}

              {myFallbackPosition && (
                <span
                  title="내 위치"
                  className="absolute z-20 pointer-events-none"
                  style={{
                    ...MY_LOCATION_DOT_STYLE,
                    left: `${myFallbackPosition.x}%`,
                    top: `${myFallbackPosition.y}%`,
                    transform: "translate(-50%, -50%)",
                  }}
                />
              )}
            </div>
          )}

          {/* 기존 상단 빠른 명소 선택 줄 유지 */}
          <div className="absolute top-3 left-3 right-3 z-20 flex gap-1.5 overflow-x-auto pb-1">
            {locations.map((loc) => {
              const visited = Boolean(visitedMap.get(loc.id));
              const isSelected = selectedLocation?.id === loc.id;
              return (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => {
                    setSelectedLocation(loc);
                    if (mapInstanceRef.current && window.kakao) {
                      mapInstanceRef.current.panTo(
                        new window.kakao.maps.LatLng(loc.lat, loc.lng)
                      );
                    }
                  }}
                  className={`shrink-0 px-2.5 py-1 text-xs border rounded-[2px] flex items-center gap-1.5 ${
                    isSelected
                      ? "bg-cover-navy text-paper border-cover-navy font-semibold"
                      : "bg-paper text-ink-black border-guilloche"
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      visited
                        ? "bg-ink-red"
                        : "border border-dashed border-ink-black"
                    }`}
                  />
                  <span>{loc.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 기존 하단 시트 구조 그대로 유지 */}
        {selectedLocation && (
          <section className="bg-paper px-4 py-5">
            <div className="max-w-[390px] sm:max-w-[520px] mx-auto space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-guilloche pb-3">
                <div>
                  <h2 className="font-display text-2xl tracking-tight text-ink-black">
                    {selectedLocation.name}
                  </h2>
                  <p className="text-xs text-ink-black/75 mt-1 max-w-[40ch]">
                    {selectedLocation.description}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedLocation(null)}
                  className="font-mono text-xs text-ink-black/60 px-2 py-0.5 border border-guilloche rounded-[2px]"
                >
                  닫기
                </button>
              </div>

              {/* 내 방문 상태 */}
              <div className="flex items-center justify-between text-xs">
                <span className="text-ink-black/70">내 방문 상태</span>
                <span
                  className={`font-mono font-semibold px-2 py-0.5 border rounded-[2px] ${
                    isSelectedVisited
                      ? "border-ink-teal text-ink-teal"
                      : "border-guilloche text-ink-black"
                  }`}
                >
                  {isSelectedVisited ? "방문 도장 찍힘" : "아직 방문 안 함"}
                </span>
              </div>

              {/* "도장 찍기" 버튼 하나 */}
              <Link
                href={`/check-in/${selectedLocation.id}${
                  isMockEnabled
                    ? `?mockLat=${selectedLocation.lat}&mockLng=${selectedLocation.lng}`
                    : ""
                }`}
                className="block w-full py-3 bg-cover-navy text-paper text-center text-sm font-bold rounded-[2px]"
              >
                도장 찍기
              </Link>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}