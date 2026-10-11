// backend/data의 명소·지역 목록을 온체인 등록용 (locationId, regionId) 쌍으로 바꾸고, 등록 상태를 확인한다.
import fs from "node:fs";
import path from "node:path";

import { ROOT_DIR } from "./deployment.js";

interface LocationRow {
  id: number;
  name: string;
  region: string;
}
interface RegionRow {
  name: string;
}

export interface RegionPlan {
  regionId: number; // regions.json 순서 + 1 (컨트랙트에서 0은 "미등록")
  name: string;
  locationIds: number[];
}

export function loadRegionPlan(): RegionPlan[] {
  const dataDir = path.join(ROOT_DIR, "backend", "data");
  const locations: LocationRow[] = JSON.parse(fs.readFileSync(path.join(dataDir, "locations.json"), "utf-8"));
  const regions: RegionRow[] = JSON.parse(fs.readFileSync(path.join(dataDir, "regions.json"), "utf-8"));

  if (regions.length > 255) throw new Error(`지역이 ${regions.length}개예요. 컨트랙트는 255개까지 받아요.`);

  const plan: RegionPlan[] = regions.map((region, index) => ({
    regionId: index + 1,
    name: region.name,
    locationIds: [],
  }));
  const byName = new Map(plan.map((p) => [p.name, p]));

  for (const loc of locations) {
    if (!Number.isInteger(loc.id) || loc.id < 0 || loc.id > 255) {
      throw new Error(`locations.json id ${loc.id}(${loc.name})는 0~255 범위를 벗어나 등록할 수 없어요.`);
    }
    const region = byName.get(loc.region);
    if (!region) throw new Error(`locations.json id ${loc.id}의 region "${loc.region}"이 regions.json에 없어요.`);
    region.locationIds.push(loc.id);
  }
  return plan;
}

function popcount(x: bigint): number {
  let count = 0;
  while (x !== 0n) {
    x &= x - 1n;
    count++;
  }
  return count;
}

interface RegistrationReader {
  read: {
    regionMask: (args: readonly [number]) => Promise<bigint>;
    regionOf: (args: readonly [bigint]) => Promise<number>;
  };
}

/**
 * 지역마다 regionMask 비트 수 = 명소 수인지, 명소마다 regionOf가 맞는지 확인하고 표로 출력한다.
 * @returns 모두 맞으면 true
 */
export async function verifyRegistration(contract: RegistrationReader, plan: RegionPlan[]): Promise<boolean> {
  let ok = true;
  console.log("\n지역 ID  지역          명소 수  마스크 비트  결과");
  for (const region of plan) {
    const mask = await contract.read.regionMask([region.regionId]);
    const bits = popcount(mask);
    const expectedMask = region.locationIds.reduce((m, id) => m | (1n << BigInt(id)), 0n);
    const match = bits === region.locationIds.length && mask === expectedMask;
    if (!match) ok = false;
    console.log(
      `${String(region.regionId).padStart(5)}    ${region.name.padEnd(10)}  ${String(region.locationIds.length).padStart(5)}  ${String(bits).padStart(9)}    ${match ? "OK" : "불일치"}`
    );
  }

  const wrong: string[] = [];
  for (const region of plan) {
    for (const id of region.locationIds) {
      const onchain = await contract.read.regionOf([BigInt(id)]);
      if (onchain !== region.regionId) wrong.push(`id ${id}: 온체인 ${onchain}, 기대 ${region.regionId}`);
    }
  }
  if (wrong.length > 0) {
    ok = false;
    console.log(`\nregionOf 불일치 ${wrong.length}건:\n  ${wrong.join("\n  ")}`);
  }

  const total = plan.reduce((sum, r) => sum + r.locationIds.length, 0);
  console.log(`\n${ok ? "등록 확인 완료" : "등록 확인 실패"}: 지역 ${plan.length}곳, 명소 ${total}곳`);
  return ok;
}
