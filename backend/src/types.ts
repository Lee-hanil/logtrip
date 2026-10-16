export interface LocationItem {
  id: number;
  name: string;
  description: string;
  lat: number;
  lng: number;
  radiusMeter: number;
  region: string;
}

export interface RegionItem {
  name: string;
  center: { lat: number; lng: number };
  // 카카오맵 지도 레벨 (작을수록 확대)
  level: number;
}

export interface PartnerItem {
  id: string;
  name: string;
  category: string;
  locationId: number;
  benefit: string;
}
