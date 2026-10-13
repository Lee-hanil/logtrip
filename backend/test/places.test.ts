import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import request from "supertest";

import { createApp } from "../src/app.js";
import { parseBbox } from "../src/routes/places.js";
import { getFestivalInfo, kstDate } from "../src/services/places.js";
import { addPlace, resetPlaces, testDb } from "./helpers/testDb.js";

// 2026-10-13 12:00 KST
const NOW = Date.parse("2026-10-13T03:00:00Z");
const SEOUL_BBOX = "37.4,126.8,37.7,127.2";

function makeApp(now = NOW) {
  return createApp({}, { db: testDb, now: () => now });
}

after(() => testDb.$disconnect());

describe("날짜 계산", () => {
  it("KST 기준 날짜: UTC 15시는 다음 날", () => {
    assert.equal(kstDate(Date.parse("2026-10-13T14:59:00Z")), "2026-10-13");
    assert.equal(kstDate(Date.parse("2026-10-13T15:00:00Z")), "2026-10-14");
    assert.equal(kstDate(NOW, 30), "2026-11-12");
  });

  it("축제 상태: 진행 중 / D-n / 끝남", () => {
    assert.deepEqual(getFestivalInfo("2026-10-10", "2026-10-13", "2026-10-13"), {
      start: "2026-10-10",
      end: "2026-10-13",
      state: "ongoing",
      daysUntilStart: 0,
    });
    assert.equal(getFestivalInfo("2026-10-20", "2026-10-22", "2026-10-13")?.daysUntilStart, 7);
    assert.equal(getFestivalInfo("2026-10-01", "2026-10-12", "2026-10-13")?.state, "ended");
    assert.equal(getFestivalInfo(null, "2026-10-12", "2026-10-13"), null);
  });

  it("bbox 형식 검사", () => {
    assert.deepEqual(parseBbox("37.4,126.8,37.7,127.2"), { swLat: 37.4, swLng: 126.8, neLat: 37.7, neLng: 127.2 });
    assert.equal(parseBbox("37.7,126.8,37.4,127.2"), null); // 남서가 북동보다 위
    assert.equal(parseBbox("37.4,126.8,37.7"), null);
    assert.equal(parseBbox("a,b,c,d"), null);
    assert.equal(parseBbox(undefined), null);
  });
});

