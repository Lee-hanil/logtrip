"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useAccount, useReadContracts } from "wagmi";
import { type LocationItem, type Region } from "@/types";
import { TRAVEL_LOG_ADDRESS, TRAVEL_LOG_ABI } from "@/config/contract";
import { LocationsStatus } from "@/components/LocationsStatus";
import { useLocations } from "@/hooks/useLocations";
import { useRegions } from "@/hooks/useRegions";
import {
  CLUSTER_CALCULATOR,
  CLUSTER_STYLES,
  STAMP_MARKER_SELECTED_SIZE,
  STAMP_MARKER_SIZE,
  getSpotInkColor,
  getSpotRotation,
  getStampMarkerDataUrl,
} from "@/utils/stampMarker";

type Coords = { lat: number; lng: number };
type Bounds = { minLat: number; maxLat: number; minLng: number; maxLng: number };

// 대한민국 전체 (첫 진입과 "전체" 칩)
const KOREA_CENTER: Coords = { lat: 35.9, lng: 127.8 };
const KOREA_BOUNDS: Bounds = { minLat: 33.0, maxLat: 38.7, minLng: 124.5, maxLng: 131.0 };

// 지도 폭이 좁으면(모바일) 한 단계 더 넓게
function getKoreaLevel(containerWidth: number): number {
  return containerWidth >= 640 ? 12 : 13;
}

// 지역 칩으로 이동할 때 칩 줄에 가리지 않도록 위쪽 여백을 더 줌
const REGION_BOUNDS_PADDING = { top: 64, right: 40, bottom: 40, left: 40 };

function getBoundsOf(points: Coords[]): Bounds | null {
  if (points.length === 0) return null;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  // 명소가 한 곳이어도 범위가 0이 되지 않도록 최소 여백
  const latPad = Math.max(0.03, (Math.max(...lats) - Math.min(...lats)) * 0.15);
  const lngPad = Math.max(0.03, (Math.max(...lngs) - Math.min(...lngs)) * 0.15);
  return {
    minLat: Math.min(...lats) - latPad,
    maxLat: Math.max(...lats) + latPad,
    minLng: Math.min(...lngs) - lngPad,
    maxLng: Math.max(...lngs) + lngPad,
  };
}

function isInBounds({ lat, lng }: Coords, b: Bounds): boolean {
  return lat >= b.minLat && lat <= b.maxLat && lng >= b.minLng && lng <= b.maxLng;
}

// 대체 지도(SVG)용: 현재 범위의 위경도를 여권 지도 프레임 내 퍼센트(x%, y%) 좌표로 변환
function projectToPassportMap(lat: number, lng: number, b: Bounds): { x: number; y: number } {
  const x = ((lng - b.minLng) / (b.maxLng - b.minLng)) * 76 + 12;
  const y = ((b.maxLat - lat) / (b.maxLat - b.minLat)) * 72 + 16;

  return {
    x: Math.max(10, Math.min(90, x)),
    y: Math.max(14, Math.min(88, y)),
  };
}

// 37.6918 -> 37°41'
function formatDegree(value: number): string {
  const deg = Math.floor(value);
  const min = Math.round((value - deg) * 60);
  return min === 60 ? `${deg + 1}°00'` : `${deg}°${String(min).padStart(2, "0")}'`;
}

