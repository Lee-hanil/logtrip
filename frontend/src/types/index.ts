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

declare global {
  interface Window {
    kakao: any;
  }
}
