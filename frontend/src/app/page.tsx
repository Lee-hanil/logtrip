"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Genre, type MapBbox, type MapFilters, type PlaceCounts, type PlaceItem, type Region } from "@/types";
import { LocationsStatus } from "@/components/LocationsStatus";
import { FilterChips } from "@/components/map/FilterChips";
import { MapControls } from "@/components/map/MapControls";
import { SpotSheet, getSheetHeights, type SheetSnap } from "@/components/map/SpotSheet";
import { type SpotView } from "@/components/map/SpotCard";
import { DEMO_MODE, MOCK_COORDS_KEY } from "@/config/demo";
import { useMapFilters } from "@/hooks/useMapFilters";
import { usePlaceCounts } from "@/hooks/usePlaceCounts";
import { usePlaces } from "@/hooks/usePlaces";
import { usePassport } from "@/hooks/usePassport";
import { useSession } from "@/hooks/useSession";
import { WelcomeSheet } from "@/components/map/WelcomeSheet";
import { useRegions } from "@/hooks/useRegions";
import { calculateDistanceMeters } from "@/utils/haversine";
import { LABEL_MAX_LEVEL, labelPriority, pickVisibleLabels } from "@/utils/mapLabels";
import { SPOT_FOCUS_LEVEL, centerOnPoint, fitItems, getVisibleRect } from "@/utils/mapFit";
import { REGION_PIN_SCALE } from "@/utils/pinGeometry";
import { CLUSTER_CALCULATOR, CLUSTER_STYLES, getPinMarker } from "@/utils/stampMarker";
import { GENRE_LABEL } from "@/theme/genres";

type Coords = { lat: number; lng: number };
type Bounds = { minLat: number; maxLat: number; minLng: number; maxLng: number };

// 대한민국 전체 (첫 진입과 "전체" 칩)
const KOREA_CENTER: Coords = { lat: 35.9, lng: 127.8 };
const KOREA_BOUNDS: Bounds = { minLat: 33.0, maxLat: 38.7, minLng: 124.5, maxLng: 131.0 };

function toBbox(b: Bounds): MapBbox {
  return { swLat: b.minLat, swLng: b.minLng, neLat: b.maxLat, neLng: b.maxLng };
}

function fromBbox(b: MapBbox): Bounds {
  return { minLat: b.swLat, maxLat: b.neLat, minLng: b.swLng, maxLng: b.neLng };
}

// 지도 폭이 좁으면(모바일) 한 단계 더 넓게
function getKoreaLevel(containerWidth: number): number {
  return containerWidth >= 640 ? 12 : 13;
}

// 카드·마커로 지도를 옮긴 직후의 idle에서는 장소를 다시 불러오지 않음 (넘기던 카드 목록이 바뀌지 않게)
const PROGRAMMATIC_MOVE_MS = 1500;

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

// 장소가 지금 필터에 맞는지 (필터를 바꿨을 때 선택을 유지할지 정함)
function matchesFilters(loc: PlaceItem, { genres, region, sigungu }: MapFilters): boolean {
  if (genres.length > 0 && (!loc.genre || !genres.includes(loc.genre))) return false;
  if (region && loc.regionCode !== region) return false;
  if (sigungu && loc.sigunguCode !== sigungu) return false;
  return true;
}

interface MarkerEntry {
  marker: any;
  loc: PlaceItem;
  visited: boolean;
  label: any; // kakao.maps.CustomOverlay
  labelEl: HTMLDivElement;
  position: any; // kakao.maps.LatLng
}

// useSearchParams(필터를 URL에 둠)는 Suspense 안에서만 정적 빌드가 됨
export default function HomePage() {
  return (
    <Suspense fallback={null}>
      <MapPage />
    </Suspense>
  );
}

