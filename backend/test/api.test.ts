import assert from "node:assert/strict";
import { describe, it } from "node:test";
import request from "supertest";
import { createApp } from "../src/app.js";

// Hardhat 기본 테스트 계정 #0의 개인키 (테스트용)
const TEST_SIGNER_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const TEST_CONTRACT = "0x5cc7312f0a38422A93240D35f31b200066b92771";
const TEST_USER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

describe("GPS Verification Backend API", () => {
  const app = createApp({
    signerPrivateKey: TEST_SIGNER_KEY,
    contractAddress: TEST_CONTRACT,
    chainId: 11155111,
    corsOrigin: "http://localhost:3000",
  });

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

  it("POST /verify-visit - 반경 100m 이내인 경우 서명 발급 성공 (200)", async () => {
    // 경포해변: 37.8055, 128.9078
    // 약 20m 떨어진 인근 좌표: 37.8056, 128.9079
    const res = await request(app).post("/verify-visit").send({
      userAddress: TEST_USER,
      locationId: 1,
      lat: 37.8056,
      lng: 128.9079,
    });

    assert.equal(res.status, 200);
    assert.ok(res.body.signature);
    assert.ok(res.body.nonce);
    assert.ok(res.body.deadline);
    assert.match(res.body.signature, /^0x[0-9a-fA-F]{130}$/);
    assert.ok(res.body.deadline > Math.floor(Date.now() / 1000));
  });

  it("POST /verify-visit - 반경 100m 초과(원거리)인 경우 403 Forbidden 반환", async () => {
    // 서울역 좌표 (경포해변에서 150km 이상 떨어짐)
    const res = await request(app).post("/verify-visit").send({
      userAddress: TEST_USER,
      locationId: 1,
      lat: 37.5559,
      lng: 126.9723,
    });

    assert.equal(res.status, 403);
    assert.ok(res.body.error);
    assert.ok(res.body.distanceMeters > 100);
  });

  it("POST /verify-visit - 잘못된 주소 또는 좌표 입력 시 400 Bad Request", async () => {
    // 잘못된 주소
    const res1 = await request(app).post("/verify-visit").send({
      userAddress: "invalid-address",
      locationId: 1,
      lat: 37.8055,
      lng: 128.9078,
    });
    assert.equal(res1.status, 400);

    // 좌표 누락
    const res2 = await request(app).post("/verify-visit").send({
      userAddress: TEST_USER,
      locationId: 1,
    });
    assert.equal(res2.status, 400);

    // 존재하지 않는 locationId
    const res3 = await request(app).post("/verify-visit").send({
      userAddress: TEST_USER,
      locationId: 9999,
      lat: 37.8055,
      lng: 128.9078,
    });
    assert.equal(res3.status, 404);
  });
});
