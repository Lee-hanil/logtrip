import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Db } from "../db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 시·도 칩 순서, 짧은 이름, 지도 중심. 코드는 TourAPI 법정동 시·도 코드(lDongRegnCd)
export interface RegionSeed {
  code: string;
  shortName: string;
  center: { lat: number; lng: number };
  level: number;
}

export function readRegionSeeds(): RegionSeed[] {
  const file = path.resolve(__dirname, "../../data/regions-v3.json");
  return JSON.parse(fs.readFileSync(file, "utf-8"));
}

/**
 * regions 테이블을 시드 파일과 맞춤. 정식 이름(name)은 TourAPI ldongCode2 응답이 있으면 그 값,
 * 없으면 기존 값(처음이면 짧은 이름)을 씀.
 */
export async function upsertRegions(db: Db, officialNames: Map<string, string> = new Map()) {
  const seeds = readRegionSeeds();
  await db.$transaction(
    seeds.map((seed, index) => {
      const data = {
        shortName: seed.shortName,
        sortOrder: index + 1,
        centerLat: seed.center.lat,
        centerLng: seed.center.lng,
        level: seed.level,
      };
      const name = officialNames.get(seed.code);
      return db.region.upsert({
        where: { code: seed.code },
        create: { code: seed.code, name: name ?? seed.shortName, ...data },
        update: name ? { name, ...data } : data,
      });
    })
  );
  return seeds;
}
