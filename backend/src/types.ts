export interface LocationItem {
  id: number;
  name: string;
  description: string;
  lat: number;
  lng: number;
  radiusMeter: number;
}

export interface VerifyVisitRequest {
  userAddress: string;
  locationId: number;
  lat: number;
  lng: number;
}

export interface VerifyVisitResponse {
  nonce: string;
  deadline: number;
  signature: string;
}

export interface PartnerItem {
  id: string;
  name: string;
  category: string;
  locationId: number;
  benefit: string;
}

export interface BenefitVerifyRequest {
  address: string;
  partnerId: string;
  signature: string;
}

export type BenefitRejectReason =
  | "CHALLENGE_NOT_FOUND"
  | "NONCE_USED"
  | "EXPIRED"
  | "SIGNATURE_MISMATCH"
  | "DAILY_LIMIT"
  | "NOT_VISITED"
  | "CHAIN_UNAVAILABLE";
