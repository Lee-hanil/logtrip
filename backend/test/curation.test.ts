import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import request from "supertest";

import { createApp } from "../src/app.js";
import {
  allocateQuotas,
  applyCuration,
  loadCurationConfig,
  planCuration,
  type CurationCandidate,
  type CurationConfig,
  type Grade,
} from "../src/services/curation.js";
import type { FeaturedRules } from "../src/services/featured.js";
import { regionStats } from "../src/services/badges.js";
import { upsertPlaces, type PlaceFields } from "../src/services/placeSync.js";
import { upsertSigungus } from "../src/services/sigungu.js";
import { addPlace, resetPlaces, resetUsers, testDb } from "./helpers/testDb.js";

const NOW = Date.parse("2026-10-14T03:00:00Z");

after(() => testDb.$disconnect());

function config(overrides: Partial<CurationConfig> = {}, grades: Record<string, Grade> = {}): CurationConfig {
  return {
    target: 100,
    minPerRegion: 30,
    maxSigunguShare: 0.25,
    fillGrades: ["S", "A", "B"],
    defaultGrade: "C",
    grades: new Map(Object.entries(grades)),
    ...overrides,
  };
}

let seq = 0;
function cand(regionCode: string, sigungu: string | null, genre: string, fields: Partial<CurationCandidate> = {}): CurationCandidate {
  seq += 1;
  return { id: seq, tourapiId: `c${seq}`, regionCode, sigungu, genre, hasImage: true, ...fields };
}

describe("시·도별 몫 (allocateQuotas)", () => {
  it("최소 30곳(적으면 전부)을 먼저 주고 나머지는 후보 수 비율, 합은 목표와 같음", () => {
    const quotas = allocateQuotas(
      [
        { regionCode: "A", candidates: 400, must: 0, fillable: 400 },
        { regionCode: "B", candidates: 200, must: 0, fillable: 200 },
        { regionCode: "C", candidates: 16, must: 0, fillable: 16 },
      ],
      { target: 300, minPerRegion: 30 }
    );
    // 30+30+16을 먼저 주고 남은 224를 아직 여유 있는 A·B에 400:200으로 (149.3, 74.7 → 큰 나머지 B에 1)
    assert.deepEqual([quotas.get("A"), quotas.get("B"), quotas.get("C")], [179, 105, 16]);
    assert.equal([...quotas.values()].reduce((a, b) => a + b, 0), 300);
  });

  it("채울 수 있는 수를 넘는 몫은 다른 시·도로 넘기고, 모두 차면 목표보다 적게 끝남", () => {
    const spill = allocateQuotas(
      [
        { regionCode: "A", candidates: 400, must: 0, fillable: 50 },
        { regionCode: "B", candidates: 400, must: 0, fillable: 400 },
      ],
      { target: 300, minPerRegion: 30 }
    );
    assert.deepEqual([spill.get("A"), spill.get("B")], [50, 250]);

    const short = allocateQuotas(
      [
        { regionCode: "A", candidates: 400, must: 0, fillable: 50 },
        { regionCode: "B", candidates: 400, must: 0, fillable: 60 },
      ],
      { target: 300, minPerRegion: 30 }
    );
    assert.deepEqual([short.get("A"), short.get("B")], [50, 60]);
  });

  it("필수 명소가 최소보다 많으면 그 수가 바닥, 채울 등급이 모자라도 최소는 보장", () => {
    const quotas = allocateQuotas(
      [
        { regionCode: "A", candidates: 100, must: 40, fillable: 40 },
        { regionCode: "B", candidates: 100, must: 0, fillable: 5 },
      ],
      { target: 60, minPerRegion: 30 }
    );
    assert.deepEqual([quotas.get("A"), quotas.get("B")], [40, 30]);
  });
});

