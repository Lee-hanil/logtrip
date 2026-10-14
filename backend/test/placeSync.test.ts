import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import { applyFeaturedRule, loadFeaturedRules, notFeaturedReason, type FeaturedRules } from "../src/services/featured.js";
import { linkLegacyLocations, nameSimilarity } from "../src/services/legacyLink.js";
import { getRegionMastery } from "../src/services/passport.js";
import {
  estimateSync,
  hidePlacesWithoutImage,
  isRecentlyDone,
  mapTourApiItem,
  syncPlaces,
  type PlaceFields,
} from "../src/services/placeSync.js";
import {
  TourApiAuthError,
  TourApiQuotaError,
  createTourApiClient,
  parseTourApiBody,
  type FetchPageFn,
  type TourApiItem,
} from "../src/services/tourapi.js";
import type { LocationItem } from "../src/types.js";
import { addPlace, resetPlaces, resetUsers, testDb } from "./helpers/testDb.js";

const NOW = Date.parse("2026-10-13T03:00:00Z");
const REGIONS = new Set(["11", "26"]);

after(() => testDb.$disconnect());

function item(id: number, fields: Partial<TourApiItem> = {}): TourApiItem {
  return {
    contentid: String(id),
    contenttypeid: "12",
    title: `장소${id}`,
    addr1: "서울특별시 종로구",
    addr2: "",
    mapx: "126.977",
    mapy: "37.5796",
    firstimage: "http://tong.visitkorea.or.kr/a.jpg",
    firstimage2: "",
    cpyrhtDivCd: "Type1",
    lDongRegnCd: "11",
    lDongSignguCd: "110",
    modifiedtime: "20261008172639",
    ...fields,
  };
}

// 가짜 TourAPI: 정해 둔 페이지를 순서대로 주고, failAt 페이지에서 오류를 던짐
function fakeFetch(items: TourApiItem[], { failAt, error }: { failAt?: number; error?: Error } = {}) {
  const calls: Record<string, string>[] = [];
  const fetchPage = (async (_op: string, params: Record<string, string>) => {
    calls.push(params);
    const page = Number(params.pageNo);
    if (page === failAt) throw error ?? new Error("network");
    const size = Number(params.numOfRows);
    return { items: items.slice((page - 1) * size, page * size), totalCount: items.length, pageNo: page };
  }) as FetchPageFn;
  return { fetchPage, calls };
}

describe("TourAPI 응답 해석", () => {
  it("정상 JSON, 결과 없음(items가 빈 문자열), 한 건(배열 아님)", () => {
    const ok = parseTourApiBody(
      JSON.stringify({ response: { header: { resultCode: "0000" }, body: { items: { item: [{ contentid: "1" }] }, totalCount: 7, pageNo: 2 } } })
    );
    assert.deepEqual(ok, { items: [{ contentid: "1" }], totalCount: 7, pageNo: 2 });
    const empty = parseTourApiBody(JSON.stringify({ response: { header: { resultCode: "0000" }, body: { items: "", totalCount: 0 } } }));
    assert.deepEqual(empty.items, []);
    const single = parseTourApiBody(
      JSON.stringify({ response: { header: { resultCode: "0000" }, body: { items: { item: { contentid: "9" } }, totalCount: 1 } } })
    );
    assert.deepEqual(single.items, [{ contentid: "9" }]);
  });

  it("게이트웨이 XML 오류: 22는 한도 초과, 30은 키 오류", () => {
    const xml = (code: string) =>
      `<OpenAPI_ServiceResponse><cmmMsgHeader><returnAuthMsg>ERR</returnAuthMsg><returnReasonCode>${code}</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>`;
    assert.throws(() => parseTourApiBody(xml("22")), TourApiQuotaError);
    assert.throws(() => parseTourApiBody(xml("30")), TourApiAuthError);
  });

  it("클라이언트: 일시 오류는 재시도, 한도 초과는 바로 멈춤, 키는 URLSearchParams로 인코딩", async () => {
    const urls: string[] = [];
    let n = 0;
    const flaky = (async (url: string) => {
      urls.push(url);
      n += 1;
      if (n === 1) throw new Error("ECONNRESET");
      return new Response(JSON.stringify({ response: { header: { resultCode: "0000" }, body: { items: "", totalCount: 0 } } }));
    }) as typeof fetch;
    const client = createTourApiClient({ serviceKey: "a+b/c==", fetchImpl: flaky, backoffMs: 1 });
    await client("areaBasedList2", { pageNo: "1" });
    assert.equal(n, 2);
    assert.ok(urls[0].includes("serviceKey=a%2Bb%2Fc%3D%3D"));

    let quotaCalls = 0;
    const quota = (async () => {
      quotaCalls += 1;
      return new Response("<OpenAPI_ServiceResponse><returnReasonCode>22</returnReasonCode></OpenAPI_ServiceResponse>");
    }) as unknown as typeof fetch;
    const limited = createTourApiClient({ serviceKey: "k", fetchImpl: quota, backoffMs: 1 });
    await assert.rejects(limited("areaBasedList2", {}), TourApiQuotaError);
    assert.equal(quotaCalls, 1);
  });
});

