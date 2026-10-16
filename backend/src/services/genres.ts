import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Db } from "../db.js";

const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data");

// 지도 장르. 순서가 칩 순서. 색·아이콘은 프론트(theme/genres.ts)에서 이 키로 정함
export const GENRES = ["heritage", "nature", "exhibition", "experience", "landmark", "festival"] as const;
export type Genre = (typeof GENRES)[number];

export function isGenre(value: unknown): value is Genre {
  return typeof value === "string" && (GENRES as readonly string[]).includes(value);
}

/**
 * 장르 매핑 (설정 파일 data/genres.json, 코드 아님):
 * - 축제(type=festival)는 분류와 상관없이 festival
 * - places: contentId 예외 (분류가 실제와 안 맞는 곳)
 * - rules: lclsSystm3 접두어, 가장 긴 접두어가 이김
 * - fallback: 분류가 없거나 어느 규칙에도 안 맞을 때
 */
export interface GenreRules {
  rules: { prefix: string; genre: Genre }[];
  places: Map<string, Genre>;
  fallback: Genre;
}

export function loadGenreRules(dir = DATA_DIR): GenreRules {
  const file = JSON.parse(fs.readFileSync(path.join(dir, "genres.json"), "utf-8"));
  const fail = (message: string): never => {
    throw new Error(`data/genres.json: ${message}`);
  };
  // 축제는 type으로만 정함. 관광지를 festival로 보내면 "축제" 칩에 축제 아닌 곳이 섞임
  const isAttractionGenre = (g: unknown): g is Genre => isGenre(g) && g !== "festival";

  if (!isAttractionGenre(file.fallback)) fail("fallback은 festival이 아닌 장르 키여야 해요.");
  if (!Array.isArray(file.rules)) fail("rules는 { prefix, genre, name } 목록이어야 해요.");
  for (const r of file.rules) {
    if (typeof r?.prefix !== "string" || !/^[A-Z]{2}\d{0,6}$/.test(r.prefix)) fail(`접두어가 올바르지 않아요: ${JSON.stringify(r?.prefix)}`);
    if (!isAttractionGenre(r.genre)) fail(`${r.prefix}의 genre가 올바르지 않아요: ${JSON.stringify(r.genre)}`);
  }
  const prefixes = file.rules.map((r: { prefix: string }) => r.prefix);
  if (new Set(prefixes).size !== prefixes.length) fail("같은 접두어가 두 번 있어요.");
  if (!Array.isArray(file.places)) fail("places는 { contentId, genre, name } 목록이어야 해요.");
  for (const p of file.places) {
    if (typeof p?.contentId !== "string" || !/^\d+$/.test(p.contentId)) fail(`contentId가 올바르지 않아요: ${JSON.stringify(p?.contentId)}`);
    if (!isAttractionGenre(p.genre)) fail(`${p.contentId}의 genre가 올바르지 않아요: ${JSON.stringify(p.genre)}`);
  }

  return {
    // 긴 접두어부터 보도록 정렬
    rules: [...file.rules]
      .sort((a: { prefix: string }, b: { prefix: string }) => b.prefix.length - a.prefix.length)
      .map((r: { prefix: string; genre: Genre }) => ({ prefix: r.prefix, genre: r.genre })),
    places: new Map(file.places.map((p: { contentId: string; genre: Genre }) => [p.contentId, p.genre])),
    fallback: file.fallback,
  };
}

export function genreOf(
  place: { type: string; tourapiId: string; lclsSystm3: string | null },
  rules: GenreRules
): Genre {
  if (place.type === "festival") return "festival";
  const override = rules.places.get(place.tourapiId);
  if (override) return override;
  const code = place.lclsSystm3;
  if (code) {
    const rule = rules.rules.find((r) => code.startsWith(r.prefix));
    if (rule) return rule.genre;
  }
  return rules.fallback;
}

export interface ApplyGenreResult {
  changed: number;
  // 분류가 없어서, 또는 규칙에 안 맞아 fallback이 된 관광지·문화시설 (숨긴 곳 포함)
  fallback: number;
}

/**
 * 저장된 분류로 모든 장소의 장르를 다시 계산 (TourAPI 호출 없음). 숨긴 장소도 계산해 둠 (다시 보일 때 바로 쓰도록).
 * 바뀐 곳만 장르별로 묶어 갱신.
 */
export async function applyGenreRule(db: Db, rules: GenreRules): Promise<ApplyGenreResult> {
  const places = await db.place.findMany({ select: { id: true, type: true, tourapiId: true, lclsSystm3: true, genre: true } });
  const changes = new Map<Genre, number[]>();
  let fallback = 0;
  for (const place of places) {
    const genre = genreOf(place, rules);
    if (
      place.type === "attraction" &&
      !rules.places.has(place.tourapiId) &&
      !rules.rules.some((r) => place.lclsSystm3?.startsWith(r.prefix))
    ) {
      fallback += 1;
    }
    if (genre !== place.genre) changes.set(genre, [...(changes.get(genre) ?? []), place.id]);
  }
  let changed = 0;
  await db.$transaction(async (tx) => {
    for (const [genre, ids] of changes) {
      const result = await tx.place.updateMany({ where: { id: { in: ids } }, data: { genre } });
      changed += result.count;
    }
  });
  return { changed, fallback };
}
