import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadData } from "../src/data.js";

// 온체인 locationId와 연결된 기존 명소: 값이 바뀌면 기존 도장이 어긋남
const ORIGINAL_LOCATIONS = [
  { id: 1, name: "경포해변", lat: 37.8055, lng: 128.9078, radiusMeter: 100 },
  { id: 2, name: "안목해변 커피거리", lat: 37.7718, lng: 128.9482, radiusMeter: 100 },
  { id: 3, name: "정동진역", lat: 37.6918, lng: 129.0325, radiusMeter: 100 },
  { id: 4, name: "오죽헌", lat: 37.7792, lng: 128.8797, radiusMeter: 100 },
  { id: 5, name: "강릉 선교장", lat: 37.7865, lng: 128.8872, radiusMeter: 100 },
  { id: 6, name: "하슬라아트월드", lat: 37.7081, lng: 129.0116, radiusMeter: 100 },
  { id: 7, name: "강릉 중앙시장", lat: 37.754, lng: 128.8988, radiusMeter: 100 },
];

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

  it("기존 명소(1~7)의 이름, 좌표, 반경이 그대로이고 region은 강릉", () => {
    for (const original of ORIGINAL_LOCATIONS) {
      const loc = locations.find((l) => l.id === original.id);
      assert.ok(loc, `id ${original.id} 없음`);
      assert.deepEqual(
        { id: loc.id, name: loc.name, lat: loc.lat, lng: loc.lng, radiusMeter: loc.radiusMeter },
        original
      );
      assert.equal(loc.region, "강릉");
    }
  });

  it("새 명소는 기존 최대 id 뒤로 지역별 4곳씩 연속 번호", () => {
    const added = locations.filter((l) => l.id > ORIGINAL_LOCATIONS.length);
    assert.deepEqual(
      added.map((l) => l.id),
      added.map((_, i) => ORIGINAL_LOCATIONS.length + 1 + i)
    );
    // regions.json 순서(강릉 제외)대로 4개 단위
    regionNames.slice(1).forEach((name, i) => {
      assert.deepEqual(
        added.slice(i * 4, i * 4 + 4).map((l) => l.region),
        [name, name, name, name]
      );
    });
    assert.equal(added.length, (regionNames.length - 1) * 4);
  });

  it("새 명소 반경은 100~300m", () => {
    for (const loc of locations.filter((l) => l.id > ORIGINAL_LOCATIONS.length)) {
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