describe("TourAPI 항목 → places", () => {
  const rowOf = (result: ReturnType<typeof mapTourApiItem>): PlaceFields => {
    assert.ok("row" in result, JSON.stringify(result));
    return result.row;
  };
  const skipOf = (result: ReturnType<typeof mapTourApiItem>) => ("skip" in result ? result.skip : null);

  it("좌표·지역·이미지(https)·주소를 옮김", () => {
    const row = rowOf(mapTourApiItem(item(1, { addr2: "(세종로)" }), "attraction", REGIONS));
    assert.equal(row.lat, 37.5796);
    assert.equal(row.lng, 126.977);
    assert.equal(row.regionCode, "11");
    assert.equal(row.imageUrl, "https://tong.visitkorea.or.kr/a.jpg");
    assert.equal(row.thumbnailUrl, null);
    assert.equal(row.address, "서울특별시 종로구 (세종로)");
  });

  it("제외 사유: 좌표 없음, 모르는 지역, 기간 없는 축제, id·이름 없음", () => {
    assert.equal(skipOf(mapTourApiItem(item(1, { mapx: "", mapy: "" }), "attraction", REGIONS)), "no_coords");
    assert.equal(skipOf(mapTourApiItem(item(1, { mapx: "0", mapy: "0" }), "attraction", REGIONS)), "no_coords");
    assert.equal(skipOf(mapTourApiItem(item(1, { lDongRegnCd: "99" }), "attraction", REGIONS)), "unknown_region");
    assert.equal(skipOf(mapTourApiItem(item(1, { contenttypeid: "15" }), "festival", REGIONS)), "no_period");
    assert.equal(skipOf(mapTourApiItem(item(1, { title: " " }), "attraction", REGIONS)), "invalid");
    const festival = rowOf(mapTourApiItem(item(2, { contenttypeid: "15", eventstartdate: "20261016", eventenddate: "20261018" }), "festival", REGIONS));
    assert.equal(festival.eventStart?.toISOString(), "2026-10-16T00:00:00.000Z");
  });

  it("대표 이미지 없는 관광지·문화시설은 no_image로 제외, 축제는 이미지 없어도 저장", () => {
    assert.equal(skipOf(mapTourApiItem(item(1, { firstimage: "" }), "attraction", REGIONS)), "no_image");
    assert.equal(skipOf(mapTourApiItem(item(1, { contenttypeid: "14", firstimage: " " }), "attraction", REGIONS)), "no_image");
    const festival = rowOf(
      mapTourApiItem(item(2, { contenttypeid: "15", firstimage: "", eventstartdate: "20261016", eventenddate: "20261018" }), "festival", REGIONS)
    );
    assert.equal(festival.imageUrl, null);
  });
});

