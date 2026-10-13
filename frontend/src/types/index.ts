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
  // v2 명소 id (7단계에서 제거, 화면에서는 쓰지 않음)
  legacyLocationId: number | null;
  // 수집 기준에서 빠져 숨긴 장소 (상세·피드·여권으로만 보이고 새 도장은 못 받음)
  hidden: boolean;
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

// v3 체크인 (POST /check-ins)
export type FootprintReason = "no_photo" | "photo_rejected" | "revisit" | "daily_limit";
export type VerifyStatus = "verified" | "pending" | "rejected";
export type VerifyReason =
  | "duplicate_exact"
  | "duplicate_near"
  | "low_similarity"
  | "screen_suspect"
  | "no_reference"
  | "analysis_failed"
  | "analysis_unavailable";
export type FootprintStatus = "none" | "pending" | "granted" | "rejected";

export interface FootprintToday {
  used: number;
  limit: number;
  remaining: number;
}

export interface CheckInResult {
  stamp: {
    id: number;
    placeId: number;
    placeName: string;
    regionCode: string;
    createdAt: string;
    distanceMeter: number;
    photoCid: string | null;
    shared: boolean;
    memo: string;
  };
  // pending: 사진 분석이 늦어져 자동 재검사 중 / rejected: 사진 판정으로 미지급
  footprint: { status: FootprintStatus; granted: boolean; reason: FootprintReason | null };
  photo: { status: VerifyStatus | null; reason: VerifyReason | null; similarity: number | null; screenScore: number | null };
  today: FootprintToday;
  balance: number;
}

export type CheckInErrorCode =
  | "PLACE_NOT_FOUND"
  | "PLACE_HIDDEN"
  | "FESTIVAL_CLOSED"
  | "OUT_OF_RANGE"
  | "ALREADY_STAMPED_TODAY"
  | "INVALID_PHOTO"
  | "PHOTO_UNAVAILABLE"
  | "UPLOAD_FAILED"
  | "RETAKE_SUGGESTED"
  | "RATE_LIMITED"
  | "INVALID_INPUT";

// v3 여권 (GET /me/passport)
export interface RegionMastery {
  code: string;
  shortName: string;
  stampedPlaces: number;
  // 마스터 기준: min(설정값 N, 지역 장소 수)
  target: number;
  mastered: boolean;
}

export interface PassportPlace {
  placeId: number;
  name: string;
  type: PlaceKind;
  regionCode: string;
  visits: number;
  firstStampedAt: string;
  lastStampedAt: string;
  footprint: boolean;
  latestPhotoCid: string | null;
}

export interface Passport {
  places: PassportPlace[];
  regions: RegionMastery[];
  totals: { stamps: number; places: number; masteredRegions: number };
  // pending: 사진 확인 중이라 아직 잔액에 없는 발자국
  footprints: { balance: number; pending: number; today: FootprintToday };
}

// GET /me/stamps
export interface MyStamp {
  id: number;
  createdAt: string;
  memo: string;
  shared: boolean;
  photoCid: string | null;
  verifyStatus: VerifyStatus | null;
  verifyReason: VerifyReason | null;
  footprintStatus: FootprintStatus;
  footprintReason: FootprintReason | null;
  placeId: number;
  placeName: string;
  placeType: PlaceKind;
  regionCode: string;
}

// GET /me/footprints
export interface FootprintEntry {
  id: number;
  kind: "earn" | "hold" | "refund";
  amount: number;
  createdAt: string;
  stampId: number | null;
  placeId: number | null;
  placeName: string | null;
}

// GET /places/:id/feed (지갑 주소 없음)
export interface FeedItem {
  id: number;
  nickname: string;
  memo: string;
  photoCid: string | null;
  createdAt: string;
}

// GET /admin/verifications (운영자 보기 전용)
export interface AdminVerification {
  id: number;
  createdAt: string;
  userId: number;
  nickname: string;
  placeId: number;
  placeName: string;
  regionCode: string;
  referenceImageUrl: string | null;
  photoCid: string | null;
  similarity: number | null;
  screenScore: number | null;
  verifyStatus: VerifyStatus | null;
  verifyReason: VerifyReason | null;
  footprintStatus: FootprintStatus;
  footprintReason: FootprintReason | null;
  recheckCount: number;
  stampOnly: boolean;
}

export interface Page<T> {
  items: T[];
  nextCursor: number | null;
}

declare global {
  interface Window {
    kakao: any;
  }
}
