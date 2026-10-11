"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAccount, useReadContracts } from "wagmi";
import { type LocationItem, type Region } from "@/types";
import { TRAVEL_LOG_ADDRESS, TRAVEL_LOG_ABI } from "@/config/contract";
import { LocationsStatus } from "@/components/LocationsStatus";
import { RegionChips, type ChipProgress } from "@/components/map/RegionChips";
import { MapControls } from "@/components/map/MapControls";
import { SpotSheet, getSheetHeights, type SheetSnap } from "@/components/map/SpotSheet";
import { type SpotView } from "@/components/map/SpotCard";
import { DEMO_MODE, MOCK_COORDS_KEY } from "@/config/demo";
import { useLocations } from "@/hooks/useLocations";
import { useRegionProgress } from "@/hooks/useRegionProgress";
import { useRegions } from "@/hooks/useRegions";
import { calculateDistanceMeters } from "@/utils/haversine";
import {
  LABEL_GAP,
  LABEL_HEIGHT,
  LABEL_MAX_LEVEL,
  type LabelBox,
  labelPriority,
  pickVisibleLabels,
  placeLabels,
} from "@/utils/mapLabels";
import { SPOT_FOCUS_LEVEL, centerOnPoint, fitItems, getVisibleRect } from "@/utils/mapFit";
import { REGION_PIN_SCALE, getPinExtent } from "@/utils/pinGeometry";
import { CLUSTER_CALCULATOR, CLUSTER_STYLES, getPinMarker } from "@/utils/stampMarker";

type Coords = { lat: number; lng: number };
type Bounds = { minLat: number; maxLat: number; minLng: number; maxLng: number };

// 대한민국 전체 (첫 진입과 "전체" 칩)
const KOREA_CENTER: Coords = { lat: 35.9, lng: 127.8 };
const KOREA_BOUNDS: Bounds = { minLat: 33.0, maxLat: 38.7, minLng: 124.5, maxLng: 131.0 };

// 지도 폭이 좁으면(모바일) 한 단계 더 넓게
function getKoreaLevel(containerWidth: number): number {
  return containerWidth >= 640 ? 12 : 13;
}

// 카드·마커로 지도를 옮긴 직후의 idle에서는 카드 목록(화면 범위)을 다시 계산하지 않음
const PROGRAMMATIC_MOVE_MS = 1500;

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

// 대체 지도(카카오 키 없음)용: 위경도를 화면 퍼센트 좌표로. 위쪽 칩과 아래쪽 시트 자리는 비움
function projectToFallbackMap(lat: number, lng: number, b: Bounds): { x: number; y: number } {
  const x = ((lng - b.minLng) / (b.maxLng - b.minLng)) * 76 + 12;
  const y = ((b.maxLat - lat) / (b.maxLat - b.minLat)) * 56 + 22;
  return {
    x: Math.max(8, Math.min(92, x)),
    y: Math.max(20, Math.min(80, y)),
  };
}

function readSavedMockCoords(): Coords | null {
  try {
    const saved = localStorage.getItem(MOCK_COORDS_KEY);
    if (!saved) return null;
    const parsed = JSON.parse(saved);
    if (typeof parsed.lat === "number" && typeof parsed.lng === "number") {
      return { lat: parsed.lat, lng: parsed.lng };
    }
  } catch {
    // ignore
  }
  return null;
}

// 내 위치 점: 스티커 핀과 구분되는 작은 일렉트릭 블루 점 + 흰 테두리
const MY_LOCATION_DOT_STYLE = {
  width: "16px",
  height: "16px",
  borderRadius: "9999px",
  backgroundColor: "#3D5AFE",
  border: "3px solid #FFFFFF",
  boxShadow: "0 0 0 6px rgba(61, 90, 254, 0.18)",
} as const;

// 명소 이름 라벨(CustomOverlay) 모양. 선택된 곳만 잉크 네이비로 약하게 강조
const LABEL_BASE_CLASS =
  "mt-1 px-2 py-0.5 rounded-full border text-[11px] leading-4 whitespace-nowrap cursor-pointer select-none";
