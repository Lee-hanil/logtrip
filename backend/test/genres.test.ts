import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

import { applyGenreRule, genreOf, loadGenreRules, type GenreRules } from "../src/services/genres.js";
import { syncPlaces } from "../src/services/placeSync.js";
import {
  fetchSigungus,
  findSigunguCodesWithoutName,
  parseSigunguItems,
  upsertSigungus,
} from "../src/services/sigungu.js";
import type { FetchPageFn, TourApiItem } from "../src/services/tourapi.js";
import { addPlace, resetPlaces, testDb } from "./helpers/testDb.js";

const NOW = Date.parse("2026-10-14T03:00:00Z");

after(() => testDb.$disconnect());

describe("장르 매핑 (data/genres.json)", () => {
  const rules = loadGenreRules();
  const at = (lclsSystm3: string | null, tourapiId = "1", type = "attraction") => genreOf({ type, tourapiId, lclsSystm3 }, rules);

  it("설정 파일: 접두어 규칙 11개, 예외 21곳, 기본값 체험·테마", () => {
    assert.equal(rules.rules.length, 11);
    assert.equal(rules.places.size, 21);
    assert.equal(rules.fallback, "experience");
  });

  it("승인한 매핑표대로 나뉨", () => {
    assert.equal(at("HS010100"), "heritage"); // 고궁
    assert.equal(at("HS030100"), "heritage"); // 사찰
    assert.equal(at("HS030200"), "heritage"); // 성당
    assert.equal(at("VE070200"), "heritage"); // 기념관
    assert.equal(at("NA010100"), "nature"); // 산
    assert.equal(at("NA020900"), "nature"); // 해변
    assert.equal(at("VE030100"), "nature"); // 도시공원 (한강공원)
    assert.equal(at("VE070100"), "exhibition"); // 박물관
    assert.equal(at("VE070600"), "exhibition"); // 미술관
    assert.equal(at("VE020100"), "experience"); // 테마파크
    assert.equal(at("EX070200"), "experience"); // 케이블카
    assert.equal(at("VE050100"), "experience"); // 남이섬
    assert.equal(at("VE010200"), "landmark"); // 타워
    assert.equal(at("VE040200"), "landmark"); // 벽화마을
    assert.equal(at("VE110200"), "landmark"); // 정동진역
  });

  it("긴 접두어가 이김: 기념관(VE0702)은 전시시설(VE07)보다 먼저", () => {
    assert.equal(at("VE070200"), "heritage");
    assert.equal(at("VE070300"), "exhibition");
  });

  it("예외 contentId가 분류보다 우선, 축제는 분류와 상관없이 축제, 분류 없음·모르는 분류는 기본값", () => {
    assert.equal(at("EX070200", "264353"), "landmark"); // 인사동
    assert.equal(at("VE030500", "775394"), "landmark"); // 광화문광장
    assert.equal(at("VE030500", "126485"), "nature"); // 남산공원은 그대로
    assert.equal(at("EV010100", "5", "festival"), "festival");
    assert.equal(at("HS010100", "6", "festival"), "festival");
    assert.equal(at(null), "experience");
    assert.equal(at("ZZ010100"), "experience");
  });

  it("잘못된 설정은 읽을 때 막음: 관광지를 축제로, 모르는 장르, 겹치는 접두어", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "genres-"));
    const write = (body: object) => fs.writeFileSync(path.join(dir, "genres.json"), JSON.stringify(body));
    const base = { fallback: "experience", rules: [{ prefix: "HS", genre: "heritage" }], places: [] };
    write(base);
    assert.equal(loadGenreRules(dir).rules.length, 1);
    write({ ...base, rules: [{ prefix: "EV", genre: "festival" }] });
    assert.throws(() => loadGenreRules(dir), /genre/);
    write({ ...base, rules: [{ prefix: "HS", genre: "food" }] });
    assert.throws(() => loadGenreRules(dir), /genre/);
    write({ ...base, rules: [{ prefix: "HS", genre: "heritage" }, { prefix: "HS", genre: "nature" }] });
    assert.throws(() => loadGenreRules(dir), /접두어/);
    write({ ...base, fallback: "festival" });
    assert.throws(() => loadGenreRules(dir), /fallback/);
  });
});

