export interface LocationItem {
  id: number;
  name: string;
  description: string;
  lat: number;
  lng: number;
  radiusMeter: number;
  // 전국 확장 시 백엔드가 내려줄 지역 (응답 그대로 전달)
  region?: string;
}

// GET /v2/regions 응답 (backend/data/regions.json + 온체인 regionId + 명소 수). 7단계에서 제거
export interface LegacyRegion {
  name: string;
  // 온체인 regionId (regions.json 순서 + 1, 백엔드가 계산)
  regionId: number;
  center: { lat: number; lng: number };
  level: number;
  locationCount: number;
}

// v3 장소 (GET /places, GET /places/:id)
export type PlaceKind = "attraction" | "festival";

export interface FestivalInfo {
  start: string; // YYYY-MM-DD
  end: string;
  state: "ongoing" | "upcoming" | "ended";
  // 예정이면 시작까지 남은 날 (D-n)
  daysUntilStart: number;
}

export interface PlaceItem {
  id: number;
  name: string;
  type: PlaceKind;
  address: string | null;
  lat: number;
  lng: number;
  regionCode: string;
  // 시·도 짧은 이름 (서울, 전남광주 …). 지역색 키
  regionName: string;
  imageUrl: string | null;
  thumbnailUrl: string | null;
  radiusMeter: number;
  festival: FestivalInfo | null;
  // v2 체크인과 연결된 명소 id. 없으면 체크인 "준비 중"
  legacyLocationId: number | null;
}

export interface PlacesResponse {
  places: PlaceItem[];
  total: number;
  // 상한(300)에 걸려 일부만 왔는지
  truncated: boolean;
}

export interface MapBbox {
  swLat: number;
  swLng: number;
  neLat: number;
  neLng: number;
}

// v3 시·도 (GET /regions). 코드는 TourAPI 법정동 시·도 코드
export interface Region {
  code: string;
  name: string;
  shortName: string;
  center: { lat: number; lng: number };
  level: number;
  placeCount: number;
  festivals: { ongoing: number; upcoming: number };
  bounds: MapBbox | null;
}

// v3 로그인 사용자 (GET /auth/me). 개인키·암호문은 서버가 보내지 않음
export type UserRole = "traveler" | "merchant" | "admin";
export type MerchantStatus = "pending" | "approved" | "rejected";
export type MerchantCategory = "cafe" | "restaurant" | "stay" | "activity" | "etc";

export interface SessionUser {
  id: number;
  provider: "kakao" | "google";
  nickname: string;
  email: string | null;
  role: UserRole;
  walletAddress: string | null;
  merchant: { id: number; name: string; status: MerchantStatus } | null;
}

export interface MerchantApplication {
  id: number;
  name: string;
  category: MerchantCategory;
  address: string;
  phone: string;
  status: MerchantStatus;
  createdAt: string;
  reviewedAt: string | null;
}

// TravelLog v2 getVisits 튜플 (uint32 locationId는 viem에서 number)
export interface Visit {
  locationId: number;
  timestamp: bigint;
  shared: boolean;
  photoIPFS: string;
  memo: string;
}

export interface VerifyVisitResponse {
  nonce: string;
  deadline: number;
  signature: `0x${string}`;
}

export interface Partner {
  id: string;
  name: string;
  category: string;
  locationId: number;
  locationName: string | null;
  benefit: string;
}

export interface BenefitChallenge {
  message: string;
  nonce: string;
  expiresAt: number;
}

export type BenefitRejectReason =
  | "CHALLENGE_NOT_FOUND"
  | "NONCE_USED"
  | "EXPIRED"
  | "SIGNATURE_MISMATCH"
  | "DAILY_LIMIT"
  | "NOT_VISITED"
  | "CHAIN_UNAVAILABLE";

export interface BenefitApproved {
  approved: true;
  code: string;
  expiresAt: number; // ms
  partner: Partner;
}

export interface BenefitRejected {
  approved: false;
  reason: BenefitRejectReason;
  error: string;
  locationId?: number;
}

declare global {
  interface Window {
    kakao: any;
  }
}
