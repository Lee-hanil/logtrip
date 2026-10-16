import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Db } from "../db.js";
import type { FetchPageFn } from "./tourapi.js";

const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data");

export interface SigunguRow {
  regionCode: string;
  code: string;
  name: string;
}

// ldongCode2 응답 항목. lDongListYn=Y(전체 목록)면 lDong* 필드, 시·도를 넘기면(lDongRegnCd) code/name
interface LdongItem {
  lDongRegnCd?: string | number;
  lDongSignguCd?: string | number;
  lDongSignguNm?: string;
  code?: string | number;
  name?: string;
}

const text = (v: string | number | undefined) => (v === undefined || v === null ? "" : String(v).trim());

/**
 * ldongCode2 항목 → 시·군·구 행. 우리 시·도(regionCodes)에 없는 것과 코드·이름 없는 것은 버림.
 * regionCode를 주면 시·도별 호출(code/name) 응답으로 봄.
 */
export function parseSigunguItems(items: LdongItem[], regionCodes: Set<string>, regionCode?: string): SigunguRow[] {
  const rows = new Map<string, SigunguRow>();
  for (const item of items) {
    const region = regionCode ?? text(item.lDongRegnCd);
    const code = regionCode ? text(item.code) : text(item.lDongSignguCd);
    const name = regionCode ? text(item.name) : text(item.lDongSignguNm);
    if (!region || !code || !name || !regionCodes.has(region)) continue;
    rows.set(`${region}:${code}`, { regionCode: region, code, name });
  }
  return [...rows.values()];
}

/**
 * 전국 시·군·구 이름을 받음. 먼저 전체 목록(lDongListYn=Y) 한 번(필요하면 다음 페이지),
 * 그걸로 하나도 못 얻으면 시·도마다 한 번씩. 호출 수는 fetchPage를 부른 횟수.
 */
export async function fetchSigungus(fetchPage: FetchPageFn, regionCodes: string[], pageSize = 1000): Promise<SigunguRow[]> {
  const known = new Set(regionCodes);
  const all: LdongItem[] = [];
  for (let page = 1; ; page += 1) {
    const result = await fetchPage<LdongItem>("ldongCode2", { lDongListYn: "Y", numOfRows: String(pageSize), pageNo: String(page) });
    all.push(...result.items);
    if (result.items.length === 0 || page * pageSize >= result.totalCount) break;
  }
  const rows = parseSigunguItems(all, known);
  if (rows.length > 0) return rows;

  const perRegion: SigunguRow[] = [];
  for (const code of regionCodes) {
    const result = await fetchPage<LdongItem>("ldongCode2", { lDongRegnCd: code, numOfRows: String(pageSize), pageNo: "1" });
    perRegion.push(...parseSigunguItems(result.items, known, code));
  }
  return perRegion;
}

/**
 * 구가 있는 시의 구 → 그 시 코드. 같은 시·도 안에서 이름이 "<다른 시·군·구 이름> "으로 시작하면 그곳의 구
 * (수원시 장안구 → 수원시). 특별·광역시의 자치구(종로구)는 부모가 없음.
 */
export function findParentCodes(rows: SigunguRow[]): Map<string, string> {
  const parents = new Map<string, string>();
  for (const child of rows) {
    const parent = rows.find(
      (p) => p.regionCode === child.regionCode && p.code !== child.code && child.name.startsWith(`${p.name} `)
    );
    if (parent) parents.set(`${child.regionCode}:${child.code}`, parent.code);
  }
  return parents;
}

/** 저장된 이름으로 parent_code를 다시 계산 (TourAPI 호출 없음). 바뀐 수 */
export async function applySigunguParents(db: Db): Promise<number> {
  const rows = await db.sigungu.findMany();
  const parents = findParentCodes(rows);
  const changed = rows.filter((row) => (parents.get(`${row.regionCode}:${row.code}`) ?? null) !== row.parentCode);
  await db.$transaction(
    changed.map((row) =>
      db.sigungu.update({
        where: { regionCode_code: { regionCode: row.regionCode, code: row.code } },
        data: { parentCode: parents.get(`${row.regionCode}:${row.code}`) ?? null },
      })
    )
  );
  return changed.length;
}

/** 이름 갱신 (지우지 않음) 후 시 단위 묶음도 다시 계산. 갱신한 수 */
export async function upsertSigungus(db: Db, rows: SigunguRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  await db.$transaction(
    rows.map((row) =>
      db.sigungu.upsert({
        where: { regionCode_code: { regionCode: row.regionCode, code: row.code } },
        create: row,
        update: { name: row.name },
      })
    )
  );
  await applySigunguParents(db);
  return rows.length;
}

/** 칩에 보여줄 이름 덮어쓰기 (data/sigungu-labels.json). 키는 "시·도:시·군·구" */
export function loadSigunguLabels(dir = DATA_DIR): Map<string, string> {
  const file = JSON.parse(fs.readFileSync(path.join(dir, "sigungu-labels.json"), "utf-8"));
  if (!Array.isArray(file.labels) || file.labels.some((l: { regionCode?: unknown; code?: unknown; label?: unknown }) =>
    typeof l?.regionCode !== "string" || typeof l.code !== "string" || typeof l.label !== "string" || !l.label.trim()
  )) {
    throw new Error("data/sigungu-labels.json의 labels는 { regionCode, code, label } 목록이어야 해요.");
  }
  return new Map(file.labels.map((l: { regionCode: string; code: string; label: string }) => [`${l.regionCode}:${l.code}`, l.label]));
}

/** 보이는 장소가 쓰는데 이름이 없는 (시·도, 시·군·구) 코드 */
export async function findSigunguCodesWithoutName(db: Db): Promise<{ regionCode: string; code: string; places: number }[]> {
  const rows = await db.$queryRaw<{ region_code: string; sigungu_code: string; places: bigint }[]>`
    SELECT p.region_code, p.sigungu_code, count(*) AS places
    FROM places p
    LEFT JOIN sigungus s ON s.region_code = p.region_code AND s.code = p.sigungu_code
    WHERE NOT p.hidden AND p.sigungu_code IS NOT NULL AND s.code IS NULL
    GROUP BY 1, 2 ORDER BY 1, 2`;
  return rows.map((r) => ({ regionCode: r.region_code, code: r.sigungu_code, places: Number(r.places) }));
}
