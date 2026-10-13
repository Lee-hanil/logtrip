import assert from "node:assert/strict";
import { describe, it } from "node:test";
import request from "supertest";
import { createApp } from "../src/app.js";

describe("v2 데이터 API (7단계에서 제거)", () => {
  const app = createApp({ corsOrigin: "http://localhost:3000" });

  it("GET /locations - 전국 명소 목록을 region과 함께 반환해야 함", async () => {
    const res = await request(app).get("/locations");

    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body));
    assert.equal(res.body.length, 44);
    for (const loc of res.body) {
      assert.equal(typeof loc.region, "string");
    }

    // 첫 번째 장소(경포해변) 필드 검증
    const gyeongpo = res.body.find((l: any) => l.id === 1);
    assert.ok(gyeongpo);
    assert.equal(gyeongpo.name, "경포해변");
    assert.equal(gyeongpo.region, "강원");
    assert.equal(gyeongpo.radiusMeter, 100);
    assert.equal(typeof gyeongpo.lat, "number");
    assert.equal(typeof gyeongpo.lng, "number");
  });

  it("GET /v2/regions - 지역 순서, 온체인 regionId, 명소 수, 지도 좌표를 반환해야 함", async () => {
    const res = await request(app).get("/v2/regions");

    assert.equal(res.status, 200);
    assert.deepEqual(
      res.body.map((r: any) => r.name),
      ["강원", "서울", "경기·인천", "충청", "전주", "전남", "경주", "대구", "부산", "경남", "제주"]
    );
    // regionId는 등록 스크립트와 같이 regions.json 순서 + 1 (강원=1 … 제주=11)
    assert.deepEqual(
      res.body.map((r: any) => r.regionId),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
    );
    for (const region of res.body) {
      assert.equal(region.locationCount, 4);
    }
    const total = res.body.reduce((sum: number, r: any) => sum + r.locationCount, 0);
    assert.equal(total, 44);
    for (const region of res.body) {
      assert.equal(typeof region.center.lat, "number");
      assert.equal(typeof region.center.lng, "number");
      assert.ok(Number.isInteger(region.level) && region.level >= 1 && region.level <= 14);
    }
  });

  it("v2 온체인 체크인·혜택·업로드 경로는 없음 (404)", async () => {
    assert.equal((await request(app).post("/verify-visit").send({})).status, 404);
    assert.equal((await request(app).post("/upload")).status, 404);
    assert.equal((await request(app).get("/benefits/challenge")).status, 404);
    assert.equal((await request(app).post("/benefits/verify").send({})).status, 404);
  });
});
