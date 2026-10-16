// 한국관광공사 국문 관광정보 서비스_GW (KorService2)
// 키는 공공데이터포털의 "디코딩" 키. URLSearchParams가 인코딩하므로 인코딩 키를 넣으면 두 번 인코딩돼 인증 오류가 남.

export const TOURAPI_BASE_URL = "https://apis.data.go.kr/B551011/KorService2";

export type TourApiOperation = "areaBasedList2" | "searchFestival2" | "ldongCode2";

// 응답 item에서 쓰는 필드 (값은 모두 문자열, 없으면 "")
export interface TourApiItem {
  contentid: string;
  contenttypeid: string;
  title: string;
  addr1?: string;
  addr2?: string;
  mapx: string; // 경도
  mapy: string; // 위도
  firstimage?: string;
  firstimage2?: string;
  cpyrhtDivCd?: string;
  lDongRegnCd?: string; // 법정동 시·도 코드
  lDongSignguCd?: string;
  modifiedtime?: string;
  // 분류 체계 (cat1~3은 비어 있고 이것만 채워져 옴)
  lclsSystm1?: string;
  lclsSystm2?: string;
  lclsSystm3?: string;
  eventstartdate?: string; // YYYYMMDD (searchFestival2)
  eventenddate?: string;
}

export interface TourApiPage<T> {
  items: T[];
  totalCount: number;
  pageNo: number;
}

// 하루 호출 한도 초과: 재시도하지 말고 멈춘 뒤 다음 날 이어서 수집
export class TourApiQuotaError extends Error {}
// 키 오류: 재시도해도 소용없음
export class TourApiAuthError extends Error {}

// 게이트웨이 오류는 _type=json이어도 XML로 옴 (returnReasonCode)
const QUOTA_CODES = new Set(["22"]);
const AUTH_CODES = new Set(["20", "30", "31", "32"]);

function classifyError(code: string, message: string): Error {
  if (QUOTA_CODES.has(code)) return new TourApiQuotaError(`TourAPI 호출 한도를 넘었어요 (${code} ${message}).`);
  if (AUTH_CODES.has(code)) return new TourApiAuthError(`TourAPI 키가 거부됐어요 (${code} ${message}). 디코딩 키인지 확인하세요.`);
  return new Error(`TourAPI 오류 (${code} ${message})`);
}

export function parseTourApiBody<T>(text: string): TourApiPage<T> {
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    const code = /<returnReasonCode>(\d+)<\/returnReasonCode>/.exec(text)?.[1] ?? /<resultCode>(\w+)<\/resultCode>/.exec(text)?.[1];
    const msg = /<returnAuthMsg>([^<]*)<\/returnAuthMsg>/.exec(text)?.[1] ?? /<resultMsg>([^<]*)<\/resultMsg>/.exec(text)?.[1] ?? "";
    throw code ? classifyError(code, msg) : new Error("TourAPI가 JSON이 아닌 응답을 보냈어요.");
  }
  const header = json?.response?.header;
  if (!header || header.resultCode !== "0000") {
    throw classifyError(String(header?.resultCode ?? "?"), String(header?.resultMsg ?? ""));
  }
  const body = json.response.body ?? {};
  // 결과가 없으면 items가 빈 문자열, 하나면 배열이 아닐 수 있음
  const raw = body.items?.item ?? [];
  return {
    items: Array.isArray(raw) ? raw : [raw],
    totalCount: Number(body.totalCount ?? 0),
    pageNo: Number(body.pageNo ?? 1),
  };
}

export type FetchPageFn = <T = TourApiItem>(
  operation: TourApiOperation,
  params: Record<string, string>
) => Promise<TourApiPage<T>>;

export function createTourApiClient({
  serviceKey,
  fetchImpl = fetch,
  retries = 3,
  backoffMs = 2000,
}: {
  serviceKey: string;
  fetchImpl?: typeof fetch;
  retries?: number;
  backoffMs?: number;
}): FetchPageFn {
  if (!serviceKey) throw new Error("TOURAPI_KEY가 없어요. backend/.env에 디코딩 키를 넣으세요.");

  return async function fetchPage<T>(operation: TourApiOperation, params: Record<string, string>) {
    const query = new URLSearchParams({
      serviceKey,
      MobileOS: "ETC",
      MobileApp: "LogTrip",
      _type: "json",
      ...params,
    });
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) await sleep(backoffMs * 2 ** (attempt - 1));
      try {
        const res = await fetchImpl(`${TOURAPI_BASE_URL}/${operation}?${query}`);
        const text = await res.text();
        if (res.status === 429) throw new TourApiQuotaError("TourAPI 호출 한도를 넘었어요 (HTTP 429).");
        if (!res.ok && !text.trim().startsWith("<")) throw new Error(`TourAPI HTTP ${res.status}`);
        return parseTourApiBody<T>(text);
      } catch (error) {
        if (error instanceof TourApiQuotaError || error instanceof TourApiAuthError) throw error;
        lastError = error;
      }
    }
    // 오류 메시지에 키가 섞이지 않도록 URL은 넣지 않음
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  };
}

export function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
