import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import { linkLegacyLocations, nameSimilarity } from "../src/services/legacyLink.js";
import { mapTourApiItem, syncPlaces } from "../src/services/placeSync.js";
import {
  TourApiAuthError,
  TourApiQuotaError,
  createTourApiClient,
  parseTourApiBody,
  type FetchPageFn,
  type TourApiItem,
} from "../src/services/tourapi.js";
import type { LocationItem } from "../src/types.js";
import { addPlace, resetPlaces, testDb } from "./helpers/testDb.js";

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
  it("좌표·지역·이미지(https)·주소를 옮김", () => {
    const row = mapTourApiItem(item(1, { addr2: "(세종로)" }), "attraction", REGIONS);
    assert.ok(row);
    assert.equal(row.lat, 37.5796);
    assert.equal(row.lng, 126.977);
    assert.equal(row.regionCode, "11");
    assert.equal(row.imageUrl, "https://tong.visitkorea.or.kr/a.jpg");
    assert.equal(row.thumbnailUrl, null);
    assert.equal(row.address, "서울특별시 종로구 (세종로)");
  });

  it("좌표 없음, 모르는 지역, 기간 없는 축제는 건너뜀", () => {
    assert.equal(mapTourApiItem(item(1, { mapx: "", mapy: "" }), "attraction", REGIONS), null);
    assert.equal(mapTourApiItem(item(1, { mapx: "0", mapy: "0" }), "attraction", REGIONS), null);
    assert.equal(mapTourApiItem(item(1, { lDongRegnCd: "99" }), "attraction", REGIONS), null);
    assert.equal(mapTourApiItem(item(1, { contenttypeid: "15" }), "festival", REGIONS), null);
    const festival = mapTourApiItem(item(2, { contenttypeid: "15", eventstartdate: "20261016", eventenddate: "20261018" }), "festival", REGIONS);
    assert.equal(festival?.eventStart?.toISOString(), "2026-10-16T00:00:00.000Z");
  });
});

describe("syncPlaces", () => {
  beforeEach(resetPlaces);

  it("페이지를 끝까지 받아 저장하고, 다시 받으면 TourAPI ID 기준으로 갱신", async () => {
    const items = [1, 2, 3, 4, 5].map((id) => item(id));
    const { fetchPage, calls } = fakeFetch(items);
    const result = await syncPlaces({ db: testDb, fetchPage, kind: "attraction", pageSize: 2, delayMs: 0, nowMs: NOW });
    assert.equal(result.done, true);
    assert.equal(result.pages, 3);
    assert.equal(await testDb.place.count(), 5);
    assert.equal(calls[0].contentTypeId, "12");
    assert.equal(calls[0].lDongRegnCd, undefined);

    // 반경은 운영자가 바꾼 값을 유지
    await testDb.place.update({ where: { tourapiId: "1" }, data: { radiusMeter: 80 } });
    const renamed = [item(1, { title: "새 이름" }), ...items.slice(1)];
    await syncPlaces({ db: testDb, fetchPage: fakeFetch(renamed).fetchPage, kind: "attraction", pageSize: 2, delayMs: 0, nowMs: NOW });
    assert.equal(await testDb.place.count(), 5);
    const first = await testDb.place.findUniqueOrThrow({ where: { tourapiId: "1" } });
    assert.equal(first.name, "새 이름");
    assert.equal(first.radiusMeter, 80);
  });

  it("중간에 끊기면 running으로 남고, 다음 실행은 그 페이지부터", async () => {
    const items = [1, 2, 3, 4, 5].map((id) => item(id));
    const first = fakeFetch(items, { failAt: 2, error: new TourApiQuotaError("limit") });
    await assert.rejects(
      syncPlaces({ db: testDb, fetchPage: first.fetchPage, kind: "attraction", pageSize: 2, delayMs: 0, nowMs: NOW }),
      TourApiQuotaError
    );
    const run = await testDb.syncRun.findFirstOrThrow();
    assert.equal(run.status, "running");
    assert.equal(run.nextPage, 2);
    assert.match(run.lastError ?? "", /limit/);
    assert.equal(await testDb.place.count(), 2);

    const second = fakeFetch(items);
    const result = await syncPlaces({ db: testDb, fetchPage: second.fetchPage, kind: "attraction", pageSize: 2, delayMs: 0, nowMs: NOW });
    assert.deepEqual(second.calls.map((c) => c.pageNo), ["2", "3"]);
    assert.equal(result.done, true);
    assert.equal(await testDb.place.count(), 5);
    assert.equal((await testDb.syncRun.findFirstOrThrow()).status, "done");
  });

  it("시·도 하나만: lDongRegnCd를 보내고 실행 기록도 지역별로", async () => {
    const { fetchPage, calls } = fakeFetch([item(1)]);
    await syncPlaces({ db: testDb, fetchPage, kind: "attraction", regionCode: "11", pageSize: 10, delayMs: 0, nowMs: NOW });
    assert.equal(calls[0].lDongRegnCd, "11");
    assert.equal((await testDb.syncRun.findFirstOrThrow()).regionCode, "11");
    await assert.rejects(
      syncPlaces({ db: testDb, fetchPage, kind: "attraction", regionCode: "99", pageSize: 10, delayMs: 0, nowMs: NOW }),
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
    await syncPlaces({ db: testDb, fetchPage, kind: "festival", pageSize: 10, delayMs: 0, nowMs: NOW });
    assert.equal(op, "searchFestival2");
    assert.equal(calls[0].eventStartDate, "20260715");
    const place = await testDb.place.findUniqueOrThrow({ where: { tourapiId: "7" } });
    assert.equal(place.type, "festival");
    assert.equal(place.radiusMeter, 500);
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
