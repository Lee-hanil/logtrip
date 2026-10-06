import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadData } from "../src/data.js";

// 온체인 locationId와 연결된 기존 명소: 값이 바뀌면 기존 도장이 어긋남
const GYEONGPO = { id: 1, name: "경포해변", lat: 37.8055, lng: 128.9078, radiusMeter: 100 };

// 강원 개편 때 목록에서 뺀 옛 강릉 명소. 기존 도장이 다른 명소로 보이지 않게 id를 재사용하지 않음
const RETIRED_IDS = [2, 3, 4, 5, 6, 7];

// 강원 개편 때 추가한 명소 (지역 순서상 강원이지만 id는 기존 최대값 뒤)
const GANGWON_ADDED_IDS = [48, 49, 50];

describe("data 파일 무결성", () => {
  const { locations, regions, partners } = loadData();
  const regionNames = regions.map((r) => r.name);

  it("명소 id가 중복되지 않음", () => {
    const ids = locations.map((l) => l.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  it("모든 명소에 유효한 region, 좌표, 반경이 있음", () => {
    for (const loc of locations) {
      assert.ok(regionNames.includes(loc.region), `id ${loc.id}: region "${loc.region}"`);
      assert.ok(loc.lat >= 33 && loc.lat <= 39, `id ${loc.id}: lat ${loc.lat}`);
      assert.ok(loc.lng >= 124 && loc.lng <= 132, `id ${loc.id}: lng ${loc.lng}`);
      assert.ok(Number.isFinite(loc.radiusMeter) && loc.radiusMeter > 0, `id ${loc.id}: radius`);
      assert.ok(loc.name && loc.description, `id ${loc.id}: name/description`);
    }
  });

  it("경포해변(1)의 이름, 좌표, 반경이 그대로이고 region은 강원", () => {
    const loc = locations.find((l) => l.id === GYEONGPO.id);
    assert.ok(loc, "id 1 없음");
    assert.deepEqual(
      { id: loc.id, name: loc.name, lat: loc.lat, lng: loc.lng, radiusMeter: loc.radiusMeter },
      GYEONGPO
    );
    assert.equal(loc.region, "강원");
  });

  it("뺀 옛 강릉 명소 id(2~7)는 재사용하지 않음", () => {
    for (const id of RETIRED_IDS) {
      assert.ok(!locations.some((l) => l.id === id), `id ${id}가 다시 쓰임`);
    }
  });

  it("강원은 1 + 추가 명소 3곳, 나머지 지역은 8부터 지역별 4곳씩 연속 번호", () => {
    assert.deepEqual(
      locations.filter((l) => l.region === "강원").map((l) => l.id),
      [GYEONGPO.id, ...GANGWON_ADDED_IDS]
    );

    const rest = locations.filter((l) => l.region !== "강원");
    assert.deepEqual(
      rest.map((l) => l.id),
      rest.map((_, i) => 8 + i)
    );
    // regions.json 순서(강원 제외)대로 4개 단위
    regionNames.slice(1).forEach((name, i) => {
      assert.deepEqual(
        rest.slice(i * 4, i * 4 + 4).map((l) => l.region),
        [name, name, name, name]
      );
    });
    assert.equal(rest.length, (regionNames.length - 1) * 4);
  });

  it("새 명소 반경은 100~300m", () => {
    for (const loc of locations.filter((l) => l.id !== GYEONGPO.id)) {
      assert.ok(loc.radiusMeter >= 100 && loc.radiusMeter <= 300, `id ${loc.id}: ${loc.radiusMeter}`);
    }
  });

  it("regions 이름이 중복되지 않고 모든 지역에 명소가 있음", () => {
    assert.equal(new Set(regionNames).size, regionNames.length);
    for (const name of regionNames) {
      assert.ok(locations.some((l) => l.region === name), `${name}에 명소 없음`);
    }
  });

  it("partners의 id가 중복되지 않고 locationId가 모두 유효함", () => {
    const ids = partners.map((p) => p.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const partner of partners) {
      assert.ok(locations.some((l) => l.id === partner.locationId), `${partner.id}: ${partner.locationId}`);
    }
  });

  it("모든 지역에 제휴업체가 1곳 이상 있음", () => {
    for (const name of regionNames) {
      const has = partners.some(
        (p) => locations.find((l) => l.id === p.locationId)?.region === name
      );
      assert.ok(has, `${name}에 제휴업체 없음`);
    }
  });
});
