/**
 * 가게 주소 → 좌표·시·도 (카카오 로컬 API 주소 검색).
 * 못 찾거나 실패하면 null이고, 가게 신청은 주소 텍스트만으로 그대로 진행됨.
 */

export interface GeocodeResult {
  lat: number;
  lng: number;
  // 우리 시·도 코드 (regions.code). 모르면 null
  regionCode: string | null;
}

export type GeocodeFn = (address: string) => Promise<GeocodeResult | null>;

const KAKAO_ADDRESS_URL = "https://dapi.kakao.com/v2/local/search/address.json";
const TIMEOUT_MS = 3000;

// 법정동 코드 앞 2자리 → 우리 시·도 코드. 광주·전남은 12로 묶고, 세종은 36110, 옛 강원·전북 코드도 받음
const BCODE_REGION: Record<string, string> = { "29": "12", "46": "12", "36": "36110", "42": "51", "45": "52" };
const REGION_CODES = new Set(["11", "26", "27", "28", "30", "31", "41", "43", "44", "47", "48", "50", "51", "52"]);

export function regionCodeFromBcode(bcode: unknown): string | null {
  if (typeof bcode !== "string" || !/^\d{10}$/.test(bcode)) return null;
  const prefix = bcode.slice(0, 2);
  return BCODE_REGION[prefix] ?? (REGION_CODES.has(prefix) ? prefix : null);
}

interface KakaoDocument {
  x?: string;
  y?: string;
  address?: { b_code?: string } | null;
}

export function parseKakaoAddress(body: unknown): GeocodeResult | null {
  const doc = (body as { documents?: KakaoDocument[] } | null)?.documents?.[0];
  const lat = Number(doc?.y);
  const lng = Number(doc?.x);
  if (!doc || !Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) return null;
  return { lat, lng, regionCode: regionCodeFromBcode(doc.address?.b_code) };
}

export function createKakaoGeocoder(restApiKey: string, fetchFn: typeof fetch = fetch): GeocodeFn {
  return async (address) => {
    try {
      const res = await fetchFn(`${KAKAO_ADDRESS_URL}?${new URLSearchParams({ query: address, size: "1" })}`, {
        headers: { Authorization: `KakaoAK ${restApiKey}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        // 401·403이면 KAKAO_REST_API_KEY나 앱의 카카오맵 사용 설정을 확인 (키 값은 남기지 않음)
        console.warn(`[geocode] 카카오 로컬 API 응답 ${res.status}. KAKAO_REST_API_KEY와 카카오맵 사용 설정을 확인하세요.`);
        return null;
      }
      return parseKakaoAddress(await res.json());
    } catch (err: any) {
      console.warn("[geocode] 카카오 로컬 API 호출 실패:", err?.name ?? "Error");
      return null;
    }
  };
}