describe("선별 계획 (planCuration)", () => {
  it("필수 → S → A → B 순, B는 몫이 남을 때만, C는 쓰지 않음", () => {
    const list = [
      ...Array.from({ length: 10 }, (_, i) => cand("11", `g${i % 5}`, "heritage")),
      ...Array.from({ length: 30 }, (_, i) => cand("11", `g${i % 5}`, "nature")),
    ];
    const grades: Record<string, Grade> = {};
    list.slice(0, 5).forEach((c) => (grades[c.tourapiId] = "S"));
    list.slice(5, 15).forEach((c) => (grades[c.tourapiId] = "A"));
    list.slice(15, 35).forEach((c) => (grades[c.tourapiId] = "B"));
    const must = new Set([list[39].tourapiId]); // 등급 C지만 필수
    const plan = planCuration(list, config({ target: 20, minPerRegion: 10 }, grades), must);
    const region = plan.regions[0];
    assert.equal(region.quota, 20);
    assert.equal(region.selected, 20);
    assert.equal(region.must, 1);
    assert.deepEqual(region.byGrade, { S: 5, A: 10, B: 4, C: 0 });
    assert.ok(plan.selected.has(list[39].id), "필수 명소는 C여도 포함");
  });

  it("같은 등급 안에서는 장르를 번갈아 고름", () => {
    const list = [
      ...Array.from({ length: 10 }, () => cand("11", null, "heritage")),
      ...Array.from({ length: 10 }, () => cand("11", null, "nature")),
      ...Array.from({ length: 10 }, () => cand("11", null, "exhibition")),
    ];
    const grades = Object.fromEntries(list.map((c) => [c.tourapiId, "B" as Grade]));
    const plan = planCuration(list, config({ target: 9, minPerRegion: 0 }, grades), new Set());
    const genres = list.filter((c) => plan.selected.has(c.id)).map((c) => c.genre);
    assert.deepEqual(
      ["heritage", "nature", "exhibition"].map((g) => genres.filter((x) => x === g).length),
      [3, 3, 3]
    );
  });

  it("시·군·구 한 곳이 몫의 25%를 넘지 않음 (다른 시·군·구로 채울 수 있으면)", () => {
    const list = [
      ...Array.from({ length: 30 }, () => cand("11", "big", "heritage")),
      ...Array.from({ length: 30 }, (_, i) => cand("11", `s${i % 6}`, "nature")),
    ];
    const grades: Record<string, Grade> = {};
    list.slice(0, 30).forEach((c) => (grades[c.tourapiId] = "S")); // 몰린 시·군·구가 등급도 높음
    list.slice(30).forEach((c) => (grades[c.tourapiId] = "B"));
    const plan = planCuration(list, config({ target: 40, minPerRegion: 0 }, grades), new Set());
    const region = plan.regions[0];
    assert.equal(region.sigunguCap, 10);
    assert.equal(list.filter((c) => c.sigungu === "big" && plan.selected.has(c.id)).length, 10);
    assert.equal(region.selected, 40, "몰린 시·군·구는 10곳만, 나머지 30곳은 다른 시·군·구의 B로");
    assert.equal(region.capRelaxed, 0);
  });

  it("시·군·구가 너무 적어 몫을 못 채우면 상한을 풀고 채움 (몇 곳을 풀었는지 기록)", () => {
    const list = Array.from({ length: 20 }, (_, i) => cand("50", i < 15 ? "jeju" : "seogwipo", "nature"));
    const grades = Object.fromEntries(list.map((c) => [c.tourapiId, "A" as Grade]));
    const plan = planCuration(list, config({ target: 16, minPerRegion: 0 }, grades), new Set());
    const region = plan.regions[0];
    assert.equal(region.selected, 16);
    assert.equal(region.sigunguCap, 4);
    assert.equal(region.capRelaxed, 8);
  });

  it("채울 등급이 모자라면 시·도 최소까지만 C로 채움, 30곳보다 적은 시·도는 전부", () => {
    const small = Array.from({ length: 16 }, () => cand("36110", "x", "heritage"));
    const mid = Array.from({ length: 40 }, (_, i) => cand("30", `d${i % 5}`, "nature"));
    const grades: Record<string, Grade> = {};
    mid.slice(0, 20).forEach((c) => (grades[c.tourapiId] = "B")); // 나머지 20곳은 C
    const plan = planCuration([...small, ...mid], config({ target: 1000, minPerRegion: 30 }, grades), new Set());
    const sejong = plan.regions.find((r) => r.regionCode === "36110")!;
    const daejeon = plan.regions.find((r) => r.regionCode === "30")!;
    assert.deepEqual([sejong.selected, sejong.byGrade.C], [16, 16]);
    assert.deepEqual([daejeon.quota, daejeon.selected, daejeon.byGrade.B, daejeon.byGrade.C], [30, 30, 20, 10]);
  });

  it("설정 파일: 목표 2000, 최소 30, 상한 25%, S→A→B, 등급 파일은 보이는 관광지·문화시설 전부", () => {
    const real = loadCurationConfig();
    assert.deepEqual(
      [real.target, real.minPerRegion, real.maxSigunguShare, real.fillGrades, real.defaultGrade],
      [2000, 30, 0.25, ["S", "A", "B"], "C"]
    );
    assert.ok(real.grades.size > 4000);
    assert.equal(real.grades.get("126508"), "S"); // 경복궁
    assert.equal(real.grades.get("126166"), "S"); // 불국사
  });
});

