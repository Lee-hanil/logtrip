import { BACKEND_URL } from "@/config/backend";

/** 서버가 돌려준 오류 (error는 화면에 그대로 보여줄 수 있는 문장, code는 분기용) */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string | null = null,
    readonly body: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const NETWORK_ERROR = "서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.";

/**
 * 백엔드 요청. 세션 쿠키를 보내고(credentials: include), 실패하면 ApiError.
 * JSON body를 주면 Content-Type을 붙임 (상태를 바꾸는 요청은 서버가 JSON만 받음)
 */
export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(`${BACKEND_URL}${path}`, {
      credentials: "include",
      ...rest,
      headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
  } catch {
    throw new ApiError(0, NETWORK_ERROR);
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message = typeof data.error === "string" ? data.error : "요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.";
    throw new ApiError(res.status, message, typeof data.code === "string" ? data.code : null, data);
  }
  return data as T;
}