describe("syncPlaces", () => {
  beforeEach(resetPlaces);

  it("페이지를 끝까지 받아 저장하고, 다시 받으면 TourAPI ID 기준으로 갱신", async () => {
    const items = [1, 2, 3, 4, 5].map((id) => item(id));
    const { fetchPage, calls } = fakeFetch(items);
    const result = await syncPlaces({ db: testDb, fetchPage, target: "attraction", pageSize: 2, delayMs: 0, nowMs: NOW });
    assert.equal(result.done, true);
    assert.equal(result.pages, 3);
    assert.equal(await testDb.place.count(), 5);
    assert.equal(calls[0].contentTypeId, "12");
    assert.equal(calls[0].lDongRegnCd, undefined);

    // 반경은 운영자가 바꾼 값을 유지
    await testDb.place.update({ where: { tourapiId: "1" }, data: { radiusMeter: 80 } });
    const renamed = [item(1, { title: "새 이름" }), ...items.slice(1)];
    await syncPlaces({ db: testDb, fetchPage: fakeFetch(renamed).fetchPage, target: "attraction", pageSize: 2, delayMs: 0, nowMs: NOW });
    assert.equal(await testDb.place.count(), 5);
    const first = await testDb.place.findUniqueOrThrow({ where: { tourapiId: "1" } });
    assert.equal(first.name, "새 이름");
    assert.equal(first.radiusMeter, 80);
  });

  it("중간에 끊기면 running으로 남고, 다음 실행은 그 페이지부터", async () => {
    const items = [1, 2, 3, 4, 5].map((id) => item(id));
    const first = fakeFetch(items, { failAt: 2, error: new TourApiQuotaError("limit") });
    await assert.rejects(
      syncPlaces({ db: testDb, fetchPage: first.fetchPage, target: "attraction", pageSize: 2, delayMs: 0, nowMs: NOW }),
      TourApiQuotaError
    );
    const run = await testDb.syncRun.findFirstOrThrow();
    assert.equal(run.status, "running");
    assert.equal(run.nextPage, 2);
    assert.match(run.lastError ?? "", /limit/);
    assert.equal(await testDb.place.count(), 2);

    const second = fakeFetch(items);
    const result = await syncPlaces({ db: testDb, fetchPage: second.fetchPage, target: "attraction", pageSize: 2, delayMs: 0, nowMs: NOW });
    assert.deepEqual(second.calls.map((c) => c.pageNo), ["2", "3"]);
    assert.equal(result.done, true);
    assert.equal(await testDb.place.count(), 5);
    assert.equal((await testDb.syncRun.findFirstOrThrow()).status, "done");
  });

  it("시·도 하나만: lDongRegnCd를 보내고 실행 기록도 지역별로", async () => {
    const { fetchPage, calls } = fakeFetch([item(1)]);
    await syncPlaces({ db: testDb, fetchPage, target: "attraction", regionCode: "11", pageSize: 10, delayMs: 0, nowMs: NOW });
    assert.equal(calls[0].lDongRegnCd, "11");
    assert.equal((await testDb.syncRun.findFirstOrThrow()).regionCode, "11");
    await assert.rejects(
      syncPlaces({ db: testDb, fetchPage, target: "attraction", regionCode: "99", pageSize: 10, delayMs: 0, nowMs: NOW }),
      /99/
    );
  });

  it("축제는 searchFestival2 기준일(90일 전)로 받고 기간과 기본 반경 500m", async () => {
    let op = "";
    const calls: Record<string, string>[] = [];
    const fetchPage = (async (operation: string, params: Record<string, string>) => {
      op = operation;
      calls.push(params);
      return {
        items: [item(7, { contenttypeid: "15", eventstartdate: "20261016", eventenddate: "20261018" })],
        totalCount: 1,
        pageNo: 1,
      };
    }) as FetchPageFn;
    await syncPlaces({ db: testDb, fetchPage, target: "festival", pageSize: 10, delayMs: 0, nowMs: NOW });
    assert.equal(op, "searchFestival2");
    assert.equal(calls[0].eventStartDate, "20260715");
    const place = await testDb.place.findUniqueOrThrow({ where: { tourapiId: "7" } });
    assert.equal(place.type, "festival");
    assert.equal(place.radiusMeter, 500);
  });
});