function MapPage() {
  // 지도와 장소는 로그인 없이 보이고, 로그인했으면 도장 버튼과 내 도장 표시
  const { status: sessionStatus } = useSession();
  const isLoggedIn = sessionStatus === "user";
  const { data: passport } = usePassport(isLoggedIn);

  const {
    regions,
    isError: regionsError,
    isRetrying: retryingRegions,
    retry: retryRegions,
  } = useRegions();

  // 장르(여러 개)·시·도·시·군·구 필터. URL 쿼리에 있어 새로고침해도 유지
  const { filters, setFilters } = useMapFilters();
  const selectedRegion = filters.region;
  const { counts, isCurrent: countsCurrent } = usePlaceCounts(filters);
  // 시·군·구 칩은 지금 고른 시·도의 집계만 씀 (시·도를 바꾼 직후 이전 시·도의 칩이 보이지 않게,
  // 장르만 바꿀 때는 새 숫자가 올 때까지 이전 칩을 유지)
  const sigunguCacheRef = useRef<{ region: string; list: NonNullable<PlaceCounts["sigungus"]> } | null>(null);
  if (countsCurrent && filters.region && counts?.sigungus) {
    sigunguCacheRef.current = { region: filters.region, list: counts.sigungus };
  }
  const sigungus = filters.region && sigunguCacheRef.current?.region === filters.region ? sigunguCacheRef.current.list : null;
  // 장소를 불러올 범위: 사용자가 지도를 옮기면 그 화면 범위 (카카오 지도가 없으면 대한민국/지역 범위)
  const [queryBbox, setQueryBbox] = useState<MapBbox>(toBbox(KOREA_BOUNDS));

  const {
    places,
    truncated,
    isLoading: loadingPlaces,
    isError: placesError,
    isRetrying: retryingPlaces,
    retry: retryPlaces,
  } = usePlaces(queryBbox, filters);

  // 지금까지 받은 장소 (범위를 옮겨 목록에서 빠져도 선택·상세는 유지)
  const knownPlacesRef = useRef<Map<number, PlaceItem>>(new Map());
  places.forEach((place) => knownPlacesRef.current.set(place.id, place));
  const getLocation = useCallback((id: number) => knownPlacesRef.current.get(id), []);

  const selectedRegionInfo = regions.find((r) => r.code === selectedRegion) ?? null;
  const selectedSigunguInfo = sigungus?.find((s) => s.code === filters.sigungu) ?? null;

  // 선택 없이 시작하고, 시트는 접힌 상태로 열림
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [snap, setSnap] = useState<SheetSnap>("collapsed");
  const [scrollRequest, setScrollRequest] = useState<{ id: number; nonce: number } | null>(null);
  const selectedLocation = selectedId !== null ? getLocation(selectedId) ?? null : null;

  const [kakaoReady, setKakaoReady] = useState(false);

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
  const getMarkerImage = (loc: PlaceItem, visited: boolean, selected: boolean, scale = 1) => {
    const kakao = window.kakao;
    const key = `${loc.id}:${visited}:${selected}:${scale}`;
    let image = markerImagesRef.current.get(key);
    if (!image) {
      const pin = getPinMarker({ id: loc.id, genre: loc.genre }, { visited, selected, scale });
      image = new kakao.maps.MarkerImage(pin.url, new kakao.maps.Size(pin.width, pin.height), {
        offset: new kakao.maps.Point(pin.anchorX, pin.anchorY),
      });
      markerImagesRef.current.set(key, image);
    }
    return image;
  };

  // 장소는 usePlaces(GET /places, 지도 범위), 내 도장은 여권(GET /me/passport)에서
  // 장소 id -> 도장 받음 여부
  const visitedMap = useMemo(() => {
    const map = new Map<number, boolean>();
    passport?.places.forEach((p) => map.set(p.placeId, true));
    return map;
  }, [passport]);

  // 대체 지도에서 보고 있는 범위
  const fallbackBbox = selectedSigunguInfo?.bounds ?? selectedRegionInfo?.bounds ?? null;
  const fallbackBounds: Bounds = fallbackBbox ? fromBbox(fallbackBbox) : KOREA_BOUNDS;

  // 시트 카드·목록: 지금 필터와 화면 범위의 장소 (서버가 필터를 걸어 줌). 내 위치가 있으면 가까운 순
  const sheetSpots: SpotView[] = useMemo(() => {
    const views = places.map((loc) => ({
      loc,
      visited: Boolean(visitedMap.get(loc.id)),
      distance: myCoords ? calculateDistanceMeters(myCoords.lat, myCoords.lng, loc.lat, loc.lng) : null,
    }));
    if (myCoords) views.sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0));
    return views;
  }, [places, visitedMap, myCoords]);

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
    if (loadingPlaces) return "장소를 불러오는 중이에요";
    // 장르를 하나만 골랐으면 그 이름 (축제, 자연·공원 …)
    const kind = filters.genres.length === 1 ? GENRE_LABEL[filters.genres[0]] : "장소";
    const area = selectedSigunguInfo?.name ?? selectedRegionInfo?.shortName ?? null;
    if (truncated) return `장소가 많아서 ${sheetSpots.length}곳만 보여요. 확대해 보세요`;
    if (sheetSpots.length === 0) {
      return filters.genres.length === 1 && filters.genres[0] === "festival"
        ? "이 근처엔 열리는 축제가 없어요"
        : "지도를 움직여 장소를 찾아보세요";
    }
    if (area) return `${area} ${kind} ${sheetSpots.length}곳`;
    return `지금 보이는 ${kind} ${sheetSpots.length}곳`;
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

  // 데모 위치가 켜져 있으면 고른 장소 좌표를 데모 위치로 쓰고 localStorage에 동기화
  useEffect(() => {
    if (!isMockEnabled || !selectedLocation) return;
    const coords = { lat: selectedLocation.lat, lng: selectedLocation.lng };
    setMockCoords(coords);
    localStorage.setItem(MOCK_COORDS_KEY, JSON.stringify({ ...coords, placeId: selectedLocation.id }));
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

  // 라벨: 멀리서는(LABEL_MAX_LEVEL보다 먼 레벨) 선택한 핀의 라벨만. 가까이 오면 화면 좌표 기준으로
  // 겹치면 우선순위 낮은 쪽을 숨기고 겹치지 않는 만큼 보임 (장소가 수백 곳이라 모두 보이면 지도를 덮음)
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const selectedRegionRef = useRef(selectedRegion);
  selectedRegionRef.current = selectedRegion;
  const updateLabels = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const entries = Array.from(markersRef.current.entries());

    if (map.getLevel() > LABEL_MAX_LEVEL) {
      entries.forEach(([id, e]) => (e.labelEl.style.display = id === selectedIdRef.current ? "" : "none"));
      return;
    }

    const shown = entries;

    // 잠깐 모두 보이게 해서 실제 너비를 잰 뒤(같은 프레임 안이라 깜빡이지 않음) 숨길 것을 고름
    shown.forEach(([, e]) => (e.labelEl.style.display = ""));
    const projection = map.getProjection();
    const node = map.getNode();
    const boxes = shown.map(([id, e]) => {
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
    shown.forEach(([id, e]) => (e.labelEl.style.display = visible.has(id) ? "" : "none"));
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

      // libraries=clusterer로 SDK를 불러온 경우에만 클러스터러 사용. 시·도·구를 골라도 줌을 많이 빼면 묶음.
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

      // 이동·줌이 끝날 때마다 라벨을 다시 배치하고, 사용자가 옮긴 경우에만 그 범위의 장소를 불러옴
      kakao.maps.event.addListener(map, "idle", () => {
        updateLabels();
        if (Date.now() < programmaticMoveUntilRef.current) return;
        const b = map.getBounds();
        const sw = b.getSouthWest();
        const ne = b.getNorthEast();
        setQueryBbox({ swLat: sw.getLat(), swLng: sw.getLng(), neLat: ne.getLat(), neLng: ne.getLng() });
      });

      setKakaoReady(true);
    });
  }, [updateLabels]);

  // 4. 스티커 핀과 이름 라벨: 받은 장소가 바뀌면 빠진 것만 지우고 새로 온 것만 만듦
  useEffect(() => {
    const kakao = window.kakao;
    const map = mapInstanceRef.current;
    if (!kakaoReady || !map) return;

    const nextIds = new Set(places.map((p) => p.id));
    const removed: any[] = [];
    markersRef.current.forEach((entry, id) => {
      if (nextIds.has(id)) return;
      removed.push(entry.marker);
      entry.marker.setMap(null);
      entry.label.setMap(null);
      markersRef.current.delete(id);
    });

    const added: any[] = [];
    places.forEach((loc) => {
      const visited = Boolean(visitedMap.get(loc.id));
      const existing = markersRef.current.get(loc.id);
      if (existing) {
        existing.loc = loc;
        existing.visited = visited;
        return;
      }
      const position = new kakao.maps.LatLng(loc.lat, loc.lng);
      // 선택 강조는 applyStyles에서 이미지만 교체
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

      const entry = { marker, loc, visited, label, labelEl, position };
      markersRef.current.set(loc.id, entry);
      added.push(entry);
    });

    // 지도에 올리기: 클러스터러에 더하고 빼기만 (필터는 서버가 걸어 받은 장소가 곧 보일 장소)
    const clusterer = clustererRef.current;
    if (clusterer) {
      if (removed.length > 0) clusterer.removeMarkers(removed);
      if (added.length > 0) clusterer.addMarkers(added.map((e) => e.marker));
    } else {
      added.forEach((e) => e.marker.setMap(map));
    }
    applyStyles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kakaoReady, places, visitedMap]);

  // 5. 선택·지역 상태는 마커를 다시 만들지 않고 이미지(선택 강조, 시·도를 고르면 1.25배)와 라벨 모양만 교체
  const applyStyles = () => {
    if (!window.kakao?.maps) return;
    const region = selectedRegionRef.current;
    markersRef.current.forEach(({ marker, loc, visited, label, labelEl }) => {
      const selected = loc.id === selectedIdRef.current;
      const scale = region !== null ? REGION_PIN_SCALE : 1;
      marker.setImage(getMarkerImage(loc, visited, selected, scale));
      marker.setZIndex(selected ? 3 : 1);
      labelEl.className = selected ? LABEL_SELECTED_CLASS : LABEL_CLASS;
      label.setZIndex(selected ? 4 : 2);
    });
    updateLabels();
  };

  useEffect(() => {
    if (!kakaoReady) return;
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
  const focusSpot = (loc: PlaceItem, sheetHeight: number, level = SPOT_FOCUS_LEVEL) => {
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

  // 마커나 라벨을 누름 → 그 핀만 이름표(멀리서도) + 시트에 상세 카드
  const handleMarkerClick = (id: number) => {
    handleOpenDetail(id);
    setScrollRequest((prev) => ({ id, nonce: (prev?.nonce ?? 0) + 1 }));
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

  // 범위(시·도나 시·군·구의 장소 범위)가 보이는 영역에 들어오는 가장 가까운 레벨(5보다 가깝지 않게)로 맞춤.
  // 맞춘 뒤 idle에서 그 화면의 장소를 불러옴
  const fitToBbox = (bbox: MapBbox) => {
    const kakao = window.kakao;
    const map = mapInstanceRef.current;
    const projection = map.getProjection();
    const corners = [
      { lat: bbox.swLat, lng: bbox.swLng },
      { lat: bbox.neLat, lng: bbox.neLng },
    ];
    const items = corners.map((c) => {
      const point = projection.containerPointFromCoords(new kakao.maps.LatLng(c.lat, c.lng));
      return { x: point.x, y: point.y, name: "", selected: false, labelWidth: 0 };
    });
    // 상세를 닫으므로 상세가 아닌 시트 높이 기준
    const { viewport, rect } = getMapRect(sheetHeightFor(snap, false));
    const fit = fitItems({ items, refLevel: map.getLevel(), viewport, rect });
    const center = projection.coordsFromContainerPoint(new kakao.maps.Point(fit.centerX, fit.centerY));
    map.setLevel(fit.level);
    map.setCenter(center);
  };

  // 시·도(region) 또는 시·군·구(sigunguBbox)로 지도 이동. region이 null이면 대한민국 전체
  const moveToArea = (region: Region | null, sigunguBbox: MapBbox | null = null) => {
    const kakao = window.kakao;
    const map = mapInstanceRef.current;
    if (!kakaoReady || !kakao?.maps || !map) {
      // 대체 지도: 그 범위(또는 전국)를 그대로 불러옴
      setQueryBbox(sigunguBbox ?? region?.bounds ?? toBbox(KOREA_BOUNDS));
      return;
    }
    if (!region) {
      map.setLevel(getKoreaLevel(map.getNode().clientWidth));
      map.setCenter(new kakao.maps.LatLng(KOREA_CENTER.lat, KOREA_CENTER.lng));
      return;
    }
    const bbox = sigunguBbox ?? region.bounds;
    if (!bbox) {
      // 장소가 없으면 /regions의 중심과 레벨 사용
      map.setLevel(region.level);
      map.setCenter(new kakao.maps.LatLng(region.center.lat, region.center.lng));
      return;
    }
    fitToBbox(bbox);
  };

  // 필터를 바꿈: 상세는 닫고, 선택한 장소가 새 필터에 안 맞으면 선택도 풂
  const changeFilters = (next: MapFilters) => {
    setFilters(next);
    setDetailId(null);
    if (selectedLocation && !matchesFilters(selectedLocation, next)) setSelectedId(null);
  };

  // 장르 칩: 여러 개 선택, 다시 누르면 해제 (지도는 그대로)
  const handleToggleGenre = (genre: Genre) => {
    const genres = filters.genres.includes(genre) ? filters.genres.filter((g) => g !== genre) : [...filters.genres, genre];
    changeFilters({ ...filters, genres });
  };

  // 시·도 칩: 그 시·도로 이동. 이미 고른 칩을 다시 누르거나 "전체"면 해제하고 대한민국 전체
  const handleSelectRegion = (region: Region | null) => {
    const next = region && region.code !== selectedRegion ? region : null;
    changeFilters({ ...filters, region: next?.code ?? null, sigungu: null });
    moveToArea(next);
  };

  // 시·군·구 칩: 그 시·군·구 범위로 이동. 다시 누르면 해제하고 시·도 범위로
  const handleSelectSigungu = (code: string) => {
    if (!selectedRegionInfo) return;
    const next = code === filters.sigungu ? null : sigungus?.find((s) => s.code === code) ?? null;
    changeFilters({ ...filters, sigungu: next?.code ?? null });
    moveToArea(selectedRegionInfo, next?.bounds ?? null);
  };

  // 새로고침·링크로 필터가 있는 채로 들어오면, 지역 정보가 오는 대로 한 번만 그 범위로 이동
  const initialFitDoneRef = useRef(false);
  useEffect(() => {
    if (initialFitDoneRef.current) return;
    if (!filters.region) {
      initialFitDoneRef.current = true;
      return;
    }
    if (!selectedRegionInfo) return;
    if (filters.sigungu && !sigungus) return;
    // 카카오 SDK가 있으면 지도가 준비될 때까지 기다림 (없으면 대체 지도로 바로)
    if (!kakaoReady && typeof window !== "undefined" && window.kakao?.maps) return;
    initialFitDoneRef.current = true;
    moveToArea(selectedRegionInfo, selectedSigunguInfo?.bounds ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kakaoReady, selectedRegionInfo, sigungus, filters.region, filters.sigungu]);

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
          {places
            .filter((loc) => isInBounds(loc, fallbackBounds))
            .map((loc) => {
              const pos = projectToFallbackMap(loc.lat, loc.lng, fallbackBounds);
              const pin = getPinMarker({ id: loc.id, genre: loc.genre }, {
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

      {/* 위쪽: 장르 칩 + 시·도 칩 + 시·군·구 칩 */}
      <FilterChips
        regions={regions}
        counts={counts}
        sigungus={sigungus}
        filters={filters}
        onToggleGenre={handleToggleGenre}
        onSelectRegion={handleSelectRegion}
        onSelectSigungu={handleSelectSigungu}
        rootRef={chipsRef}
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
            filters.genres.length > 0
              ? "지도를 움직이거나 위에서 장르를 더 골라 보세요."
              : selectedRegion !== null
                ? "이 화면엔 이 지역 장소가 없어요. 지도를 움직이거나 다른 지역을 골라 보세요."
                : "지도를 움직이거나 위에서 지역을 골라 보세요."
          }
          selectedId={selectedId}
          detail={detailSpot}
          isLoggedIn={isLoggedIn}
          scrollRequest={scrollRequest}
          onFocusSpot={handleFocusSpot}
          onOpenDetail={handleOpenDetail}
          onCloseDetail={() => setDetailId(null)}
        />
      )}

      {/* 장소 첫 로딩 / 에러: 지도 위를 덮는 안내 (지도 컨테이너는 유지) */}
      {(loadingPlaces || placesError) && (
        <LocationsStatus
          isError={placesError}
          isRetrying={retryingPlaces}
          onRetry={retryPlaces}
          className="absolute inset-0 z-40 bg-bg/95 p-6"
        />
      )}

      {/* 로그인 전 첫 방문 안내 (한 번만) */}
      <WelcomeSheet />
    </div>
  );
}