describe("GET /places", () => {
  beforeEach(resetPlaces);

  it("범위 안 장소만, 지역 짧은 이름과 함께 돌려줌", async () => {
    const inside = await addPlace({ name: "경복궁", lat: 37.5796, lng: 126.977 });
    await addPlace({ name: "해운대", lat: 35.1587, lng: 129.1604, regionCode: "26" });

    const res = await request(makeApp()).get("/places").query({ bbox: SEOUL_BBOX });
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 1);
    assert.equal(res.body.truncated, false);
    assert.deepEqual(
      res.body.places.map((p: any) => [p.id, p.name, p.regionCode, p.regionName, p.type]),
      [[inside.id, "경복궁", "11", "서울", "attraction"]]
    );
    assert.equal(res.body.places[0].festival, null);
  });

  it("끝난 축제와 30일보다 먼 축제는 빼고, 진행 중·예정 축제는 상태와 함께", async () => {
    await addPlace({ name: "진행 중", lat: 37.5, lng: 127.0, type: "festival", eventStart: "2026-10-10", eventEnd: "2026-10-15" });
    await addPlace({ name: "D-7", lat: 37.51, lng: 127.0, type: "festival", eventStart: "2026-10-20", eventEnd: "2026-10-22" });
    await addPlace({ name: "끝남", lat: 37.52, lng: 127.0, type: "festival", eventStart: "2026-10-01", eventEnd: "2026-10-12" });
    await addPlace({ name: "먼 예정", lat: 37.53, lng: 127.0, type: "festival", eventStart: "2026-11-20", eventEnd: "2026-11-22" });

    const res = await request(makeApp()).get("/places").query({ bbox: SEOUL_BBOX });
    const byName = new Map(res.body.places.map((p: any) => [p.name, p.festival]));
    assert.deepEqual([...byName.keys()].sort(), ["D-7", "진행 중"]);
    assert.equal((byName.get("진행 중") as any).state, "ongoing");
    assert.deepEqual(byName.get("D-7"), { start: "2026-10-20", end: "2026-10-22", state: "upcoming", daysUntilStart: 7 });
  });

  it("type, region 필터", async () => {
    await addPlace({ name: "관광지", lat: 37.5, lng: 127.0 });
    await addPlace({ name: "축제", lat: 37.5, lng: 127.01, type: "festival", eventStart: "2026-10-13", eventEnd: "2026-10-13" });
    await addPlace({ name: "인천", lat: 37.45, lng: 126.85, regionCode: "28" });

    const festivals = await request(makeApp()).get("/places").query({ bbox: SEOUL_BBOX, type: "festival" });
    assert.deepEqual(festivals.body.places.map((p: any) => p.name), ["축제"]);

    const incheon = await request(makeApp()).get("/places").query({ bbox: SEOUL_BBOX, region: "28" });
    assert.deepEqual(incheon.body.places.map((p: any) => p.name), ["인천"]);
  });

  it("상한을 넘으면 잘라서 truncated, 칸마다 고르게 뽑음", async () => {
    // 왼쪽 아래 구석에 10곳, 오른쪽 위 구석에 1곳
    for (let i = 0; i < 10; i++) await addPlace({ name: `몰림${i}`, lat: 37.401 + i * 0.0001, lng: 126.801 });
    await addPlace({ name: "외딴곳", lat: 37.699, lng: 127.199 });

    const res = await request(makeApp()).get("/places").query({ bbox: SEOUL_BBOX, limit: 2 });
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 11);
    assert.equal(res.body.truncated, true);
    assert.equal(res.body.places.length, 2);
    // 구석에 몰린 곳만 두 개가 아니라, 칸마다 하나씩
    assert.ok(res.body.places.some((p: any) => p.name === "외딴곳"));
  });

  it("같은 칸에서는 축제, v2 연결 명소, 사진 있는 곳 순", async () => {
    await addPlace({ name: "사진 없음", lat: 37.5, lng: 127.0, imageUrl: null });
    await addPlace({ name: "사진 있음", lat: 37.5, lng: 127.0, imageUrl: "https://example.com/a.jpg" });
    await addPlace({ name: "v2 연결", lat: 37.5, lng: 127.0, legacyLocationId: 5 });

    const res = await request(makeApp()).get("/places").query({ bbox: SEOUL_BBOX, limit: 2 });
    assert.deepEqual(res.body.places.map((p: any) => p.name), ["v2 연결", "사진 있음"]);
    assert.equal(res.body.places[0].legacyLocationId, 5);
  });

  it("장소 2,000곳이 몰린 화면에서도 300곳만, 화면 전체(네 사분면)에 고르게", async () => {
    // 서울 bbox를 50×40 격자로 채움
    const data = [];
    for (let i = 0; i < 50; i++) {
      for (let j = 0; j < 40; j++) {
        data.push({
          tourapiId: `bulk-${i}-${j}`,
          contentTypeId: 12,
          type: "attraction" as const,
          name: `격자${i}-${j}`,
          lat: 37.4 + (0.3 * (i + 0.5)) / 50,
          lng: 126.8 + (0.4 * (j + 0.5)) / 40,
          regionCode: "11",
          radiusMeter: 200,
          imageUrl: "https://tong.visitkorea.or.kr/a.jpg",
          syncedAt: new Date(),
        });
      }
    }
    await testDb.place.createMany({ data });

    const res = await request(makeApp()).get("/places").query({ bbox: SEOUL_BBOX });
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 2000);
    assert.equal(res.body.truncated, true);
    assert.equal(res.body.places.length, 300);
    const quadrant = (p: any) => `${p.lat < 37.55 ? "S" : "N"}${p.lng < 127.0 ? "W" : "E"}`;
    const counts: Record<string, number> = {};
    for (const p of res.body.places) counts[quadrant(p)] = (counts[quadrant(p)] ?? 0) + 1;
    for (const q of ["SW", "SE", "NW", "NE"]) assert.ok((counts[q] ?? 0) >= 60, `${q}: ${counts[q]}`);
  });

  it("숨긴 장소는 지도 목록과 지역 개수에서 빠지고, 상세로는 hidden: true", async () => {
    await addPlace({ name: "보임", lat: 37.5, lng: 127.0, imageUrl: "https://tong.visitkorea.or.kr/a.jpg" });
    const hidden = await addPlace({ name: "숨김", lat: 37.51, lng: 127.0, hidden: true });
    await addPlace({ name: "숨긴 축제", lat: 37.52, lng: 127.0, type: "festival", eventStart: "2026-10-10", eventEnd: "2026-10-20", hidden: true });

    const list = await request(makeApp()).get("/places").query({ bbox: SEOUL_BBOX });
    assert.deepEqual(list.body.places.map((p: any) => p.name), ["보임"]);
    assert.equal(list.body.places[0].hidden, false);

    const regions = await request(makeApp()).get("/regions");
    const seoul = regions.body.find((r: any) => r.code === "11");
    assert.equal(seoul.placeCount, 1);
    assert.deepEqual(seoul.festivals, { ongoing: 0, upcoming: 0 });

    const detail = await request(makeApp()).get(`/places/${hidden.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.hidden, true);
  });

  it("잘못된 파라미터는 400", async () => {
    const app = makeApp();
    assert.equal((await request(app).get("/places")).status, 400);
    assert.equal((await request(app).get("/places").query({ bbox: "1,2,3" })).status, 400);
    assert.equal((await request(app).get("/places").query({ bbox: SEOUL_BBOX, type: "shop" })).status, 400);
    assert.equal((await request(app).get("/places").query({ bbox: SEOUL_BBOX, region: "서울" })).status, 400);
    assert.equal((await request(app).get("/places").query({ bbox: SEOUL_BBOX, limit: 301 })).status, 400);
  });
});

describe("GET /places/:id", () => {
  beforeEach(resetPlaces);

  it("한 곳을 돌려주고, 없으면 404", async () => {
    const place = await addPlace({ name: "경복궁", lat: 37.5796, lng: 126.977 });
    const ok = await request(makeApp()).get(`/places/${place.id}`);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.name, "경복궁");
    assert.equal(ok.body.radiusMeter, 200);

    assert.equal((await request(makeApp()).get(`/places/${place.id + 100}`)).status, 404);
    assert.equal((await request(makeApp()).get("/places/abc")).status, 400);
  });

  it("끝난 축제도 상세로는 볼 수 있고 상태는 ended", async () => {
    const place = await addPlace({ name: "끝남", lat: 37.5, lng: 127.0, type: "festival", eventStart: "2026-10-01", eventEnd: "2026-10-12" });
    const res = await request(makeApp()).get(`/places/${place.id}`);
    assert.equal(res.body.festival.state, "ended");
  });
});

describe("GET /regions", () => {
  beforeEach(resetPlaces);

  it("시·도 16곳을 순서대로, 장소 수·축제 수·범위와 함께", async () => {
    await addPlace({ name: "A", lat: 37.5, lng: 127.0 });
    await addPlace({ name: "B", lat: 37.6, lng: 126.9 });
    await addPlace({ name: "진행", lat: 37.55, lng: 127.05, type: "festival", eventStart: "2026-10-13", eventEnd: "2026-10-14" });
    await addPlace({ name: "예정", lat: 37.55, lng: 127.05, type: "festival", eventStart: "2026-10-14", eventEnd: "2026-10-14" });
    await addPlace({ name: "끝남", lat: 30, lng: 120, type: "festival", eventStart: "2026-09-01", eventEnd: "2026-09-02" });

    const res = await request(makeApp()).get("/regions");
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 16);
    assert.equal(res.body[0].code, "11");
    assert.equal(res.body[0].shortName, "서울");

    const seoul = res.body[0];
    assert.equal(seoul.placeCount, 4);
    assert.deepEqual(seoul.festivals, { ongoing: 1, upcoming: 1 });
    // 끝난 축제(30,120)는 범위에 넣지 않음
    assert.deepEqual(seoul.bounds, { swLat: 37.5, swLng: 126.9, neLat: 37.6, neLng: 127.05 });

    const busan = res.body.find((r: any) => r.code === "26");
    assert.equal(busan.placeCount, 0);
    assert.equal(busan.bounds, null);
  });
});

describe("DB 없이", () => {
  it("장소 API는 503, v2 API는 그대로", async () => {
    const app = createApp({ databaseUrl: "" });
    assert.equal((await request(app).get("/places").query({ bbox: SEOUL_BBOX })).status, 503);
    assert.equal((await request(app).get("/regions")).status, 503);
    assert.equal((await request(app).get("/locations")).status, 200);
    assert.equal((await request(app).get("/v2/regions")).status, 200);
  });
});
