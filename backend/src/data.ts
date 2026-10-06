import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { LocationItem, PartnerItem, RegionItem } from "./types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dataDir = path.resolve(__dirname, "../data");

function readJson<T>(fileName: string): T {
  return JSON.parse(fs.readFileSync(path.join(dataDir, fileName), "utf-8"));
}

// data/*.json 로드 + 참조 무결성 검사 (어긋나면 서버 시작 중단)
export function loadData() {
  const locations = readJson<LocationItem[]>("locations.json");
  const regions = readJson<RegionItem[]>("regions.json");
  const partners = readJson<PartnerItem[]>("partners.json");

  const regionNames = new Set(regions.map((r) => r.name));
  for (const loc of locations) {
    if (!regionNames.has(loc.region)) {
      throw new Error(`locations.json id ${loc.id}의 region "${loc.region}"이 regions.json에 없습니다.`);
    }
  }
  const locationIds = new Set(locations.map((l) => l.id));
  for (const partner of partners) {
    if (!locationIds.has(partner.locationId)) {
      throw new Error(`partners.json "${partner.id}"의 locationId ${partner.locationId}가 locations.json에 없습니다.`);
    }
  }

  return { locations, regions, partners };
}