describe("전국 수집 기준: 문화시설, 이미지, 숨김, 재개", () => {
  beforeEach(async () => {
    await resetUsers();
    await resetPlaces();
  });

  it("문화시설은 contentTypeId 14로 받아 명소(attraction)로 저장, 실행 기록은 관광지와 따로", async () => {
    const { fetchPage, calls } = fakeFetch([item(1, { contenttypeid: "14" })]);
    await syncPlaces({ db: testDb, fetchPage, target: "culture", regionCode: "11", pageSize: 10, delayMs: 0, nowMs: NOW });
    assert.equal(calls[0].contentTypeId, "14");
    const place = await testDb.place.findUniqueOrThrow({ where: { tourapiId: "1" } });
    assert.equal(place.type, "attraction");
    assert.equal(place.contentTypeId, 14);
    const run = await testDb.syncRun.findFirstOrThrow();
    assert.equal(run.contentTypeId, 14);
    assert.equal(await isRecentlyDone(testDb, "culture", "11", NOW - 1000), true);
    assert.equal(await isRecentlyDone(testDb, "attraction", "11", NOW - 1000), false);
    assert.equal(await isRecentlyDone(testDb, "culture", "26", NOW - 1000), false);
  });

  it("이미지 없는 항목은 저장 안 하고 사유별로 기록, 이미 있던 장소는 숨김(도장 보존), 이미지가 생기면 다시 보임", async () => {
    // 1단계에서 받은 장소에 도장이 찍혀 있음
    const old = await addPlace({ name: "옛 장소", lat: 37.5796, lng: 126.977, imageUrl: "https://tong.visitkorea.or.kr/old.jpg" });
    await testDb.place.update({ where: { id: old.id }, data: { tourapiId: "1" } });
    const user = await testDb.user.create({ data: { provider: "kakao", providerUserId: "k1", nickname: "여행자" } });
    await testDb.stamp.create({
      data: { userId: user.id, placeId: old.id, kstDate: new Date("2026-10-12T00:00:00Z"), distanceMeter: 10, memo: "" },
    });

    const items = [item(1, { firstimage: "" }), item(2, { firstimage: "" }), item(3), item(4, { mapx: "" })];
    const result = await syncPlaces({ db: testDb, fetchPage: fakeFetch(items).fetchPage, target: "attraction", pageSize: 10, delayMs: 0, nowMs: NOW });
    assert.deepEqual(result.skipped, { no_image: 2, no_coords: 1 });
    assert.equal(result.upserted, 1);
    assert.equal(result.hidden, 1);
    const run = await testDb.syncRun.findFirstOrThrow();
    assert.deepEqual(run.skipped, { no_image: 2, no_coords: 1 });
    assert.equal(run.hidden, 1);

    const hidden = await testDb.place.findUniqueOrThrow({ where: { tourapiId: "1" } });
    assert.equal(hidden.hidden, true);
    assert.equal(hidden.hiddenReason, "no_image");
    assert.equal(await testDb.stamp.count({ where: { placeId: old.id } }), 1);
    assert.equal(await testDb.place.findUnique({ where: { tourapiId: "2" } }), null);

    // 다음 수집에서 이미지가 생기면 다시 보임
    await syncPlaces({ db: testDb, fetchPage: fakeFetch([item(1)]).fetchPage, target: "attraction", pageSize: 10, delayMs: 0, nowMs: NOW });
    const back = await testDb.place.findUniqueOrThrow({ where: { tourapiId: "1" } });
    assert.equal(back.hidden, false);
    assert.equal(back.hiddenReason, null);
  });

  it("hidePlacesWithoutImage: 이미지 없는 명소만 숨기고 축제는 그대로", async () => {
    await addPlace({ name: "이미지 없음", lat: 37.5, lng: 127 });
    await addPlace({ name: "이미지 있음", lat: 37.5, lng: 127, imageUrl: "https://tong.visitkorea.or.kr/a.jpg" });
    await addPlace({ name: "축제", lat: 37.5, lng: 127, type: "festival", eventStart: "2026-10-01", eventEnd: "2026-10-20" });
    assert.equal(await hidePlacesWithoutImage(testDb), 1);
    assert.equal(await hidePlacesWithoutImage(testDb), 0);
    assert.deepEqual(
      (await testDb.place.findMany({ where: { hidden: true }, select: { name: true } })).map((p) => p.name),
      ["이미지 없음"]
    );
  });

  it("호출 한도(beforeCall)에 닿으면 running으로 멈추고, 다음 실행이 이어 받으며 제외 수도 누적", async () => {
    const items = [item(1), item(2, { firstimage: "" }), item(3), item(4, { firstimage: "" }), item(5)];
    let budget = 2;
    const first = fakeFetch(items);
    const stopped = await syncPlaces({
      db: testDb,
      fetchPage: first.fetchPage,
      target: "attraction",
      pageSize: 2,
      delayMs: 0,
      nowMs: NOW,
      beforeCall: () => budget-- > 0,
    });
    assert.equal(stopped.done, false);
    assert.equal(first.calls.length, 2);
    let run = await testDb.syncRun.findFirstOrThrow();
    assert.equal(run.status, "running");
    assert.equal(run.nextPage, 3);

    const second = fakeFetch(items);
    const finished = await syncPlaces({ db: testDb, fetchPage: second.fetchPage, target: "attraction", pageSize: 2, delayMs: 0, nowMs: NOW });
    assert.deepEqual(second.calls.map((c) => c.pageNo), ["3"]);
    assert.equal(finished.done, true);
    run = await testDb.syncRun.findFirstOrThrow();
    assert.equal(run.status, "done");
    assert.equal(run.upserted, 3);
    assert.deepEqual(run.skipped, { no_image: 2 });
  });

  it("dry-run 추정: 표본 비율로 저장·제외 수, 필요한 호출 수 (DB에 쓰지 않음)", async () => {
    const calls: { op: string; params: Record<string, string> }[] = [];
    const fetchPage = (async (op: string, params: Record<string, string>) => {
      calls.push({ op, params });
      // 표본 10개 중 이미지 없는 것 2개, 전체 1,234건
      const items = Array.from({ length: Number(params.numOfRows) }, (_, i) =>
        item(i + 1, { firstimage: i < 2 ? "" : "http://tong.visitkorea.or.kr/a.jpg", lDongRegnCd: params.lDongRegnCd })
      );
      return { items, totalCount: 1234, pageNo: 1 };
    }) as FetchPageFn;
    const { rows, sampleCalls } = await estimateSync({
      fetchPage,
      targets: ["attraction", "culture"],
      regionCodes: ["11", "26"],
      pageSize: 500,
      sampleSize: 10,
      nowMs: NOW,
      delayMs: 0,
    });
    assert.equal(sampleCalls, 4);
    assert.equal(rows.length, 4);
    const row = rows.find((r) => r.target === "culture" && r.regionCode === "26")!;
    assert.equal(row.totalCount, 1234);
    assert.deepEqual(row.sampleSkipped, { no_image: 2 });
    assert.equal(row.estimatedSkipped, Math.round(1234 * 0.2));
    assert.equal(row.estimatedSaved, 1234 - Math.round(1234 * 0.2));
    assert.equal(row.calls, 3);
    assert.deepEqual(
      calls.map((c) => [c.params.contentTypeId, c.params.lDongRegnCd, c.params.numOfRows]),
      [["12", "11", "10"], ["12", "26", "10"], ["14", "11", "10"], ["14", "26", "10"]]
    );
    assert.equal(await testDb.place.count(), 0);
    assert.equal(await testDb.syncRun.count(), 0);
  });
});

