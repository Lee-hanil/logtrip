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