describe("장르 저장", () => {
  const RULES: GenreRules = {
    rules: [{ prefix: "HS", genre: "heritage" }, { prefix: "NA", genre: "nature" }],
    places: new Map([["900", "landmark"]]),
    fallback: "experience",
  };

  beforeEach(() => resetPlaces());

  it("수집할 때 장르를 같이 저장 (숨긴 장소도)", async () => {
    const items: TourApiItem[] = [
      { contentid: "1", lclsSystm3: "HS010100" },
      { contentid: "2", lclsSystm3: "NA010100" },
      { contentid: "900", lclsSystm3: "HS010100" },
      { contentid: "3", lclsSystm3: "VE020100" },
    ].map((f) => ({
      contenttypeid: "12",
      title: `장소${f.contentid}`,
      mapx: "126.977",
      mapy: "37.5796",
      firstimage: "https://tong.visitkorea.or.kr/a.jpg",
      lDongRegnCd: "11",
      lDongSignguCd: "110",
      ...f,
    }));
    const fetchPage = (async () => ({ items, totalCount: items.length, pageNo: 1 })) as FetchPageFn;
    await syncPlaces({
      db: testDb,
      fetchPage,
      target: "attraction",
      pageSize: 10,
      delayMs: 0,
      nowMs: NOW,
      featured: { categories: new Set(["HS010100"]), places: new Set(["900"]) },
      genres: RULES,
    });
    const rows = await testDb.place.findMany({ orderBy: { tourapiId: "asc" }, select: { tourapiId: true, genre: true, hidden: true, sigunguCode: true } });
    assert.deepEqual(
      rows.map((r) => [r.tourapiId, r.genre, r.hidden, r.sigunguCode]),
      [["1", "heritage", false, "110"], ["2", "nature", true, "110"], ["3", "experience", true, "110"], ["900", "landmark", false, "110"]]
    );
  });

  it("다시 적용: 바뀐 곳만 갱신하고, 두 번째는 0, 기본값이 된 관광지 수", async () => {
    await addPlace({ name: "고궁", lat: 37.5, lng: 127, lclsSystm3: "HS010100", genre: "heritage" });
    const hiddenMountain = await addPlace({ name: "산", lat: 37.5, lng: 127, lclsSystm3: "NA010100", hidden: true });
    const unknown = await addPlace({ name: "분류 모름", lat: 37.5, lng: 127, lclsSystm3: null });
    const festival = await addPlace({ name: "축제", lat: 37.5, lng: 127, type: "festival", lclsSystm3: "EV010100", eventStart: "2026-10-01", eventEnd: "2026-10-31" });

    assert.deepEqual(await applyGenreRule(testDb, RULES), { changed: 3, fallback: 1 });
    const genre = async (id: number) => (await testDb.place.findUniqueOrThrow({ where: { id } })).genre;
    assert.equal(await genre(hiddenMountain.id), "nature");
    assert.equal(await genre(unknown.id), "experience");
    assert.equal(await genre(festival.id), "festival");
    assert.deepEqual(await applyGenreRule(testDb, RULES), { changed: 0, fallback: 1 });

    // 매핑을 바꾸면 다시 계산
    const changed = await applyGenreRule(testDb, { ...RULES, rules: [{ prefix: "HS", genre: "landmark" }, ...RULES.rules.slice(1)] });
    assert.equal(changed.changed, 1);
  });
});

describe("시·군·구 이름 (ldongCode2)", () => {
  const REGIONS = new Set(["11", "12"]);

  beforeEach(() => resetPlaces());

  it("전체 목록 응답: 우리 시·도만, 코드·이름 없는 항목과 중복은 버림, 숫자 코드도 문자열로", () => {
    const rows = parseSigunguItems(
      [
        { lDongRegnCd: "11", lDongSignguCd: "110", lDongSignguNm: "종로구" },
        { lDongRegnCd: 11, lDongSignguCd: 140, lDongSignguNm: "중구" },
        { lDongRegnCd: "11", lDongSignguCd: "110", lDongSignguNm: "종로구" },
        { lDongRegnCd: "99", lDongSignguCd: "110", lDongSignguNm: "다른 곳" },
        { lDongRegnCd: "12", lDongSignguCd: "", lDongSignguNm: "이름만" },
      ],
      REGIONS
    );
    assert.deepEqual(rows, [
      { regionCode: "11", code: "110", name: "종로구" },
      { regionCode: "11", code: "140", name: "중구" },
    ]);
  });

  it("전체 목록 1번으로 받고, 비어 있으면 시·도마다 1번씩", async () => {
    const calls: Record<string, string>[] = [];
    const listed = (async (_op: string, params: Record<string, string>) => {
      calls.push(params);
      return { items: [{ lDongRegnCd: "11", lDongSignguCd: "110", lDongSignguNm: "종로구" }], totalCount: 1, pageNo: 1 };
    }) as FetchPageFn;
    assert.equal((await fetchSigungus(listed, ["11", "12"])).length, 1);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].lDongListYn, "Y");

    calls.length = 0;
    const perRegion = (async (_op: string, params: Record<string, string>) => {
      calls.push(params);
      if (params.lDongListYn) return { items: [], totalCount: 0, pageNo: 1 };
      return { items: [{ code: "110", name: `${params.lDongRegnCd}의 구` }], totalCount: 1, pageNo: 1 };
    }) as FetchPageFn;
    assert.deepEqual(await fetchSigungus(perRegion, ["11", "12"]), [
      { regionCode: "11", code: "110", name: "11의 구" },
      { regionCode: "12", code: "110", name: "12의 구" },
    ]);
    assert.deepEqual(calls.map((c) => c.lDongRegnCd ?? "list"), ["list", "11", "12"]);
  });

  it("저장은 이름 갱신, 이름 없는 코드는 보이는 장소 기준으로 찾음", async () => {
    await upsertSigungus(testDb, [{ regionCode: "11", code: "110", name: "종로" }]);
    await upsertSigungus(testDb, [{ regionCode: "11", code: "110", name: "종로구" }]);
    assert.deepEqual(await testDb.sigungu.findMany({ select: { regionCode: true, code: true, name: true } }), [
      { regionCode: "11", code: "110", name: "종로구" },
    ]);
    await addPlace({ name: "a", lat: 37.5, lng: 127, sigunguCode: "110" });
    await addPlace({ name: "b", lat: 37.5, lng: 127, sigunguCode: "140" });
    await addPlace({ name: "c", lat: 37.5, lng: 127, sigunguCode: "140" });
    await addPlace({ name: "숨김", lat: 37.5, lng: 127, sigunguCode: "170", hidden: true });
    assert.deepEqual(await findSigunguCodesWithoutName(testDb), [{ regionCode: "11", code: "140", places: 2 }]);
  });
});