describe("대표 명소 기준 (분류 화이트리스트 + 필수 명소)", () => {
  // 테스트 기준: 고궁(HS010100)만 화이트리스트, 필수 명소는 contentId 900
  const RULES: FeaturedRules = { categories: new Set(["HS010100"]), places: new Set(["900"]) };

  beforeEach(async () => {
    await resetUsers();
    await resetPlaces();
  });

  it("설정 파일: 분류 33개, 필수 명소 206곳 (불국사·도담삼봉 포함)", () => {
    const rules = loadFeaturedRules();
    assert.equal(rules.categories.size, 33);
    assert.equal(rules.places.size, 206);
    assert.ok(rules.categories.has("HS010100"));
    assert.ok(!rules.categories.has("HS030100")); // 종교성지>불교는 화이트리스트 밖
    assert.ok(rules.places.has("126166")); // 경주 불국사
    assert.ok(rules.places.has("125913")); // 도담삼봉 (화이트리스트 밖)
  });

  it("판정: 화이트리스트 안은 보임, 밖은 not_featured, 필수 명소는 분류 상관없이 보임, 축제·분류 모름은 숨기지 않음", () => {
    const at = (tourapiId: string, lclsSystm3: string | null, type = "attraction") => notFeaturedReason({ tourapiId, lclsSystm3, type }, RULES);
    assert.equal(at("1", "HS010100"), null);
    assert.equal(at("2", "HS030100"), "not_featured");
    assert.equal(at("900", "HS030100"), null);
    assert.equal(at("3", "HS030100", "festival"), null);
    assert.equal(at("4", null), null);
  });

  it("수집: 기준 밖은 숨긴 채 저장, 필수 명소는 분류·이미지와 상관없이 보임, 이미지 없는 일반 장소는 제외", async () => {
    const items = [
      item(1, { lclsSystm3: "HS010100" }),
      item(2, { lclsSystm3: "HS030100" }),
      item(900, { lclsSystm3: "HS030100", firstimage: "" }),
      item(3, { lclsSystm3: "HS010100", firstimage: "" }),
    ];
    const result = await syncPlaces({
      db: testDb,
      fetchPage: fakeFetch(items).fetchPage,
      target: "attraction",
      pageSize: 10,
      delayMs: 0,
      nowMs: NOW,
      featured: RULES,
    });
    assert.deepEqual(result.skipped, { no_image: 1 });
    const rows = await testDb.place.findMany({ orderBy: { tourapiId: "asc" }, select: { tourapiId: true, hidden: true, hiddenReason: true, lclsSystm3: true, imageUrl: true } });
    assert.deepEqual(
      rows.map((r) => [r.tourapiId, r.hidden, r.hiddenReason, r.lclsSystm3]),
      [["1", false, null, "HS010100"], ["2", true, "not_featured", "HS030100"], ["900", false, null, "HS030100"]]
    );
    assert.equal(rows.find((r) => r.tourapiId === "900")!.imageUrl, null);
  });

  it("다시 적용: 기준 밖 기존 장소 숨김(도장 유지), 기준이 바뀌면 다시 보임, 필수 명소는 no_image 숨김도 풀림, 분류 모름은 그대로", async () => {
    const temple = await addPlace({ name: "작은 절", lat: 37.5, lng: 127, lclsSystm3: "HS030100", imageUrl: "https://tong.visitkorea.or.kr/a.jpg" });
    await addPlace({ name: "고궁", lat: 37.5, lng: 127, lclsSystm3: "HS010100", imageUrl: "https://tong.visitkorea.or.kr/a.jpg" });
    await addPlace({ name: "분류 모름", lat: 37.5, lng: 127, lclsSystm3: null, imageUrl: "https://tong.visitkorea.or.kr/a.jpg" });
    const famous = await addPlace({ name: "필수 명소", lat: 37.5, lng: 127, tourapiId: "900", lclsSystm3: "HS030100", hidden: true });
    const user = await testDb.user.create({ data: { provider: "kakao", providerUserId: "k1", nickname: "여행자" } });
    await testDb.stamp.create({ data: { userId: user.id, placeId: temple.id, kstDate: new Date("2026-10-12T00:00:00Z"), distanceMeter: 5, memo: "" } });

    const first = await applyFeaturedRule(testDb, RULES);
    assert.deepEqual(first, { hidden: 1, shown: 1, unknownCategory: 1 });
    const state = async (id: number) => (await testDb.place.findUniqueOrThrow({ where: { id } })).hiddenReason;
    assert.equal(await state(temple.id), "not_featured");
    assert.equal(await state(famous.id), null);
    assert.equal(await testDb.stamp.count({ where: { placeId: temple.id } }), 1);
    assert.deepEqual(await applyFeaturedRule(testDb, RULES), { hidden: 0, shown: 0, unknownCategory: 1 });

    // 불교를 화이트리스트에 넣으면 다시 보임
    const widened = await applyFeaturedRule(testDb, { categories: new Set(["HS010100", "HS030100"]), places: RULES.places });
    assert.equal(widened.shown, 1);
    assert.equal(await state(temple.id), null);
  });

  it("숨긴 뒤 지역 마스터 목표 수는 보이는 장소 기준 (N=10, 장소가 적으면 전부)", async () => {
    for (let i = 0; i < 4; i++) await addPlace({ name: `고궁${i}`, lat: 33.4, lng: 126.5, regionCode: "50", lclsSystm3: "HS010100" });
    for (let i = 0; i < 20; i++) await addPlace({ name: `절${i}`, lat: 33.4, lng: 126.5, regionCode: "50", lclsSystm3: "HS030100" });
    const user = await testDb.user.create({ data: { provider: "kakao", providerUserId: "k2", nickname: "여행자" } });
    const before = (await getRegionMastery(testDb, user.id, 10)).find((r) => r.code === "50")!;
    assert.equal(before.target, 10);
    await applyFeaturedRule(testDb, RULES);
    const after = (await getRegionMastery(testDb, user.id, 10)).find((r) => r.code === "50")!;
    assert.equal(after.target, 4);
  });
});

