import assert from "node:assert/strict";
import { describe, it } from "node:test";
import request from "supertest";
import { createApp } from "../src/app.js";
import type { UploadToIpfsFn } from "../src/services/ipfs.js";

const FAKE_CID = "bafkreidvbhs33ighmljlvr7zbv2ywwzcmp5adtf4kqvlly67cy56bdtmve";
const FAKE_JWT = "test-jwt-should-never-leak";

// 매직 바이트만 맞춘 최소 이미지 버퍼
const JPEG_BYTES = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64),
]);
const GIF_BYTES = Buffer.concat([Buffer.from("GIF89a", "ascii"), Buffer.alloc(64)]);

function createMockUploader(impl?: UploadToIpfsFn) {
  const calls: Parameters<UploadToIpfsFn>[0][] = [];
  const upload: UploadToIpfsFn = async (input) => {
    calls.push(input);
    return impl ? impl(input) : { cid: FAKE_CID };
  };
  return { upload, calls };
}

function buildApp(uploadToIpfs: UploadToIpfsFn, limit = 100) {
  return createApp(
    {
      pinataJwt: FAKE_JWT,
      pinataGateway: "example.mypinata.cloud",
      uploadRateLimit: { windowMs: 60 * 1000, limit },
    },
    { uploadToIpfs }
  );
}

describe("POST /upload", () => {
  it("jpeg 업로드 성공 시 { cid }만 응답", async () => {
    const mock = createMockUploader();
    const res = await request(buildApp(mock.upload))
      .post("/upload")
      .attach("photo", JPEG_BYTES, { filename: "a.jpg", contentType: "image/jpeg" });

    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { cid: FAKE_CID });
    assert.equal(mock.calls.length, 1);
    assert.equal(mock.calls[0].mimeType, "image/jpeg");
    assert.ok(!res.text.includes(FAKE_JWT));
  });

  it("png도 허용", async () => {
    const mock = createMockUploader();
    const res = await request(buildApp(mock.upload))
      .post("/upload")
      .attach("photo", PNG_BYTES, { filename: "a.png", contentType: "image/png" });

    assert.equal(res.status, 200);
    assert.equal(res.body.cid, FAKE_CID);
  });

  it("5MB 초과 시 413, Pinata 호출 안 함", async () => {
    const mock = createMockUploader();
    const oversized = Buffer.concat([JPEG_BYTES, Buffer.alloc(5 * 1024 * 1024)]);
    const res = await request(buildApp(mock.upload))
      .post("/upload")
      .attach("photo", oversized, { filename: "big.jpg", contentType: "image/jpeg" });

    assert.equal(res.status, 413);
    assert.match(res.body.error, /5MB/);
    assert.equal(mock.calls.length, 0);
  });

  it("허용하지 않는 형식(gif)은 400", async () => {
    const mock = createMockUploader();
    const res = await request(buildApp(mock.upload))
      .post("/upload")
      .attach("photo", GIF_BYTES, { filename: "a.gif", contentType: "image/gif" });

    assert.equal(res.status, 400);
    assert.match(res.body.error, /JPG, PNG, WEBP/);
    assert.equal(mock.calls.length, 0);
  });

  it("MIME은 jpeg인데 내용이 이미지가 아니면 400", async () => {
    const mock = createMockUploader();
    const res = await request(buildApp(mock.upload))
      .post("/upload")
      .attach("photo", Buffer.from("not an image"), { filename: "a.jpg", contentType: "image/jpeg" });

    assert.equal(res.status, 400);
    assert.equal(mock.calls.length, 0);
  });

  it("파일 없이 요청하면 400", async () => {
    const mock = createMockUploader();
    const res = await request(buildApp(mock.upload)).post("/upload").field("memo", "hi");

    assert.equal(res.status, 400);
    assert.equal(mock.calls.length, 0);
  });

  it("Pinata 실패 시 502, 응답에 JWT 미포함", async () => {
    const mock = createMockUploader(async () => {
      throw new Error(`upstream failed (Bearer ${FAKE_JWT})`);
    });
    const logged: string[] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => logged.push(args.map(String).join(" "));
    let res;
    try {
      res = await request(buildApp(mock.upload))
        .post("/upload")
        .attach("photo", JPEG_BYTES, { filename: "a.jpg", contentType: "image/jpeg" });
    } finally {
      console.error = originalError;
    }

    assert.equal(res.status, 502);
    assert.ok(!res.text.includes(FAKE_JWT));
    assert.ok(logged.length > 0);
    assert.ok(logged.every((line) => !line.includes(FAKE_JWT)));
  });

  it("업로드 전용 rate limit 초과 시 429", async () => {
    const mock = createMockUploader();
    const app = buildApp(mock.upload, 2);

    for (let i = 0; i < 2; i++) {
      const ok = await request(app)
        .post("/upload")
        .attach("photo", JPEG_BYTES, { filename: "a.jpg", contentType: "image/jpeg" });
      assert.equal(ok.status, 200);
    }

    const limited = await request(app)
      .post("/upload")
      .attach("photo", JPEG_BYTES, { filename: "a.jpg", contentType: "image/jpeg" });
    assert.equal(limited.status, 429);
    assert.match(limited.body.error, /업로드 횟수/);
    assert.equal(mock.calls.length, 2);

    // 업로드 제한은 다른 엔드포인트에 영향 없음
    const locations = await request(app).get("/locations");
    assert.equal(locations.status, 200);
  });
});
