"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  MapPin,
  Navigation,
  Compass,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  ChevronRight,
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  Info,
} from "lucide-react";
import { type LocationItem } from "@/types";
import { calculateDistanceMeters } from "@/utils/haversine";

// 백엔드 API 연결 실패 시 사용할 강릉 7대 명소 기본 데이터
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

export default function HomePage() {
  const [locations, setLocations] = useState<LocationItem[]>(DEFAULT_LOCATIONS);
  const [selectedLocation, setSelectedLocation] = useState<LocationItem | null>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [hasKakaoKey, setHasKakaoKey] = useState(true);

  // 내 현재 위치 상태
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);

  // 개발용 Mock 위치 토글 상태
  const [isMockEnabled, setIsMockEnabled] = useState(false);
  const [selectedMockLocationId, setSelectedMockLocationId] = useState<number>(1);

  const mapInstanceRef = useRef<any>(null);
  const userMarkerRef = useRef<any>(null);

  // 1. 명소 목록 불러오기 (GET /locations)
  useEffect(() => {
    const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000";
    fetch(`${backendUrl}/locations`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to fetch locations");
        return res.json();
      })
      .then((data: LocationItem[]) => {
        if (Array.isArray(data) && data.length > 0) {
          setLocations(data);
          setSelectedLocation(data[0]);
        }
      })
      .catch(() => {
        // 백엔드 미실행 시 fallback 데이터 유지
        setSelectedLocation(DEFAULT_LOCATIONS[0]);
      });
  }, []);

  // 2. 브라우저 실제 GPS 위치 감지
  useEffect(() => {
    if (typeof window === "undefined" || !("geolocation" in navigator)) return;

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!isMockEnabled) {
          setUserCoords({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
          });
        }
      },
      (err) => {
        console.warn("Geolocation permission denied or failed:", err);
      },
      { enableHighAccuracy: true, timeout: 5000 }
    );
  }, [isMockEnabled]);

  // 3. Mock 위치 적용 로직
  useEffect(() => {
    if (isMockEnabled) {
      const mockTarget = locations.find((l) => l.id === selectedMockLocationId);
      if (mockTarget) {
        setUserCoords({
          lat: mockTarget.lat,
          lng: mockTarget.lng,
        });
        localStorage.setItem(
          "logtrip_mock_coords",
          JSON.stringify({ lat: mockTarget.lat, lng: mockTarget.lng, locationId: mockTarget.id })
        );
      }
    } else {
      localStorage.removeItem("logtrip_mock_coords");
    }
  }, [isMockEnabled, selectedMockLocationId, locations]);

  // 4. Kakao Map 초기화 (autoload=false)
  useEffect(() => {
    if (typeof window === "undefined") return;

    const kakao = window.kakao;
    if (!kakao || !kakao.maps) {
      setHasKakaoKey(false);
      return;
    }

    kakao.maps.load(() => {
      const container = document.getElementById("kakao-map");
      if (!container) return;

      const defaultCenter = new kakao.maps.LatLng(37.785, 128.92);
      const options = {
        center: defaultCenter,
        level: 8,
      };

      const map = new kakao.maps.Map(container, options);
      mapInstanceRef.current = map;
      setMapLoaded(true);

      // 명소별 마커 및 100m 반경 원 그리기
      locations.forEach((loc) => {
        const markerPosition = new kakao.maps.LatLng(loc.lat, loc.lng);

        // 마커 생성
        const marker = new kakao.maps.Marker({
          position: markerPosition,
          map: map,
          title: loc.name,
        });

        // 100m 허용 반경 Circle
        new kakao.maps.Circle({
          map: map,
          center: markerPosition,
          radius: loc.radiusMeter, // 100m
          strokeWeight: 2,
          strokeColor: "#0284c7",
          strokeOpacity: 0.8,
          strokeStyle: "dashed",
          fillColor: "#38bdf8",
          fillOpacity: 0.2,
        });

        // 마커 클릭 시 선택
        kakao.maps.event.addListener(marker, "click", () => {
          setSelectedLocation(loc);
          map.panTo(markerPosition);
        });
      });
    });
  }, [locations]);

  // 5. 내 위치 마커 업데이트
  useEffect(() => {
    if (!mapInstanceRef.current || !userCoords || typeof window === "undefined") return;
    const kakao = window.kakao;
    if (!kakao || !kakao.maps) return;

    const map = mapInstanceRef.current;
    const userPosition = new kakao.maps.LatLng(userCoords.lat, userCoords.lng);

    if (userMarkerRef.current) {
      userMarkerRef.current.setPosition(userPosition);
    } else {
      // 내 위치 커스텀 오버레이 또는 마커 생성
      const userMarker = new kakao.maps.Marker({
        position: userPosition,
        map: map,
        title: "내 현재 위치",
      });
      userMarkerRef.current = userMarker;
    }
  }, [userCoords]);

  // 내 위치와 선택된 명소 간의 거리 계산
  const distanceToSelected =
    userCoords && selectedLocation
      ? calculateDistanceMeters(userCoords.lat, userCoords.lng, selectedLocation.lat, selectedLocation.lng)
      : null;

  const isWithinRadius =
    distanceToSelected !== null && selectedLocation
      ? distanceToSelected <= selectedLocation.radiusMeter
      : false;

  return (
    <div className="relative flex-1 flex flex-col md:flex-row h-[calc(100vh-64px)] overflow-hidden">
      {/* 개발용 Mock 위치 토글 플로팅 바 */}
      <div className="absolute top-4 right-4 z-20 bg-white/95 backdrop-blur-md rounded-xl p-3 shadow-lg border border-slate-200 text-xs flex flex-col gap-2 max-w-xs">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 font-semibold text-slate-800">
            <Compass className="w-4 h-4 text-ocean-600" />
            <span>개발용 Mock 위치</span>
          </div>
          <button
            onClick={() => setIsMockEnabled(!isMockEnabled)}
            className="flex items-center text-ocean-600 hover:text-ocean-700 transition"
          >
            {isMockEnabled ? (
              <ToggleRight className="w-6 h-6 text-ocean-600" />
            ) : (
              <ToggleLeft className="w-6 h-6 text-slate-400" />
            )}
          </button>
        </div>

        {isMockEnabled ? (
          <div className="flex flex-col gap-1.5 pt-1 border-t border-slate-100">
            <span className="text-[11px] text-slate-500">모의 위치로 이동할 명소 선택:</span>
            <select
              value={selectedMockLocationId}
              onChange={(e) => setSelectedMockLocationId(Number(e.target.value))}
              className="bg-slate-50 border border-slate-200 rounded px-2 py-1 text-slate-700 font-medium text-xs focus:outline-none focus:ring-1 focus:ring-ocean-500"
            >
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name} (반경 100m)
                </option>
              ))}
            </select>
            <span className="text-[10px] text-emerald-600 font-medium">
              ✓ 선택한 명소 좌표로 내 위치가 모의 설정되었습니다.
            </span>
          </div>
        ) : (
          <span className="text-[11px] text-slate-400">
            실제 강릉 현장에 있지 않을 때 켜면 원하는 명소의 GPS로 체크인할 수 있습니다.
          </span>
        )}
      </div>

      {/* 지도 영역 */}
      <div className="flex-1 relative bg-slate-100">
        <div id="kakao-map" className="w-full h-full" />

        {/* 카카오 지도 API 키 미설정 안내 배너 */}
        {!hasKakaoKey && (
          <div className="absolute inset-0 flex items-center justify-center p-6 bg-slate-900/60 backdrop-blur-sm z-10">
            <div className="bg-white rounded-2xl p-6 max-w-md shadow-2xl border border-slate-100 text-center">
              <div className="w-12 h-12 rounded-full bg-amber-100 text-amber-600 mx-auto flex items-center justify-center mb-3">
                <AlertCircle className="w-6 h-6" />
              </div>
              <h3 className="font-bold text-lg text-slate-900 mb-1">카카오 지도 키 등록 안내</h3>
              <p className="text-xs text-slate-500 mb-4 leading-relaxed">
                지도를 화면에 표시하려면 <code className="bg-slate-100 px-1.5 py-0.5 rounded text-ocean-700 font-semibold">.env.local</code>에
                카카오 지도 JavaScript 키(<code className="text-slate-700">NEXT_PUBLIC_KAKAO_KEY</code>)를 설정해야 합니다.
              </p>
              <div className="bg-slate-50 p-3 rounded-lg text-left text-xs font-mono text-slate-600 mb-4">
                NEXT_PUBLIC_KAKAO_KEY=your_kakao_javascript_key
              </div>
              <p className="text-[11px] text-slate-400">
                (키가 없어도 우측 명소 리스트와 체크인 기능은 정상 작동합니다)
              </p>
            </div>
          </div>
        )}

        {/* 내 위치로 이동 버튼 */}
        <button
          onClick={() => {
            if (mapInstanceRef.current && userCoords && window.kakao) {
              const kakao = window.kakao;
              mapInstanceRef.current.panTo(new kakao.maps.LatLng(userCoords.lat, userCoords.lng));
            }
          }}
          disabled={!userCoords}
          className="absolute bottom-6 left-6 z-10 flex items-center gap-1.5 bg-white text-slate-700 px-3.5 py-2 rounded-xl shadow-lg border border-slate-200 text-xs font-semibold hover:bg-slate-50 active:scale-95 transition disabled:opacity-50"
        >
          <Navigation className="w-4 h-4 text-ocean-600" />
          내 위치로 이동
        </button>
      </div>

      {/* 우측/하단 명소 리스트 및 선택 카드 패널 */}
      <div className="w-full md:w-96 bg-white border-l border-slate-200 flex flex-col h-72 md:h-full z-10 shadow-xl overflow-y-auto">
        <div className="p-4 border-b border-slate-100 bg-slate-50/70 sticky top-0 backdrop-blur-sm z-10">
          <div className="flex items-center justify-between mb-1">
            <h2 className="font-bold text-slate-900 text-base flex items-center gap-2">
              <MapPin className="w-5 h-5 text-ocean-600" />
              강릉 명소 목록
            </h2>
            <span className="text-xs font-semibold text-ocean-700 bg-ocean-100 px-2 py-0.5 rounded-full">
              총 {locations.length}곳
            </span>
          </div>
          <p className="text-xs text-slate-500">
            반경 100m 이내에 도달하면 온체인 방문 기록을 남길 수 있습니다.
          </p>
        </div>

        {/* 선택된 명소 상세 카드 */}
        {selectedLocation && (
          <div className="p-4 bg-gradient-to-b from-ocean-50/50 to-transparent border-b border-slate-100">
            <div className="flex items-start justify-between gap-2 mb-2">
              <div>
                <span className="text-[10px] font-bold text-ocean-600 uppercase tracking-wider">
                  Location #{selectedLocation.id}
                </span>
                <h3 className="font-bold text-lg text-slate-900 leading-tight">
                  {selectedLocation.name}
                </h3>
              </div>

              {/* 반경 내 도달 여부 배지 */}
              {isWithinRadius ? (
                <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-100 px-2.5 py-1 rounded-full shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  인증 가능 (반경 안)
                </span>
              ) : (
                <span className="flex items-center gap-1 text-[11px] font-medium text-slate-500 bg-slate-100 px-2.5 py-1 rounded-full shrink-0">
                  <Info className="w-3.5 h-3.5" />
                  {distanceToSelected !== null ? `${distanceToSelected}m 거리` : "위치 확인 중"}
                </span>
              )}
            </div>

            <p className="text-xs text-slate-600 mb-4 leading-relaxed">
              {selectedLocation.description}
            </p>

            {/* 액션 버튼 그룹 */}
            <div className="grid grid-cols-2 gap-2">
              <Link
                href={`/check-in/${selectedLocation.id}${
                  isMockEnabled ? `?mockLat=${selectedLocation.lat}&mockLng=${selectedLocation.lng}` : ""
                }`}
                className="flex items-center justify-center gap-1.5 px-3 py-2.5 bg-ocean-600 text-white rounded-xl text-xs font-bold hover:bg-ocean-700 shadow-md shadow-ocean-600/20 active:scale-95 transition"
              >
                <ShieldCheck className="w-4 h-4" />
                체크인하기
              </Link>

              <Link
                href={`/feed/${selectedLocation.id}`}
                className="flex items-center justify-center gap-1.5 px-3 py-2.5 bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold hover:bg-slate-200 transition"
              >
                <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
                인증 피드
              </Link>
            </div>
          </div>
        )}

        {/* 전체 명소 리스트 */}
        <div className="flex-1 divide-y divide-slate-100">
          {locations.map((loc) => {
            const isSelected = selectedLocation?.id === loc.id;
            const dist = userCoords
              ? calculateDistanceMeters(userCoords.lat, userCoords.lng, loc.lat, loc.lng)
              : null;
            const inRange = dist !== null && dist <= loc.radiusMeter;

            return (
              <div
                key={loc.id}
                onClick={() => {
                  setSelectedLocation(loc);
                  if (mapInstanceRef.current && window.kakao) {
                    const kakao = window.kakao;
                    mapInstanceRef.current.panTo(new kakao.maps.LatLng(loc.lat, loc.lng));
                  }
                }}
                className={`p-3.5 flex items-center justify-between cursor-pointer transition ${
                  isSelected ? "bg-ocean-50/80 border-l-4 border-ocean-600" : "hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold ${
                      isSelected
                        ? "bg-ocean-600 text-white"
                        : inRange
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    #{loc.id}
                  </div>
                  <div>
                    <h4 className="font-semibold text-sm text-slate-900 leading-tight">
                      {loc.name}
                    </h4>
                    <span className="text-[11px] text-slate-500">
                      {dist !== null ? `${dist}m` : "반경 100m"}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1 text-slate-400">
                  {inRange && (
                    <span className="w-2 h-2 rounded-full bg-emerald-500" title="반경 내 위치" />
                  )}
                  <ChevronRight className="w-4 h-4" />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