describe("v2 명소 연결", () => {
  beforeEach(resetPlaces);

  const loc = (id: number, name: string, lat: number, lng: number): LocationItem => ({
    id,
    name,
    description: "",
    lat,
    lng,
    radiusMeter: 100,
    region: "서울",
  });

  it("이름 유사도: 괄호·공백 무시, 같으면 1, 포함이면 0.9", () => {
    assert.equal(nameSimilarity("경복궁", "경복궁 [유네스코]"), 1);
    assert.equal(nameSimilarity("N서울타워", "N 서울타워"), 1);
    assert.equal(nameSimilarity("해운대해수욕장", "해운대"), 0.9);
    assert.ok(nameSimilarity("경포해변", "광안리해변") < 0.5);
  });

  it("600m 안에서 이름이 가장 비슷한 곳만 연결하고, 다시 돌리면 새로 계산", async () => {
    // 실제 데이터: v2 경복궁 좌표와 TourAPI 경복궁은 약 400m 차이
    const palace = await addPlace({ name: "경복궁", lat: 37.576, lng: 126.9767 });
    await addPlace({ name: "한복남 경복궁점", lat: 37.5796, lng: 126.9771 }); // 더 가깝지만 이름만 포함
    await addPlace({ name: "국립고궁박물관", lat: 37.5796, lng: 126.977 });
    await addPlace({ name: "남산서울타워", lat: 37.56, lng: 126.99 }); // 1km 넘게 떨어짐

    const result = await linkLegacyLocations(testDb, [
      loc(1, "경복궁", 37.5796, 126.977),
      loc(2, "N서울타워", 37.5512, 126.9882),
    ]);
    assert.deepEqual(result.linked.map((l) => [l.locationId, l.placeId]), [[1, palace.id]]);
    assert.deepEqual(result.unmatched.map((u) => u.locationId), [2]);
    assert.equal((await testDb.place.findUniqueOrThrow({ where: { id: palace.id } })).legacyLocationId, 1);

    await linkLegacyLocations(testDb, []);
    assert.equal(await testDb.place.count({ where: { legacyLocationId: { not: null } } }), 0);
  });
});
