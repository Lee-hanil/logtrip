// v3 장소 (GET /places, GET /places/:id)
export type PlaceKind = "attraction" | "festival";

// 지도 장르 (백엔드 data/genres.json). 색과 이름은 theme/genres.ts
export type Genre = "heritage" | "nature" | "exhibition" | "experience" | "landmark" | "festival";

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
  // 시 단위로 묶은 시·군·구 (수원시 장안구 → 수원시). 모르면 null
  sigunguCode: string | null;
  sigunguName: string | null;
  genre: Genre | null;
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

// 칩 개수 (GET /places/counts). 각 줄은 자기 축을 뺀 나머지 필터로 셈
export interface PlaceCounts {
  total: number;
  // 장르 칩: 시·도·시·군·구 필터만 반영
  genres: { genre: Genre; count: number }[];
  // 시·도 칩: 장르 필터만 반영
  regions: { code: string; count: number }[];
  // 시·도를 골랐을 때만. 시 단위 시·군·구, 숫자와 범위는 장르 필터 반영 (0곳이면 bounds null)
  sigungus: { code: string; name: string; count: number; bounds: MapBbox | null }[] | null;
}

// 지도 필터 (URL ?genre=heritage,nature&region=11&sigungu=110)
export interface MapFilters {
  // 비어 있으면 전체
  genres: Genre[];
  region: string | null;
  sigungu: string | null;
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
  reviewNote: string | null;
}

// 쿠폰 화면의 가게 위치. 좌표는 가게 신청 주소로 찾은 값 (못 찾았으면 null)
export interface MerchantPlace {
  name: string;
  category: MerchantCategory;
  address: string;
  phone: string;
  lat: number | null;
  lng: number | null;
}

// GET /admin/merchants
export interface AdminMerchant extends MerchantApplication {
  owner: { id: number; nickname: string };
}

// 쿠폰 (설계 5장)
export type CouponTier = "LIGHT" | "MEAL" | "STAY" | "SPECIAL";
export type CampaignStatus = "pending" | "approved" | "rejected";
export type CampaignChainStatus = "none" | "queued" | "submitted" | "created" | "failed";
export interface CampaignCondition {
  type: "region_master";
  regionCode: string;
}

// GET /merchant/campaigns, /admin/campaigns
export interface Campaign {
  id: number;
  title: string;
  benefit: string;
  tier: CouponTier;
  footprintCost: number;
  condition: CampaignCondition | null;
  totalSupply: number;
  remaining: number;
  claimed: number;
  startsAt: string;
  endsAt: string;
  redeemEndsAt: string;
  status: CampaignStatus;
  reviewNote: string | null;
  reviewedAt: string | null;
  tokenId: string | null;
  chainStatus: CampaignChainStatus;
  createTxHash: string | null;
  chainError: string | null;
  createdAt: string;
  merchant: { id: number; name: string; category: MerchantCategory };
}

export type ShopReason =
  | "LOGIN_REQUIRED"
  | "INSUFFICIENT_FOOTPRINTS"
  | "CONDITION_NOT_MET"
  | "SOLD_OUT"
  | "CAMPAIGN_NOT_AVAILABLE"
  | "CAMPAIGN_NOT_STARTED"
  | "CAMPAIGN_ENDED";

// GET /coupons/shop
export interface ShopCampaign {
  id: number;
  title: string;
  benefit: string;
  tier: CouponTier;
  footprintCost: number;
  merchant: MerchantPlace;
  remaining: number;
  totalSupply: number;
  endsAt: string;
  redeemEndsAt: string;
  condition: (CampaignCondition & { regionName: string }) | null;
  claimable: boolean;
  reason: ShopReason | null;
}

export interface ShopResponse {
  balance: number | null;
  couponEnabled: boolean;
  campaigns: ShopCampaign[];
}

// POST /coupons/claim, GET /coupons/ops/:id
export interface CouponOp {
  id: number;
  status: "held" | "submitted" | "confirmed" | "failed" | "refunded";
  campaignId: number;
  footprintCost: number;
  txHash: string | null;
  refunded: boolean;
  createdAt: string;
  updatedAt: string;
}

interface CouponCampaignBrief {
  id: number;
  title: string;
  benefit: string;
  tier: CouponTier;
  redeemEndsAt: string;
  merchant: MerchantPlace;
}

export type SwapBlockedReason = "COUPON_NOT_ACTIVE" | "COUPON_LOCKED" | "SWAP_PERIOD_ENDED";

// GET /me/coupons
export interface MyCoupon {
  id: number;
  status: "active" | "redeemed" | "swapped" | "expired";
  // 바꾸는 중 (쓰기·다시 바꾸기 불가)
  locked: boolean;
  swapBlockedReason: SwapBlockedReason | null;
  txHash: string | null;
  redeemedAt: string | null;
  // 사용된 쿠폰의 온체인 소각 기록
  redeem: { status: "recording" | "recorded"; txHash: string | null } | null;
  createdAt: string;
  campaign: CouponCampaignBrief;
}

export interface MyCoupons {
  coupons: MyCoupon[];
  processing: { kind: "claim" | "swap"; opId: number; footprintCost: number; createdAt: string; campaign: CouponCampaignBrief }[];
  refunded: { kind: "claim" | "swap"; opId: number; footprintCost: number; updatedAt: string; campaign: CouponCampaignBrief }[];
}

