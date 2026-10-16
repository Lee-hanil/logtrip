import assert from "node:assert/strict";
import { describe, it } from "node:test";
import request from "supertest";
import { createApp } from "../src/app.js";

describe("v2 경로 제거", () => {
  const app = createApp({ corsOrigin: "http://localhost:3000" });

  it("v2 데이터·온체인 체크인·혜택·업로드 경로는 모두 없음 (404)", async () => {
    for (const path of ["/locations", "/v2/regions", "/partners", "/benefits/challenge"]) {
      assert.equal((await request(app).get(path)).status, 404, path);
    }
    assert.equal((await request(app).post("/verify-visit").send({})).status, 404);
    assert.equal((await request(app).post("/upload")).status, 404);
    assert.equal((await request(app).post("/benefits/verify").send({})).status, 404);
  });
});