const LABEL_CLASS = `${LABEL_BASE_CLASS} bg-white border-line text-ink font-semibold`;
const LABEL_SELECTED_CLASS = `${LABEL_BASE_CLASS} bg-ink border-ink text-white font-extrabold`;

interface MarkerEntry {
  marker: any;
  loc: LocationItem;
  visited: boolean;
  label: any; // kakao.maps.CustomOverlay
  labelEl: HTMLDivElement;
  position: any; // kakao.maps.LatLng
}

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

  // 선택 없이 시작하고, 시트는 접힌 상태로 열림
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [snap, setSnap] = useState<SheetSnap>("collapsed");
  const [scrollRequest, setScrollRequest] = useState<{ id: number; nonce: number } | null>(null);
  const selectedLocation = selectedId !== null ? getLocation(selectedId) ?? null : null;

  const [kakaoReady, setKakaoReady] = useState(false);
  // 지금 지도 화면에 보이는 범위 ("전체"일 때 카드 목록에 사용)
  const [mapBounds, setMapBounds] = useState<Bounds>(KOREA_BOUNDS);

  // null: 전체
  const [selectedRegion, setSelectedRegion] = useState<string | null>(null);

  // 데모 위치(모의 위치) 상태
  const [isMockEnabled, setIsMockEnabled] = useState(false);
  const [mockCoords, setMockCoords] = useState<Coords | null>(null);

  // 실제 GPS 좌표 (데모 위치가 꺼져 있을 때 사용)
  const [gpsCoords, setGpsCoords] = useState<Coords | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [locateMessage, setLocateMessage] = useState<string | null>(null);

  // 지도 영역 높이 (시트 펼침 높이 계산)
  const containerRef = useRef<HTMLDivElement>(null);
  // 칩 줄 (지역 맞춤 때 위쪽 가림 높이를 잼)
  const chipsRef = useRef<HTMLDivElement>(null);
  const [containerHeight, setContainerHeight] = useState(0);

  const mapInstanceRef = useRef<any>(null);
  const clustererRef = useRef<any>(null);
  const markersRef = useRef<Map<number, MarkerEntry>>(new Map());
  // "id:visited:selected:scale" -> kakao.maps.MarkerImage
  const markerImagesRef = useRef<Map<string, any>>(new Map());
  const myLocationOverlayRef = useRef<any>(null);
  const programmaticMoveUntilRef = useRef(0);

  const myCoords = isMockEnabled ? mockCoords : gpsCoords;

  // 스티커 핀 이미지 (조합별로 한 번만 생성)
  const getMarkerImage = (loc: LocationItem, visited: boolean, selected: boolean, scale = 1) => {
    const kakao = window.kakao;
    const key = `${loc.id}:${visited}:${selected}:${scale}`;
    let image = markerImagesRef.current.get(key);
    if (!image) {
      const pin = getPinMarker(loc, { visited, selected, scale });
      image = new kakao.maps.MarkerImage(pin.url, new kakao.maps.Size(pin.width, pin.height), {
        offset: new kakao.maps.Point(pin.anchorX, pin.anchorY),
      });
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
      abi: TRAVEL_LOG_ABI,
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

  // 칩 진행도: 지갑이 연결돼 있으면 컨트랙트 getRegionProgress 결과, 아니면 명소 수만 (프론트에서 방문 수를 세지 않음)
  const chainProgress = useRegionProgress();
  const showChainProgress = isConnected && chainProgress.status === "ready";
  const progressOf = useCallback(
    (regionName: string | null): ChipProgress => {
      if (showChainProgress) {
        const rows =
          regionName === null ? chainProgress.progress : chainProgress.progress.filter((p) => p.name === regionName);
        return {
          visited: rows.reduce((sum, p) => sum + p.visited, 0),
          total: rows.reduce((sum, p) => sum + p.total, 0),
        };
      }
      const spots = regionName === null ? locations : locationsByRegion.get(regionName) ?? [];
      return { visited: 0, total: spots.length };
    },
    [showChainProgress, chainProgress.progress, locations, locationsByRegion]
  );

  // 대체 지도에서 보고 있는 범위
  const fallbackBounds: Bounds =
    (selectedRegion !== null && getBoundsOf(locationsByRegion.get(selectedRegion) ?? [])) || KOREA_BOUNDS;

  // 시트 카드: 지역을 고르면 그 지역 명소, 전체면 지도 화면에 보이는 명소. 내 위치가 있으면 가까운 순
  const sheetSpots: SpotView[] = useMemo(() => {
    const listed =
      selectedRegion !== null
        ? locationsByRegion.get(selectedRegion) ?? []
        : locations.filter((loc) => isInBounds(loc, mapBounds));
    const views = listed.map((loc) => ({
      loc,
      visited: Boolean(visitedMap.get(loc.id)),
      distance: myCoords ? calculateDistanceMeters(myCoords.lat, myCoords.lng, loc.lat, loc.lng) : null,
    }));
    if (myCoords) views.sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0));
    return views;
  }, [selectedRegion, locationsByRegion, locations, mapBounds, visitedMap, myCoords]);

  const detailSpot: SpotView | null = useMemo(() => {
    if (detailId === null) return null;
    const loc = getLocation(detailId);
    if (!loc) return null;
    return {
      loc,
      visited: Boolean(visitedMap.get(loc.id)),
      distance: myCoords ? calculateDistanceMeters(myCoords.lat, myCoords.lng, loc.lat, loc.lng) : null,
    };
  }, [detailId, getLocation, visitedMap, myCoords]);

  const sheetSummary = (() => {
    if (loadingLocations) return "명소를 불러오는 중이에요";
    if (selectedRegion !== null) {
      const { visited, total } = progressOf(selectedRegion);
      return showChainProgress ? `${selectedRegion} 도장 ${visited}/${total}` : `${selectedRegion} 명소 ${total}곳`;
    }
    return sheetSpots.length > 0 ? `지금 보이는 명소 ${sheetSpots.length}곳` : "지도를 움직여 명소를 찾아보세요";
  })();

  // 체크인 화면에서 켜 둔 데모 위치가 있으면 위치만 이어받음 (명소는 선택하지 않음)
  useEffect(() => {
    if (!DEMO_MODE) return;
    const saved = readSavedMockCoords();
    if (saved) {
      setMockCoords(saved);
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

  // 데모 위치가 켜져 있으면 고른 명소 좌표를 데모 위치로 쓰고 localStorage에 동기화
  useEffect(() => {
    if (!isMockEnabled || !selectedLocation) return;
    const coords = { lat: selectedLocation.lat, lng: selectedLocation.lng };
    setMockCoords(coords);
    localStorage.setItem(MOCK_COORDS_KEY, JSON.stringify({ ...coords, locationId: selectedLocation.id }));
  }, [isMockEnabled, selectedLocation]);

  // 실제 GPS 위치 추적 (데모 위치가 꺼져 있을 때만)
  useEffect(() => {
    if (isMockEnabled) return;
    if (typeof window === "undefined" || !("geolocation" in navigator)) {
      setGpsError("이 브라우저는 위치 기능을 지원하지 않아요. 다른 브라우저로 열어 주세요.");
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
            ? "위치 권한이 꺼져 있어요. 브라우저 설정에서 위치 권한을 허용해 주세요."
            : "현재 위치를 가져오지 못했어요. 잠시 후 다시 눌러 주세요."
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [isMockEnabled]);

  // 지도 영역 크기 변화: 시트 높이 계산 + 카카오 지도 relayout
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      setContainerHeight(el.clientHeight);
      mapInstanceRef.current?.relayout();
    });
    observer.observe(el);
    setContainerHeight(el.clientHeight);
    return () => observer.disconnect();
  }, []);

  // 라벨 겹침 처리: 줌 레벨이 충분히 가까울 때만, 화면 좌표 기준으로 겹치면 우선순위 낮은 쪽을 숨김
  // 지역을 고르면 줌 레벨과 상관없이 그 지역 명소 라벨을 모두 보이고, 겹치면 위아래로 밀어냄
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const selectedRegionRef = useRef(selectedRegion);
  selectedRegionRef.current = selectedRegion;
  const updateLabels = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const entries = Array.from(markersRef.current.entries());
    entries.forEach(([, e]) => (e.labelEl.style.transform = ""));

    const region = selectedRegionRef.current;
    if (region !== null) {
      const inRegion = entries.filter(([, e]) => e.loc.region === region);
      entries.forEach(([, e]) => (e.labelEl.style.display = e.loc.region === region ? "" : "none"));
      const projection = map.getProjection();
      const boxes: LabelBox[] = [];
      const pins: LabelBox[] = [];
      const aboveOf = new Map<number, number>();
      inRegion.forEach(([id, e]) => {
        const point = projection.containerPointFromCoords(e.position);
        const selected = id === selectedIdRef.current;
        const pin = getPinExtent(selected, REGION_PIN_SCALE);
        aboveOf.set(id, pin.above);
        const width = e.labelEl.offsetWidth || e.loc.name.length * 11 + 18;
        const height = e.labelEl.offsetHeight || LABEL_HEIGHT;
        boxes.push({
          id,
          x: point.x - width / 2,
          y: point.y + LABEL_GAP,
          width,
          height,
          priority: labelPriority(selected, e.visited),
        });
        // 라벨이 다른 핀을 덮지 않도록 핀 자리도 피함
        pins.push({
          id: -id,
          x: point.x - pin.halfWidth,
          y: point.y - pin.above,
          width: pin.halfWidth * 2,
          height: pin.above,
          priority: 0,
        });
      });
      // 후보: 핀 아래(기본) → 핀 위 → 한 줄 더 아래 → 한 줄 더 위 → 두 줄 아래 → 두 줄 위
      // (전주처럼 300m 안에 네 곳이 모인 지역도 겹치지 않게 두 줄까지 둠)
      const offsets = placeLabels(
        boxes,
        (box) => {
          const up = -((aboveOf.get(box.id) ?? 0) + 5 + LABEL_HEIGHT + LABEL_GAP);
          const step = LABEL_HEIGHT + 5;
          return [0, up, step, up - step, 2 * step, up - 2 * step];
        },
        pins
      );
      offsets.forEach((dy, id) => {
        const e = markersRef.current.get(id);
        if (e && dy !== 0) e.labelEl.style.transform = `translateY(${dy}px)`;
      });
      return;
    }

    if (map.getLevel() > LABEL_MAX_LEVEL) {
      entries.forEach(([, e]) => (e.labelEl.style.display = "none"));
      return;
    }

    // 잠깐 모두 보이게 해서 실제 너비를 잰 뒤(같은 프레임 안이라 깜빡이지 않음) 숨길 것을 고름
    entries.forEach(([, e]) => (e.labelEl.style.display = ""));
    const projection = map.getProjection();
    const node = map.getNode();
    const boxes = entries.map(([id, e]) => {
      const point = projection.containerPointFromCoords(e.position);
      const width = e.labelEl.offsetWidth || e.loc.name.length * 11 + 18;
      const height = e.labelEl.offsetHeight || 22;
      return {
        id,
        x: point.x - width / 2,
        y: point.y + 4,
        width,
        height,
        priority: labelPriority(id === selectedIdRef.current, e.visited),
      };
    });
    const visible = pickVisibleLabels(boxes, { width: node.clientWidth, height: node.clientHeight });
    entries.forEach(([id, e]) => (e.labelEl.style.display = visible.has(id) ? "" : "none"));
  }, []);

  // 마커·라벨 클릭은 effect 밖의 최신 핸들러를 부르도록 ref로 연결
  const markerClickRef = useRef<(id: number) => void>(() => {});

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

      // libraries=clusterer로 SDK를 불러온 경우에만 클러스터러 사용.
      // 라벨이 보이는 레벨에서는 클러스터를 풀어 라벨과 핀이 항상 함께 보이게 함
      if (kakao.maps.MarkerClusterer) {
        clustererRef.current = new kakao.maps.MarkerClusterer({
          map,
          gridSize: 60,
          averageCenter: true,
          minClusterSize: 2,
          minLevel: LABEL_MAX_LEVEL + 1,
          calculator: CLUSTER_CALCULATOR,
          styles: CLUSTER_STYLES,
        });
      }

      // 이동·줌이 끝날 때마다 라벨을 다시 배치하고, 사용자가 옮긴 경우에만 카드 목록 범위를 갱신
      kakao.maps.event.addListener(map, "idle", () => {
        updateLabels();
        if (Date.now() < programmaticMoveUntilRef.current) return;
        const b = map.getBounds();
        const sw = b.getSouthWest();
        const ne = b.getNorthEast();
        setMapBounds({ minLat: sw.getLat(), maxLat: ne.getLat(), minLng: sw.getLng(), maxLng: ne.getLng() });
      });

      setKakaoReady(true);
    });
  }, [updateLabels]);

  // 4. 스티커 핀과 이름 라벨 생성 (명소 목록·방문 여부가 바뀔 때만 다시 만듦)
  useEffect(() => {
    const kakao = window.kakao;
    const map = mapInstanceRef.current;
    if (!kakaoReady || !map) return;

    clustererRef.current?.clear();
    markersRef.current.forEach(({ marker, label }) => {
      marker.setMap(null);
      label.setMap(null);
    });
    markersRef.current = new Map();

    locations.forEach((loc) => {
      const position = new kakao.maps.LatLng(loc.lat, loc.lng);
      const visited = Boolean(visitedMap.get(loc.id));
      // 선택 강조는 아래 effect에서 이미지만 교체
      const marker = new kakao.maps.Marker({
        position,
        title: loc.name,
        clickable: true,
        image: getMarkerImage(loc, visited, false),
      });
      kakao.maps.event.addListener(marker, "click", () => markerClickRef.current(loc.id));

      // 라벨은 클러스터러에 넣지 않고 따로 지도에 올림 (보임 여부는 updateLabels가 정함)
      const labelEl = document.createElement("div");
      labelEl.className = LABEL_CLASS;
      labelEl.textContent = loc.name;
      labelEl.style.display = "none";
      labelEl.addEventListener("click", () => markerClickRef.current(loc.id));
      const label = new kakao.maps.CustomOverlay({
        position,
        content: labelEl,
        xAnchor: 0.5,
        yAnchor: 0,
        zIndex: 2,
        clickable: true,
      });
      label.setMap(map);

      markersRef.current.set(loc.id, { marker, loc, visited, label, labelEl, position });
    });

    applyMembership();
    applyStyles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kakaoReady, locations, visitedMap]);

  // 5. 어떤 마커를 지도에 올릴지: "전체"면 모두 클러스터러에, 지역을 고르면 그 지역만 클러스터 없이 낱개로.
  // 다른 지역 마커는 숨김. 전환은 모션 없이 바로 바뀜
  const applyMembership = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const region = selectedRegionRef.current;
    const clusterer = clustererRef.current;
    const entries = Array.from(markersRef.current.values());

    clusterer?.clear();
    entries.forEach(({ marker }) => marker.setMap(null));
    if (region === null) {
      if (clusterer) clusterer.addMarkers(entries.map(({ marker }) => marker));
      else entries.forEach(({ marker }) => marker.setMap(map));
    } else {
      entries.forEach(({ marker, loc }) => {
        if (loc.region === region) marker.setMap(map);
      });
    }
  };

  // 6. 선택·지역 상태는 마커를 다시 만들지 않고 이미지(선택 강조, 지역 1.25배)와 라벨 모양만 교체
  const applyStyles = () => {
    if (!window.kakao?.maps) return;
    const region = selectedRegionRef.current;
    markersRef.current.forEach(({ marker, loc, visited, label, labelEl }) => {
      const selected = loc.id === selectedIdRef.current;
      const scale = region !== null && loc.region === region ? REGION_PIN_SCALE : 1;
      marker.setImage(getMarkerImage(loc, visited, selected, scale));
      marker.setZIndex(selected ? 3 : 1);
      labelEl.className = selected ? LABEL_SELECTED_CLASS : LABEL_CLASS;
      label.setZIndex(selected ? 4 : 2);
    });
    updateLabels();
  };

  useEffect(() => {
    if (!kakaoReady) return;
    applyMembership();
    applyStyles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kakaoReady, selectedRegion]);

  useEffect(() => {
    if (!kakaoReady) return;
    applyStyles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kakaoReady, selectedId]);

  // 7. 내 위치 점 오버레이 (스티커 핀과 별도로 관리)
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

  // 8. 데모 위치를 켜거나 다른 명소로 옮기면, 그 위치가 화면 밖일 때 지도를 옮김
  useEffect(() => {
    const kakao = typeof window !== "undefined" ? window.kakao : undefined;
    const map = mapInstanceRef.current;
    if (!kakaoReady || !kakao?.maps || !map || !isMockEnabled || !mockCoords) return;

    const position = new kakao.maps.LatLng(mockCoords.lat, mockCoords.lng);
    if (!map.getBounds().contain(position)) {
      map.setCenter(position);
    }
  }, [kakaoReady, isMockEnabled, mockCoords]);

  // 지도 컨테이너 기준, 칩 줄과 시트(주어진 높이)에 가리지 않는 보이는 영역
  const getMapRect = (sheetHeight: number) => {
    const map = mapInstanceRef.current;
    const node = map.getNode() as HTMLElement;
    const containerTop = node.getBoundingClientRect().top;
    const chipsBottom = chipsRef.current ? chipsRef.current.getBoundingClientRect().bottom - containerTop : 0;
    const viewport = { width: node.clientWidth, height: node.clientHeight };
    return { viewport, rect: getVisibleRect({ ...viewport, chipsBottom, sheetHeight }) };
  };

  // 시트가 이 스냅·상세 상태일 때 보이는 높이
  const sheetHeightFor = (nextSnap: SheetSnap, hasDetail: boolean) =>
    getSheetHeights(containerHeight, hasDetail)[nextSnap];

  // 명소를 보이는 영역 가운데에 놓음 (기본 레벨 5). 시트가 가리는 만큼 지도 중심을 아래로 보정해 명소가 위로 올라옴
  const focusSpot = (loc: LocationItem, sheetHeight: number, level = SPOT_FOCUS_LEVEL) => {
    const kakao = window.kakao;
    const map = mapInstanceRef.current;
    if (!kakaoReady || !kakao?.maps || !map) return;
    programmaticMoveUntilRef.current = Date.now() + PROGRAMMATIC_MOVE_MS;

    const projection = map.getProjection();
    const refLevel = map.getLevel();
    const point = projection.containerPointFromCoords(new kakao.maps.LatLng(loc.lat, loc.lng));
    const { viewport, rect } = getMapRect(sheetHeight);
    const { centerX, centerY } = centerOnPoint({ point, refLevel, targetLevel: level, viewport, rect });
    const center = projection.coordsFromContainerPoint(new kakao.maps.Point(centerX, centerY));

    if (refLevel === level) {
      map.panTo(center);
    } else {
      map.setLevel(level);
      map.setCenter(center);
    }
  };

  // 카드를 넘겨 가운데 온 명소 → 선택 + 지도 이동
  const handleFocusSpot = (id: number) => {
    const loc = getLocation(id);
    if (!loc) return;
    setSelectedId(id);
    focusSpot(loc, sheetHeightFor(snap, detailId !== null));
  };

  // 카드나 목록을 누름 → 시트 안에서 상세로
  const handleOpenDetail = (id: number) => {
    const loc = getLocation(id);
    if (!loc) return;
    const nextSnap = snap === "collapsed" ? "middle" : snap;
    setSelectedId(id);
    setDetailId(id);
    setSnap(nextSnap);
    focusSpot(loc, sheetHeightFor(nextSnap, true));
  };

  // 마커나 라벨을 누름 → 선택 + 해당 카드로 스크롤 (상세가 열려 있으면 그 명소의 상세로)
  const handleMarkerClick = (id: number) => {
    const loc = getLocation(id);
    if (!loc) return;
    const nextSnap = snap === "collapsed" ? "middle" : snap;
    setSelectedId(id);
    setSnap(nextSnap);
    if (detailId !== null) {
      setDetailId(id);
    } else {
      setScrollRequest((prev) => ({ id, nonce: (prev?.nonce ?? 0) + 1 }));
    }
    focusSpot(loc, sheetHeightFor(nextSnap, detailId !== null));
  };
  markerClickRef.current = handleMarkerClick;

  const handleSnapChange = (next: SheetSnap) => {
    if (next === "collapsed") setDetailId(null);
    setSnap(next);
  };

  // 드래그 등으로 시트 높이가 바뀌면 지역에 다시 맞추지 않고, 선택한 명소만 레벨 그대로 보이는 영역 가운데로
  const currentSheetHeight = sheetHeightFor(snap, detailSpot !== null);
  const lastSheetHeightRef = useRef(currentSheetHeight);
  useEffect(() => {
    if (lastSheetHeightRef.current === currentSheetHeight) return;
    lastSheetHeightRef.current = currentSheetHeight;
    const map = mapInstanceRef.current;
    if (!map || !selectedLocation) return;
    focusSpot(selectedLocation, currentSheetHeight, map.getLevel());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSheetHeight]);

  // 지역 칩: 그 지역 명소가 핀·라벨까지 모두 보이는 가장 가까운 레벨(5보다 가깝지 않게)로 맞춤.
  // null이면 대한민국 전체
  const handleSelectRegion = (region: Region | null) => {
    const nextSelectedId =
      region && selectedLocation && selectedLocation.region !== region.name ? null : selectedId;
    setSelectedRegion(region ? region.name : null);
    setDetailId(null);
    setSelectedId(nextSelectedId);

    const kakao = window.kakao;
    const map = mapInstanceRef.current;
    if (!kakaoReady || !kakao?.maps || !map) return;

    if (!region) {
      map.setLevel(getKoreaLevel(map.getNode().clientWidth));
      map.setCenter(new kakao.maps.LatLng(KOREA_CENTER.lat, KOREA_CENTER.lng));
      return;
    }

    const spots = locationsByRegion.get(region.name) ?? [];
    if (spots.length === 0) {
      // 명소가 없으면 /regions의 중심과 레벨 사용
      map.setLevel(region.level);
      map.setCenter(new kakao.maps.LatLng(region.center.lat, region.center.lng));
      return;
    }

    const projection = map.getProjection();
    const items = spots.map((loc) => {
      const point = projection.containerPointFromCoords(new kakao.maps.LatLng(loc.lat, loc.lng));
      const labelWidth = markersRef.current.get(loc.id)?.labelEl.offsetWidth || undefined;
      return { x: point.x, y: point.y, name: loc.name, selected: loc.id === nextSelectedId, labelWidth };
    });
    // 상세를 닫으므로 상세가 아닌 시트 높이 기준
    const { viewport, rect } = getMapRect(sheetHeightFor(snap, false));
    const fit = fitItems({ items, refLevel: map.getLevel(), viewport, rect });
    const center = projection.coordsFromContainerPoint(new kakao.maps.Point(fit.centerX, fit.centerY));
    map.setLevel(fit.level);
    map.setCenter(center);
  };

  // 내 위치 버튼
  const handleLocate = () => {
    if (!myCoords) {
      setLocateMessage(
        isMockEnabled
          ? "명소를 하나 고르면 그곳을 데모 위치로 써요."
          : gpsError ?? "내 위치를 찾는 중이에요. 잠시 후 다시 눌러 주세요."
      );
      return;
    }
    const kakao = window.kakao;
    const map = mapInstanceRef.current;
    if (!kakaoReady || !kakao?.maps || !map) return;
    if (map.getLevel() > LABEL_MAX_LEVEL) map.setLevel(6);
    map.panTo(new kakao.maps.LatLng(myCoords.lat, myCoords.lng));
  };
  const dismissLocateMessage = useCallback(() => setLocateMessage(null), []);

  const checkInHref = (id: number) => {
    const loc = getLocation(id);
    return `/check-in/${id}${isMockEnabled && loc ? `?mockLat=${loc.lat}&mockLng=${loc.lng}` : ""}`;
  };

  // 대체 지도에서는 현재 범위 안에 있을 때만 내 위치 점을 표시
  const myFallbackPosition =
    myCoords && isInBounds(myCoords, fallbackBounds)
      ? projectToFallbackMap(myCoords.lat, myCoords.lng, fallbackBounds)
      : null;

  return (
    // 지도를 상단 바와 탭바 사이 전체에 깔고, 나머지는 위에 띄움.
    // 넓은 화면에서는 떠 있는 탭바 아래까지 지도를 깔기 위해 main의 아래 여백을 상쇄
    <div
      ref={containerRef}
      className="relative overflow-hidden h-[calc(100dvh-var(--topbar-h)-var(--tabbar-h)-env(safe-area-inset-bottom))] sm:h-[calc(100dvh-var(--topbar-h))] sm:-mb-24"
    >
      {/* Kakao Map 컨테이너 */}
      <div
        id="kakao-map"
        className={`absolute inset-0 ${kakaoReady ? "opacity-100" : "opacity-0 pointer-events-none"}`}
      />

      {/* 카카오 지도를 못 띄울 때: 위경도 비율 위치에 같은 스티커 핀을 그림 (라벨 없음) */}
      {!kakaoReady && (
        <div className="absolute inset-0 bg-bg">
          {locations
            .filter(
              (loc) =>
                isInBounds(loc, fallbackBounds) && (selectedRegion === null || loc.region === selectedRegion)
            )
            .map((loc) => {
              const pos = projectToFallbackMap(loc.lat, loc.lng, fallbackBounds);
              const pin = getPinMarker(loc, {
                visited: Boolean(visitedMap.get(loc.id)),
                selected: selectedId === loc.id,
                scale: selectedRegion !== null ? REGION_PIN_SCALE : 1,
              });
              return (
                <button
                  key={loc.id}
                  type="button"
                  title={loc.name}
                  aria-label={loc.name}
                  onClick={() => handleMarkerClick(loc.id)}
                  className={`absolute ${selectedId === loc.id ? "z-[11]" : "z-10"}`}
                  style={{
                    left: `${pos.x}%`,
                    top: `${pos.y}%`,
                    transform: `translate(-${pin.anchorX}px, -${pin.anchorY}px)`,
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- SVG data URL 핀 */}
                  <img src={pin.url} width={pin.width} height={pin.height} alt="" />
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

      {/* 위쪽: 전체 진행 바 + 지역 칩 */}
      <RegionChips
        regions={regions}
        selectedRegion={selectedRegion}
        onSelect={handleSelectRegion}
        progressOf={progressOf}
        overall={progressOf(null)}
        rootRef={chipsRef}
        isConnected={showChainProgress}
        regionsError={regionsError}
        retryingRegions={retryingRegions}
        onRetryRegions={retryRegions}
      />

      {/* 우측 하단: 데모 칩 + 내 위치 버튼 (시트를 펼치면 모바일에서는 숨김) */}
      <div
        className={`absolute right-3 z-20 bottom-[calc(var(--sheet-h)+12px)] sm:bottom-28 sheet-follow ${
          snap === "expanded" ? "hidden sm:block" : ""
        }`}
        style={{ "--sheet-h": `${currentSheetHeight}px` } as React.CSSProperties}
      >
        <MapControls
          demoMode={DEMO_MODE}
          isMockEnabled={isMockEnabled}
          onToggleMock={handleToggleMock}
          onLocate={handleLocate}
          locateMessage={locateMessage}
          onDismissLocateMessage={dismissLocateMessage}
        />
      </div>

      {/* 하단 시트 */}
      {containerHeight > 0 && (
        <SpotSheet
          snap={snap}
          onSnapChange={handleSnapChange}
          containerHeight={containerHeight}
          summary={sheetSummary}
          spots={sheetSpots}
          emptyText={
            selectedRegion !== null
              ? "이 지역엔 아직 명소가 없어요. 다른 지역을 골라 보세요."
              : "지도를 움직이거나 위에서 지역을 골라 보세요."
          }
          selectedId={selectedId}
          detail={detailSpot}
          isConnected={isConnected}
          checkInHref={checkInHref}
          scrollRequest={scrollRequest}
          onFocusSpot={handleFocusSpot}
          onOpenDetail={handleOpenDetail}
          onCloseDetail={() => setDetailId(null)}
        />
      )}

      {/* 명소 목록 로딩 / 에러: 지도 위를 덮는 안내 (지도 컨테이너는 유지) */}
      {(loadingLocations || locationsError) && (
        <LocationsStatus
          isError={locationsError}
          isRetrying={retryingLocations}
          onRetry={retryLocations}
          className="absolute inset-0 z-40 bg-bg/95 p-6"
        />
      )}
    </div>
  );
}
