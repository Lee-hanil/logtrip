import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import request from "supertest";
import { privateKeyToAccount } from "viem/accounts";
import { createApp } from "../src/app.js";

// Hardhat 기본 테스트 계정 #1, #2의 개인키 (테스트용)
const USER = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"
);
const OTHER = privateKeyToAccount(
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a"
);
const PARTNER_ID = "chodang-sundubu"; // locationId 1 (경포해변)
const START = Date.parse("2026-10-06T03:00:00Z"); // KST 12:00

describe("제휴업체 혜택 검증 API", () => {
  let clock: number;
  let visited: boolean;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    clock = START;
    visited = true;
    app = createApp(
      { contractAddress: "0x5cc7312f0a38422A93240D35f31b200066b92771", chainId: 11155111 },
      {
        now: () => clock,
        hasVisited: async () => visited,
      }
    );
  });

  async function getChallenge(address = USER.address, partnerId = PARTNER_ID) {
    const res = await request(app)
      .get("/benefits/challenge")
      .query({ address, partnerId });
    assert.equal(res.status, 200);
    return res.body as { message: string; nonce: string; expiresAt: number };
  }

  async function signAndVerify(signer = USER, address = USER.address) {
    const { message } = await getChallenge(address);
    const signature = await signer.signMessage({ message });
    return request(app)
      .post("/benefits/verify")
      .send({ address, partnerId: PARTNER_ID, signature });
  }

  it("GET /partners - 제휴업체 11곳과 연결된 명소 이름을 반환", async () => {
    const res = await request(app).get("/partners");
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 11);
    for (const p of res.body) {
      assert.equal(typeof p.locationName, "string");
    }
    const partner = res.body.find((p: any) => p.id === PARTNER_ID);
    assert.equal(partner.locationId, 1);
    assert.equal(partner.locationName, "경포해변");
    assert.ok(partner.benefit);
  });

  it("GET /benefits/challenge - nonce와 5분 만료가 담긴 메시지 발급", async () => {
    const body = await getChallenge();
    assert.match(body.nonce, /^[0-9a-f]{32}$/);
    assert.equal(body.expiresAt, START + 5 * 60 * 1000);
    assert.ok(body.message.includes(body.nonce));
    assert.ok(body.message.includes(USER.address));
  });

  it("GET /benefits/challenge - 잘못된 주소 400, 없는 업체 404", async () => {
    const res1 = await request(app)
      .get("/benefits/challenge")
      .query({ address: "invalid", partnerId: PARTNER_ID });
    assert.equal(res1.status, 400);

    const res2 = await request(app)
      .get("/benefits/challenge")
      .query({ address: USER.address, partnerId: "no-such-partner" });
    assert.equal(res2.status, 404);
  });

  it("POST /benefits/verify - 서명 일치 + 방문 기록 있음이면 승인", async () => {
    const res = await signAndVerify();
    assert.equal(res.status, 200);
    assert.equal(res.body.approved, true);
    assert.match(res.body.code, /^\d{6}$/);
    assert.equal(res.body.expiresAt, START + 10 * 60 * 1000);
    assert.equal(res.body.partner.id, PARTNER_ID);
  });

  it("POST /benefits/verify - 다른 지갑이 서명하면 SIGNATURE_MISMATCH", async () => {
    const res = await signAndVerify(OTHER, USER.address);
    assert.equal(res.status, 401);
    assert.equal(res.body.approved, false);
    assert.equal(res.body.reason, "SIGNATURE_MISMATCH");
  });

  it("POST /benefits/verify - 5분이 지나면 EXPIRED", async () => {
    const { message } = await getChallenge();
    const signature = await USER.signMessage({ message });
    clock += 5 * 60 * 1000 + 1;

    const res = await request(app)
      .post("/benefits/verify")
      .send({ address: USER.address, partnerId: PARTNER_ID, signature });
    assert.equal(res.status, 410);
    assert.equal(res.body.reason, "EXPIRED");
  });

  it("POST /benefits/verify - 같은 서명을 다시 보내면 NONCE_USED", async () => {
    const { message } = await getChallenge();
    const signature = await USER.signMessage({ message });
    const body = { address: USER.address, partnerId: PARTNER_ID, signature };

    const first = await request(app).post("/benefits/verify").send(body);
    assert.equal(first.status, 200);

    const second = await request(app).post("/benefits/verify").send(body);
    assert.equal(second.status, 409);
    assert.equal(second.body.reason, "NONCE_USED");
  });

  it("POST /benefits/verify - 방문 기록이 없으면 NOT_VISITED", async () => {
    visited = false;
    const res = await signAndVerify();
    assert.equal(res.status, 403);
    assert.equal(res.body.reason, "NOT_VISITED");
    assert.equal(res.body.locationId, 1);
  });

  it("POST /benefits/verify - 같은 지갑·업체는 하루 1회, 다음 날(KST) 다시 가능", async () => {
    const first = await signAndVerify();
    assert.equal(first.status, 200);

    clock += 60 * 60 * 1000; // 같은 날 1시간 뒤
    const second = await signAndVerify();
    assert.equal(second.status, 429);
    assert.equal(second.body.reason, "DAILY_LIMIT");

    clock = Date.parse("2026-10-06T15:00:00Z"); // KST 10월 7일 00:00
    const nextDay = await signAndVerify();
    assert.equal(nextDay.status, 200);
    assert.equal(nextDay.body.approved, true);
  });

  it("POST /benefits/verify - 발급된 메시지가 없으면 CHALLENGE_NOT_FOUND", async () => {
    const signature = await USER.signMessage({ message: "아무 메시지" });
    const res = await request(app)
      .post("/benefits/verify")
      .send({ address: USER.address, partnerId: PARTNER_ID, signature });
    assert.equal(res.status, 404);
    assert.equal(res.body.reason, "CHALLENGE_NOT_FOUND");
  });

  it("POST /benefits/verify - RPC 조회 실패 시 CHAIN_UNAVAILABLE", async () => {
    const failingApp = createApp(
      {},
      {
        now: () => clock,
        hasVisited: async () => {
          throw new Error("rpc down");
        },
      }
    );
    const { body } = await request(failingApp)
      .get("/benefits/challenge")
      .query({ address: USER.address, partnerId: PARTNER_ID });
    const signature = await USER.signMessage({ message: body.message });
    const res = await request(failingApp)
      .post("/benefits/verify")
      .send({ address: USER.address, partnerId: PARTNER_ID, signature });
    assert.equal(res.status, 502);
    assert.equal(res.body.reason, "CHAIN_UNAVAILABLE");
  });
});