// GET /coupons/:id/swap-options
export interface SwapOptions {
  reason: SwapBlockedReason | null;
  campaigns: { id: number; title: string; benefit: string; tier: CouponTier; merchant: MerchantPlace; remaining: number; redeemEndsAt: string }[];
}

// POST /merchant/redeem 결과 (손님 정보 없음)
export interface RedeemResult {
  couponId: number;
  title: string;
  benefit: string;
  redeemedAt: string;
}

// GET /merchant/redemptions
export interface MerchantRedemption {
  couponId: number;
  title: string;
  benefit: string;
  redeemedAt: string | null;
  chain: "recording" | "recorded" | "needs_check";
  txHash: string | null;
}

// GET /admin/redemptions
export interface AdminRedemption {
  id: number;
  status: CouponOp["status"];
  attempts: number;
  lastError: string | null;
  txHash: string | null;
  couponId: number | null;
  updatedAt: string;
  campaign: { id: number; title: string; merchant: { name: string } };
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
  // 첫 도장 환영 발자국 (이번에 받았으면 그 수, 아니면 0)
  welcome: number;
  // 이번 도장으로 새로 받은 배지
  newBadges: Badge[];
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

// v3 여권 (GET /me/passport). 배지 규칙은 백엔드 data/badges.json
export type RegionTier = "starter" | "explorer" | "master";

export interface Badge {
  kind: "region" | "sigungu" | "nationwide";
  regionCode: string | null;
  sigunguCode: string | null;
  tier: string;
  // "서울 탐험가", "수원시 마스터", "전국 일주"
  title: string;
  earnedAt: string;
}

export interface TierNeed {
  tier: RegionTier;
  label: string;
  need: number;
  // 그중 S·A 명소 수 (조건 없으면 0)
  needTop: number;
}

export interface RegionProgress {
  code: string;
  shortName: string;
  // 보이는 관광지 수와 그중 S·A
  places: number;
  topPlaces: number;
  // 도장 받은 보이는 관광지 수 (places를 넘지 않음)
  stamped: number;
  stampedTop: number;
  // 축제 도장 (보너스, 단계에는 안 셈)
  festivalStamped: number;
  tiers: TierNeed[];
  // 받은 최고 단계
  tier: RegionTier | null;
  next: { tier: RegionTier; label: string; remaining: number; remainingTop: number } | null;
}

export interface SigunguProgress {
  regionCode: string;
  code: string;
  name: string;
  title: string;
  places: number;
  stamped: number;
  need: number;
  earnedAt: string | null;
}

export interface NationwideProgress {
  title: string;
  earnedAt: string | null;
  anyOf: { tier: RegionTier; label: string; count: number; reached: number }[];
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
  // 지금은 지도에 없는 장소 (도장은 남음, 배지 진행도에는 안 셈)
  hidden: boolean;
}

export interface Passport {
  places: PassportPlace[];
  regions: RegionProgress[];
  sigungus: SigunguProgress[];
  nationwide: NationwideProgress;
  badges: Badge[];
  totals: { stamps: number; places: number; masteredRegions: number };
  // balance: 사용 가능(홀드 제외), held: 쿠폰 받기 중 홀드, pending: 사진 확인 중이라 아직 적립 전
  footprints: { balance: number; held: number; pending: number; today: FootprintToday };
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
// 원장은 append-only: 적립(earn)과 쿠폰 확정 사용(spend)만. 홀드는 원장이 아니라 쿠폰 받기 상태로 계산
export interface FootprintEntry {
  id: number;
  // dev_grant: 개발 전용 테스트 지급, welcome: 첫 도장 환영 발자국
  kind: "earn" | "spend" | "dev_grant" | "welcome";
  amount: number;
  createdAt: string;
  stampId: number | null;
  placeId: number | null;
  placeName: string | null;
  campaignTitle: string | null;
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

// 도장 블록체인 증명 (GET /me/stamps/:id/proof). 하루 한 번 전날 도장들의 머클 루트를 StampAnchor에 고정
export type StampProofStatus = "not_yet" | "pending" | "submitted" | "confirmed" | "failed" | "not_included";

export interface StampProof {
  stampId: number;
  // 도장 날짜 (KST, YYYY-MM-DD)와 dayId (YYYYMMDD)
  date: string;
  dayId: number;
  status: StampProofStatus;
  root: string | null;
  leafCount: number | null;
  txHash: string | null;
  txUrl: string | null;
  anchoredAt: string | null;
  // 트리에 들어 있을 때: 잎 값(10진수 문자열·주소·해시), 잎 해시, 증명 배열
  leaf: {
    fields: { stampId: string; placeId: string; wallet: string; stampedAt: string; photoCidHash: string };
    types: string[];
    hash: string;
  } | null;
  proof: string[] | null;
}

export interface StampVerifyResult {
  verified: boolean;
  dayId: number;
  onchainRoot: string | null;
  root: string | null;
}

// 운영자 고정 기록 (GET /admin/anchors)
export interface AnchorItem {
  id: number;
  date: string;
  dayId: number;
  status: "pending" | "submitted" | "confirmed" | "failed";
  leafCount: number;
  root: string;
  txHash: string | null;
  txUrl: string | null;
  attempts: number;
  lastError: string | null;
  submittedAt: string | null;
  confirmedAt: string | null;
}
