export interface LocationItem {
  id: number;
  name: string;
  description: string;
  lat: number;
  lng: number;
  radiusMeter: number;
}

export interface Visit {
  locationId: bigint;
  photoIPFS: string;
  memo: string;
  timestamp: bigint;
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
