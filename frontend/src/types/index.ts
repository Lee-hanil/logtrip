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

// GET /regions 응답 (backend/data/regions.json + 온체인 regionId + 명소 수)
export interface Region {
  name: string;
  // 온체인 regionId (regions.json 순서 + 1, 백엔드가 계산)
  regionId: number;
  center: { lat: number; lng: number };
  level: number;
  locationCount: number;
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
