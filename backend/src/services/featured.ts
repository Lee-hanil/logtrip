import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Db } from "../db.js";

const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data");

/**
 * 대표 명소 기준 (설정 파일, 코드 아님):
 * - data/featured-categories.json: 분류 화이트리스트 (TourAPI lclsSystm3)
 * - data/featured-places.json: 필수 명소 (contentId). 분류와 대표 이미지 규칙보다 우선
 * 관광지·문화시설만 해당하고 축제는 항상 대상.
 */
export interface FeaturedRules {
  categories: Set<string>;
  places: Set<string>;
}

export function loadFeaturedRules(dir = DATA_DIR): FeaturedRules {
  const read = (file: string) => JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8"));
  const categories = read("featured-categories.json").categories;
  const places = read("featured-places.json").places;
  if (!Array.isArray(categories) || categories.some((c) => typeof c?.code !== "string" || !/^[A-Z]{2}\d{6}$/.test(c.code))) {
    throw new Error("data/featured-categories.json의 categories는 { code: 'HS010100', name } 목록이어야 해요.");
  }
  if (!Array.isArray(places) || places.some((p) => typeof p?.contentId !== "string" || !/^\d+$/.test(p.contentId))) {
    throw new Error("data/featured-places.json의 places는 { contentId: '126166', name, region } 목록이어야 해요.");
  }
  return {
    categories: new Set(categories.map((c: { code: string }) => c.code)),
    places: new Set(places.map((p: { contentId: string }) => p.contentId)),
  };
}

export function isFeaturedPlace(tourapiId: string, rules: FeaturedRules): boolean {
  return rules.places.has(tourapiId);
}

/**
 * 관광지·문화시설 한 곳의 숨김 사유 (보이면 null). 필수 명소는 항상 보임.
 * 분류를 모르는 곳(lclsSystm3 없음)은 판단할 수 없어 숨기지 않음.
 */
export function notFeaturedReason(
  place: { type: string; tourapiId: string; lclsSystm3: string | null },
  rules: FeaturedRules
): "not_featured" | null {
  if (place.type !== "attraction") return null;
  if (rules.places.has(place.tourapiId)) return null;
  if (!place.lclsSystm3) return null;
  return rules.categories.has(place.lclsSystm3) ? null : "not_featured";
}

export interface ApplyFeaturedResult {
  hidden: number;
  shown: number;
  // 분류를 몰라 판단하지 못한 관광지·문화시설 (다음 수집 때 분류가 채워짐)
  unknownCategory: number;
}

/**
 * 저장된 분류로 대표 명소 기준을 다시 적용 (TourAPI 호출 없음). 기준 파일을 바꾼 뒤나 수집이 끝난 뒤에 부름.
 * - 기준 밖 → hidden, not_featured (지우지 않음: 도장 기록 보존)
 * - not_featured였는데 기준에 들어옴 → 다시 보임
 * - 필수 명소는 no_image로 숨겨져 있어도 다시 보임
 */
export async function applyFeaturedRule(db: Db, rules: FeaturedRules): Promise<ApplyFeaturedResult> {
  const categories = [...rules.categories];
  const places = [...rules.places];
  return db.$transaction(async (tx) => {
    const hidden = await tx.place.updateMany({
      where: {
        type: "attraction",
        hidden: false,
        lclsSystm3: { not: null, notIn: categories },
        tourapiId: { notIn: places },
      },
      data: { hidden: true, hiddenReason: "not_featured" },
    });
    const shown = await tx.place.updateMany({
      where: {
        hidden: true,
        OR: [
          { hiddenReason: "not_featured", OR: [{ lclsSystm3: { in: categories } }, { tourapiId: { in: places } }] },
          { hiddenReason: "no_image", tourapiId: { in: places } },
        ],
      },
      data: { hidden: false, hiddenReason: null },
    });
    const unknownCategory = await tx.place.count({ where: { type: "attraction", lclsSystm3: null } });
    return { hidden: hidden.count, shown: shown.count, unknownCategory };
  });
}