describe("선별 적용 (DB)", () => {
  const FEATURED: FeaturedRules = { categories: new Set(["HS010100"]), places: new Set(["must1"]) };
  const IMG = "https://tong.visitkorea.or.kr/a.jpg";

  beforeEach(async () => {
    await resetUsers();
    await resetPlaces();
    await upsertSigungus(testDb, [{ regionCode: "50", code: "110", name: "제주시" }]);
  });

  async function seed() {
    const s = await addPlace({ name: "S급", lat: 33.4, lng: 126.5, regionCode: "50", sigunguCode: "110", genre: "heritage", lclsSystm3: "HS010100", imageUrl: IMG, tourapiId: "s1" });
    const b = await addPlace({ name: "B급", lat: 33.4, lng: 126.5, regionCode: "50", sigunguCode: "110", genre: "heritage", lclsSystm3: "HS010100", imageUrl: IMG, tourapiId: "b1" });
    const c = await addPlace({ name: "C급", lat: 33.4, lng: 126.5, regionCode: "50", sigunguCode: "110", genre: "heritage", lclsSystm3: "HS010100", imageUrl: IMG, tourapiId: "c1" });
    const must = await addPlace({ name: "필수", lat: 33.4, lng: 126.5, regionCode: "50", sigunguCode: "110", genre: "nature", lclsSystm3: null, imageUrl: null, tourapiId: "must1" });
    const fest = await addPlace({ name: "축제", lat: 33.4, lng: 126.5, regionCode: "50", type: "festival", eventStart: "2026-10-01", eventEnd: "2026-10-31", genre: "festival" });
    const notFeatured = await addPlace({ name: "기준 밖", lat: 33.4, lng: 126.5, regionCode: "50", lclsSystm3: "XX000000", imageUrl: IMG });
    await testDb.place.update({ where: { id: notFeatured.id }, data: { hidden: true, hiddenReason: "not_featured" } });
    return { s, b, c, must, fest, notFeatured };
  }
  const reason = async (id: number) => (await testDb.place.findUniqueOrThrow({ where: { id } })).hiddenReason;
  const cfg = (target: number) => config({ target, minPerRegion: 0, maxSigunguShare: 1 }, { s1: "S", b1: "B", c1: "C", must1: "C" });

  it("빠진 곳은 not_curated로 숨기고(지우지 않음), 필수 명소는 포함, 축제·다른 사유로 숨긴 곳은 그대로", async () => {
    const p = await seed();
    const result = await applyCuration(testDb, cfg(2), FEATURED);
    assert.deepEqual([...result.plan.selected].sort(), [p.s.id, p.must.id].sort());
    assert.equal(result.hidden, 2);
    assert.deepEqual(
      [await reason(p.s.id), await reason(p.must.id), await reason(p.b.id), await reason(p.c.id), await reason(p.fest.id), await reason(p.notFeatured.id)],
      [null, null, "not_curated", "not_curated", null, "not_featured"]
    );
    assert.equal(await testDb.place.count(), 6);

    // 목표를 늘리면 B가 다시 보이고 C는 그대로 (fillGrades에 C 없음)
    const wider = await applyCuration(testDb, cfg(10), FEATURED);
    assert.equal(wider.shown, 1);
    assert.deepEqual([await reason(p.b.id), await reason(p.c.id)], [null, "not_curated"]);
  });

  it("숨긴 곳은 지도·지역 개수·배지 기준에서 빠지고, 상세는 hidden: true, 받은 도장은 그대로", async () => {
    const p = await seed();
    const user = await testDb.user.create({ data: { provider: "kakao", providerUserId: "k1", nickname: "여행자" } });
    await testDb.stamp.create({ data: { userId: user.id, placeId: p.c.id, kstDate: new Date("2026-10-12T00:00:00Z"), distanceMeter: 5, memo: "" } });
    const before = (await regionStats(testDb, user.id, [])).find((r) => r.code === "50")!;
    assert.deepEqual([before.places, before.stamped], [4, 1]); // 관광지 S·B·C·필수 (축제는 기준에 안 넣음)

    await applyCuration(testDb, cfg(2), FEATURED);

    const app = createApp({}, { db: testDb, now: () => NOW });
    const list = await request(app).get("/places").query({ bbox: "33,126,34,127" });
    assert.deepEqual(list.body.places.map((x: any) => x.name).sort(), ["S급", "축제", "필수"]);
    const counts = await request(app).get("/places/counts");
    assert.equal(counts.body.regions.find((r: any) => r.code === "50").count, 3);
    const regions = await request(app).get("/regions");
    assert.equal(regions.body.find((r: any) => r.code === "50").placeCount, 3);

    // 숨긴 C의 도장은 진행도에 안 셈 (100%를 넘지 않게)
    const after = (await regionStats(testDb, user.id, [])).find((r) => r.code === "50")!;
    assert.deepEqual([after.places, after.stamped], [2, 0]);
    assert.equal(await testDb.stamp.count({ where: { placeId: p.c.id } }), 1);

    const detail = await request(app).get(`/places/${p.c.id}`);
    assert.equal(detail.body.hidden, true);
  });

  it("필수 명소는 not_featured·no_image 숨김보다 우선해서 보임", async () => {
    const p = await seed();
    await testDb.place.update({ where: { id: p.must.id }, data: { hidden: true, hiddenReason: "no_image" } });
    const other = await addPlace({ name: "필수2", lat: 33.4, lng: 126.5, regionCode: "50", lclsSystm3: "XX000000", imageUrl: IMG, tourapiId: "must2" });
    await testDb.place.update({ where: { id: other.id }, data: { hidden: true, hiddenReason: "not_featured" } });
    const featured: FeaturedRules = { categories: FEATURED.categories, places: new Set(["must1", "must2"]) };
    const result = await applyCuration(testDb, cfg(3), featured);
    assert.ok(result.plan.selected.has(p.must.id) && result.plan.selected.has(other.id));
    assert.deepEqual([await reason(p.must.id), await reason(other.id), await reason(p.notFeatured.id)], [null, null, "not_featured"]);
  });

  it("다시 수집해도(upsert) 선별로 숨긴 곳은 숨김을 유지", async () => {
    const p = await seed();
    await applyCuration(testDb, cfg(2), FEATURED);
    const row: PlaceFields = {
      tourapiId: "c1",
      contentTypeId: 12,
      type: "attraction",
      name: "C급(갱신)",
      address: null,
      lat: 33.4,
      lng: 126.5,
      regionCode: "50",
      sigunguCode: "110",
      imageUrl: IMG,
      thumbnailUrl: null,
      imageCopyright: null,
      eventStart: null,
      eventEnd: null,
      tourapiModifiedAt: null,
      lclsSystm1: "HS",
      lclsSystm2: "HS01",
      lclsSystm3: "HS010100",
    };
    await upsertPlaces(testDb, [row], new Date(NOW), FEATURED);
    const after = await testDb.place.findUniqueOrThrow({ where: { id: p.c.id } });
    assert.deepEqual([after.name, after.hidden, after.hiddenReason], ["C급(갱신)", true, "not_curated"]);
  });
});
