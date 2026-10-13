import type { Db } from "../db.js";

/**
 * 사진 유사도 판정 (설계 4장). 실제 구현은 services/clip.ts, 테스트는 가짜를 주입합니다.
 * embedImage는 길이 1로 정규화된 임베딩을 돌려줍니다.
 */
export interface PhotoAnalyzer {
  modelId?: string;
  embedImage(image: Buffer): Promise<number[]>;
  // "모니터·휴대폰 화면을 다시 찍은 사진"일 확률 (0~1)
  screenScore(embedding: number[]): Promise<number>;
}

export type FetchImageFn = (url: string) => Promise<Buffer>;

export interface PhotoCheckOptions {
  similarityMin: number;
  screenSuspectMin: number;
  timeoutMs: number;
  // 기준 사진을 받아도 되는 호스트 (https만)
  referenceHosts: string[];
}

export interface PhotoCheckDeps {
  analyzer: PhotoAnalyzer;
  fetchImage: FetchImageFn;
  options: PhotoCheckOptions;
}

export type RetakeReason = "low_similarity" | "screen_suspect";

export type PhotoVerdict =
  | { result: "verified"; reason: "no_reference" | null; similarity: number | null; screenScore: number }
  | { result: "retake"; reason: RetakeReason; similarity: number | null; screenScore: number }
  // 모델 로드·기준 사진 다운로드 실패, 시간 초과: 도장은 주고 발자국은 보류 (자동 재검사)
  | { result: "unavailable"; reason: "analysis_failed"; similarity: null; screenScore: null };

const DEFAULT_MODEL_ID = "clip";
const MAX_REFERENCE_BYTES = 5 * 1024 * 1024;

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** 허용 목록에 있는 https 호스트인지 (기준 사진 URL은 TourAPI에서 오지만 서버가 받으러 가므로 제한) */
export function isAllowedReferenceUrl(url: string, hosts: string[]): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && hosts.includes(parsed.hostname);
  } catch {
    return false;
  }
}

/** 기준 사진 다운로드: 리다이렉트 금지, 시간·크기 제한 */
export function createImageFetcher(timeoutMs: number): FetchImageFn {
  return async (url) => {
    const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`reference image ${res.status}`);
    const type = res.headers.get("content-type") ?? "";
    if (!type.startsWith("image/")) throw new Error("reference is not an image");
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_REFERENCE_BYTES) throw new Error("reference image too large");
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > MAX_REFERENCE_BYTES) throw new Error("reference image too large");
    return buffer;
  };
}

/**
 * 장소 기준 사진 임베딩. place_embeddings에 (URL, 모델)이 같으면 캐시를 쓰고, 아니면 받아서 계산해 저장.
 * 기준 사진이 없거나 허용 호스트가 아니면 null (no_reference).
 */
export async function getReferenceEmbedding(
  db: Db,
  deps: PhotoCheckDeps,
  place: { id: number; imageUrl: string | null }
): Promise<number[] | null> {
  if (!place.imageUrl) return null;
  if (!isAllowedReferenceUrl(place.imageUrl, deps.options.referenceHosts)) {
    console.warn(`[photo-check] 허용 목록 밖 기준 사진이라 쓰지 않아요 (place ${place.id})`);
    return null;
  }
  const model = deps.analyzer.modelId ?? DEFAULT_MODEL_ID;
  const cached = await db.placeEmbedding.findUnique({ where: { placeId: place.id } });
  if (cached && cached.imageUrl === place.imageUrl && cached.model === model) return cached.embedding;

  const image = await deps.fetchImage(place.imageUrl);
  const embedding = await deps.analyzer.embedImage(image);
  await db.placeEmbedding.upsert({
    where: { placeId: place.id },
    create: { placeId: place.id, imageUrl: place.imageUrl, model, embedding },
    update: { imageUrl: place.imageUrl, model, embedding, createdAt: new Date() },
  });
  return embedding;
}

class AnalysisTimeout extends Error {}

/**
 * 체크인 사진 판정: 화면 의심 → 기준 사진 없음 → 유사도 순.
 * 실패·시간 초과는 던지지 않고 unavailable로 돌려줌 (안전한 쪽으로 실패).
 */
export async function checkPhoto(
  db: Db,
  deps: PhotoCheckDeps,
  place: { id: number; imageUrl: string | null },
  photo: Buffer
): Promise<PhotoVerdict> {
  const { options } = deps;
  const run = async (): Promise<PhotoVerdict> => {
    const embedding = await deps.analyzer.embedImage(photo);
    const screenScore = await deps.analyzer.screenScore(embedding);
    const reference = await getReferenceEmbedding(db, deps, place);
    const similarity = reference ? cosine(embedding, reference) : null;
    if (screenScore >= options.screenSuspectMin) {
      return { result: "retake", reason: "screen_suspect", similarity, screenScore };
    }
    if (similarity === null) return { result: "verified", reason: "no_reference", similarity, screenScore };
    if (similarity >= options.similarityMin) return { result: "verified", reason: null, similarity, screenScore };
    return { result: "retake", reason: "low_similarity", similarity, screenScore };
  };

  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new AnalysisTimeout()), options.timeoutMs);
      }),
    ]);
  } catch (err) {
    console.error("[photo-check] 분석 실패:", err instanceof AnalysisTimeout ? "timeout" : (err as Error)?.message ?? err);
    return { result: "unavailable", reason: "analysis_failed", similarity: null, screenScore: null };
  } finally {
    clearTimeout(timer);
  }
}