const MOCK_COORDS_KEY = "logtrip_mock_coords";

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

  const {
    locations,
    isLoading: loadingLocations,
    isError: locationsError,
    isRetrying: retryingLocations,
    retry: retryLocations,
    getLocation,
  } = useLocations();

  const {
    regions,
    isError: regionsError,
    isRetrying: retryingRegions,
    retry: retryRegions,
  } = useRegions();

  // undefined: 아직 고르지 않음(첫 명소 표시) / null: 사용자가 닫음
  const [selectedId, setSelectedId] = useState<number | null | undefined>(undefined);
  const selectedLocation: LocationItem | null =
    selectedId === null
      ? null
      : (selectedId !== undefined ? getLocation(selectedId) : undefined) ?? locations[0] ?? null;
  const setSelectedLocation = (loc: LocationItem | null) => setSelectedId(loc ? loc.id : null);
  const [kakaoReady, setKakaoReady] = useState(false);

  // null: 전체
  const [selectedRegion, setSelectedRegion] = useState<string | null>(null);

  // 시연/개발용 모의 위치 상태
  const [isMockEnabled, setIsMockEnabled] = useState(false);
  const [mockCoords, setMockCoords] = useState<Coords | null>(null);

  // 실제 GPS 좌표 (모의 위치가 꺼져 있을 때 사용)
  const [gpsCoords, setGpsCoords] = useState<Coords | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const mapInstanceRef = useRef<any>(null);
  const clustererRef = useRef<any>(null);
  // locationId -> { marker, 방문 여부 }
  const markersRef = useRef<Map<number, { marker: any; loc: LocationItem; visited: boolean }>>(
    new Map()
  );
  // "id:visited:selected" -> kakao.maps.MarkerImage
  const markerImagesRef = useRef<Map<string, any>>(new Map());
  const myLocationOverlayRef = useRef<any>(null);

  const myCoords = isMockEnabled ? mockCoords : gpsCoords;

  // 도장 마커 이미지 (조합별로 한 번만 생성)
  const getMarkerImage = (loc: LocationItem, visited: boolean, selected: boolean) => {
    const kakao = window.kakao;
    const key = `${loc.id}:${visited}:${selected}`;
    let image = markerImagesRef.current.get(key);
    if (!image) {
      const size = selected ? STAMP_MARKER_SELECTED_SIZE : STAMP_MARKER_SIZE;
      image = new kakao.maps.MarkerImage(
        getStampMarkerDataUrl(loc, { visited, selected }),
        new kakao.maps.Size(size, size),
        { offset: new kakao.maps.Point(size / 2, size / 2) }
      );
      markerImagesRef.current.set(key, image);
    }
    return image;
  };

  // 1. 명소 목록은 useLocations(GET /locations 단일 출처)에서 가져옴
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

  // 지역별 명소 (칩 진행도와 지도 이동에 사용)
  const locationsByRegion = useMemo(() => {
    const map = new Map<string, LocationItem[]>();
    locations.forEach((loc) => {
      if (!loc.region) return;
      map.set(loc.region, [...(map.get(loc.region) ?? []), loc]);
    });
    return map;
  }, [locations]);

  const formatProgress = (spots: LocationItem[]) => {
    if (!isConnected) return `${spots.length}곳`;
    const visitedCount = spots.filter((loc) => visitedMap.get(loc.id)).length;
    return `${visitedCount}/${spots.length}`;
  };

  // 지금 보고 있는 범위 (헤더 위경도 표시와 대체 지도 투영에 사용)
  const viewBounds: Bounds =
    (selectedRegion !== null && getBoundsOf(locationsByRegion.get(selectedRegion) ?? [])) ||
    KOREA_BOUNDS;

  // 체크인 화면에서 켜 둔 모의 위치가 있으면 그대로 이어받음
  useEffect(() => {
    const saved = readSavedMockCoords();
    if (saved) {
      // 목록에 없는 id면 selectedLocation이 첫 명소로 대체됨
      if (saved.locationId !== undefined) setSelectedId(saved.locationId);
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

  // 3. Kakao Map 초기화 (대한민국 전체) + 마커 클러스터러
  useEffect(() => {
    if (typeof window === "undefined") return;

    const kakao = window.kakao;
    if (!kakao || !kakao.maps) {
      setKakaoReady(false);
      return;
    }

    kakao.maps.load(() => {
      const container = document.getElementById("kakao-map");
      if (!container || mapInstanceRef.current) return;

      const map = new kakao.maps.Map(container, {
        center: new kakao.maps.LatLng(KOREA_CENTER.lat, KOREA_CENTER.lng),
        level: getKoreaLevel(container.clientWidth),
      });
      mapInstanceRef.current = map;

      // libraries=clusterer로 SDK를 불러온 경우에만 클러스터러 사용
      if (kakao.maps.MarkerClusterer) {
        clustererRef.current = new kakao.maps.MarkerClusterer({
          map,
          gridSize: 60,
          averageCenter: true,
          minClusterSize: 2,
          calculator: CLUSTER_CALCULATOR,
          styles: CLUSTER_STYLES,
        });
      }

      setKakaoReady(true);
    });
  }, []);

  // 4. 도장 마커 생성 (명소 목록·방문 여부가 바뀔 때만 다시 만듦)
  useEffect(() => {
    const kakao = window.kakao;
    const map = mapInstanceRef.current;
    if (!kakaoReady || !map) return;

    const clusterer = clustererRef.current;
    if (clusterer) {
      clusterer.clear();
    } else {
      markersRef.current.forEach(({ marker }) => marker.setMap(null));
    }
    markersRef.current = new Map();

    const markers = locations.map((loc) => {
      const position = new kakao.maps.LatLng(loc.lat, loc.lng);
      const visited = Boolean(visitedMap.get(loc.id));
      // 선택 강조는 아래 effect에서 이미지만 교체
      const marker = new kakao.maps.Marker({
        position,
        title: loc.name,
        clickable: true,
        image: getMarkerImage(loc, visited, false),
      });
      kakao.maps.event.addListener(marker, "click", () => {
        setSelectedId(loc.id);
        map.panTo(position);
      });
      markersRef.current.set(loc.id, { marker, loc, visited });
      return marker;
    });

    if (clusterer) {
      clusterer.addMarkers(markers);
    } else {
      markers.forEach((marker) => marker.setMap(map));
    }
  }, [kakaoReady, locations, visitedMap]);

  // 5. 선택 상태는 마커를 다시 만들지 않고 이미지만 교체
  const selectedLocationId = selectedLocation?.id;
  useEffect(() => {
    const kakao = window.kakao;
    if (!kakaoReady || !kakao?.maps) return;

    markersRef.current.forEach(({ marker, loc, visited }) => {
      const selected = loc.id === selectedLocationId;
      marker.setImage(getMarkerImage(loc, visited, selected));
      marker.setZIndex(selected ? 3 : 1);
    });
  }, [kakaoReady, locations, visitedMap, selectedLocationId]);

  // 6. 내 위치 점 오버레이 (도장 마커와 별도로 관리)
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

  // 7. 모의 위치를 켜거나 다른 명소로 옮기면, 그 위치가 화면 밖일 때 지도를 옮김
  useEffect(() => {
    const kakao = typeof window !== "undefined" ? window.kakao : undefined;
    const map = mapInstanceRef.current;
    if (!kakaoReady || !kakao?.maps || !map || !isMockEnabled || !mockCoords) return;

    const position = new kakao.maps.LatLng(mockCoords.lat, mockCoords.lng);
    if (!map.getBounds().contain(position)) {
      map.setCenter(position);
    }
  }, [kakaoReady, isMockEnabled, mockCoords]);

  // 지역 칩: 그 지역 명소가 모두 보이게 이동 (null이면 대한민국 전체)
  const handleSelectRegion = (region: Region | null) => {
    setSelectedRegion(region ? region.name : null);

    const kakao = window.kakao;
    const map = mapInstanceRef.current;
    if (!kakaoReady || !kakao?.maps || !map) return;

    if (!region) {
      map.setLevel(getKoreaLevel(map.getNode().clientWidth));
      map.setCenter(new kakao.maps.LatLng(KOREA_CENTER.lat, KOREA_CENTER.lng));
      return;
    }

    const spots = locationsByRegion.get(region.name) ?? [];
    if (spots.length <= 1) {
      // 명소가 한 곳 이하면 /regions의 중심과 레벨 사용
      map.setLevel(region.level);
      map.setCenter(new kakao.maps.LatLng(region.center.lat, region.center.lng));
      return;
    }

    const bounds = new kakao.maps.LatLngBounds();
    spots.forEach((loc) => bounds.extend(new kakao.maps.LatLng(loc.lat, loc.lng)));
    const { top, right, bottom, left } = REGION_BOUNDS_PADDING;
    map.setBounds(bounds, top, right, bottom, left);
  };

  // 대체 지도(SVG)에서는 현재 범위 안에 있을 때만 내 위치 점을 표시
  const myFallbackPosition =
    myCoords && isInBounds(myCoords, viewBounds)
      ? projectToPassportMap(myCoords.lat, myCoords.lng, viewBounds)
      : null;
  const isFallbackWide = selectedRegion === null;

  const isSelectedVisited = selectedLocation
    ? Boolean(visitedMap.get(selectedLocation.id))
    : false;

  const chipClassName = (active: boolean) =>
    `shrink-0 px-2.5 py-1 text-xs border rounded-[2px] flex items-center gap-1.5 ${
      active
        ? "bg-cover-navy text-paper border-cover-navy font-semibold"
        : "bg-paper text-ink-black border-guilloche"
    }`;

  return (
    <div className="flex-1 py-6 px-3 sm:px-6">
      {/* 제안 1번: 전체 화면(100vw) 대신 /passport와 동일한 여권 펼침면 프레임(최대 폭 760px)에 수납 */}
      <div className="max-w-[760px] mx-auto border-2 border-cover-navy bg-paper passport-guilloche-sheet">
        {/* 여권 페이지 상단 헤더 (명소 색인 + 현재 범위 위경도) */}
        <header className="px-4 sm:px-6 py-3.5 border-b border-guilloche bg-paper flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
          <div className="flex items-baseline gap-2.5">
            <h1 className="font-display text-xl tracking-tight text-ink-black">
              전국 명소 색인
            </h1>
            <span className="font-mono text-[11px] text-ink-black/60">
              PAGE 01
            </span>
          </div>
          <span className="font-mono text-[11px] text-ink-black/70">
            {formatDegree(viewBounds.minLat)}N - {formatDegree(viewBounds.maxLat)}N /{" "}
            {formatDegree(viewBounds.minLng)}E - {formatDegree(viewBounds.maxLng)}E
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

          {/* 카카오 타일 미표시 시에도 빈 공간이 되지 않도록 위경도 격자와 좌표 비례 원형 도장 마커 표시 */}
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
              </svg>

              {/* 현재 범위 안의 명소만 위경도 비율 위치에 원형 도장 마커로 표시 */}
              {locations
                .filter((loc) => isInBounds(loc, viewBounds))
                .map((loc) => {
                  const pos = projectToPassportMap(loc.lat, loc.lng, viewBounds);
                  const visited = Boolean(visitedMap.get(loc.id));
                  const ink = getSpotInkColor(loc.id);
                  const isSelected = selectedLocation?.id === loc.id;
                  const rot = getSpotRotation(loc.id);
                  const sizeClass = isFallbackWide
                    ? isSelected
                      ? "w-11 h-11"
                      : "w-9 h-9"
                    : isSelected
                      ? "w-14 h-14"
                      : "w-12 h-12";

                  return (
                    <button
                      key={loc.id}
                      type="button"
                      title={loc.name}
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
                      className={`absolute rounded-full flex flex-col items-center justify-center font-semibold leading-tight ${
                        isFallbackWide ? "text-[9px]" : "text-[10px]"
                      } ${sizeClass} ${isSelected ? "z-[11]" : "z-10"} ${
                        visited ? "border-2" : "border-2 border-dashed"
                      }`}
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

          {/* 명소 목록 로딩 / 에러: 지도 위를 덮는 안내 (지도 컨테이너는 유지) */}
          {(loadingLocations || locationsError) && (
            <LocationsStatus
              isError={locationsError}
              isRetrying={retryingLocations}
              onRetry={retryLocations}
              className="absolute inset-0 z-30 bg-paper/95 p-6"
            />
          )}

          {/* 지역 칩: 전체 + /regions 순서, 옆에 방문 진행도 (모바일 가로 스크롤) */}
          <div className="absolute top-3 left-3 right-3 z-20 flex gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => handleSelectRegion(null)}
              aria-pressed={selectedRegion === null}
              className={chipClassName(selectedRegion === null)}
            >
              <span>전체</span>
              <span className="font-mono text-[10px] opacity-80">{formatProgress(locations)}</span>
            </button>

            {regions.map((region) => {
              const isActive = selectedRegion === region.name;
              return (
                <button
                  key={region.name}
                  type="button"
                  onClick={() => handleSelectRegion(region)}
                  aria-pressed={isActive}
                  className={chipClassName(isActive)}
                >
                  <span>{region.name}</span>
                  <span className="font-mono text-[10px] opacity-80">
                    {formatProgress(locationsByRegion.get(region.name) ?? [])}
                  </span>
                </button>
              );
            })}

            {regionsError && (
              <button
                type="button"
                onClick={retryRegions}
                disabled={retryingRegions}
                className="shrink-0 px-2.5 py-1 text-xs border border-ink-red text-ink-red bg-paper rounded-[2px]"
              >
                {retryingRegions ? "지역 목록을 다시 불러오는 중" : "지역 목록을 불러오지 못했어요 · 다시 시도"}
              </button>
            )}
          </div>
        </div>

        {/* 기존 하단 시트 구조 그대로 유지 */}
        {selectedLocation && (
          <section className="bg-paper px-4 py-5">
            <div className="max-w-[390px] sm:max-w-[520px] mx-auto space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-guilloche pb-3">
                <div>
                  {selectedLocation.region && (
                    <span className="font-mono text-[11px] text-ink-black/60">
                      {selectedLocation.region}
                    </span>
                  )}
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
