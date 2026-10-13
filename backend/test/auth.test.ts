import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, beforeEach, describe, it } from "node:test";
import request from "supertest";
import { privateKeyToAccount } from "viem/accounts";

import { createApp } from "../src/app.js";
import { decideRole, parseAdminEmails } from "../src/services/auth.js";
import type { OAuthProfile, OAuthProvider } from "../src/services/oauth.js";
import { decryptPrivateKey } from "../src/services/wallet.js";
import { resetUsers, testDb } from "./helpers/testDb.js";

const MASTER = crypto.randomBytes(32);
const MASTER_B64 = MASTER.toString("base64");
const FRONTEND = "http://localhost:3000";
const NOW = Date.parse("2026-10-13T03:00:00Z");

after(() => testDb.$disconnect());

// 가짜 제공자: 다음 로그인에 돌려줄 프로필을 바꿀 수 있음
function fakeProvider(name: string) {
  const state = { profile: null as OAuthProfile | null, fail: false };
  const provider: OAuthProvider = {
    async authorizationUrl({ state: s, codeChallenge }) {
      assert.ok(codeChallenge.length > 20);
      return `https://${name}.example/authorize?state=${s}`;
    },
    async exchange({ callbackUrl, checks }) {
      assert.equal(callbackUrl.searchParams.get("state"), checks.state);
      if (state.fail) throw new Error("token endpoint down");
      return state.profile!;
    },
  };
  return { provider, state };
}

function setup({ masterKey = MASTER_B64, adminEmails = "boss@example.com", now = () => NOW } = {}) {
  const kakao = fakeProvider("kakao");
  const google = fakeProvider("google");
  const app = createApp(
    { walletMasterKey: masterKey, adminEmails, frontendUrl: FRONTEND, backendUrl: "http://localhost:4000" },
    { db: testDb, now, oauthProviders: { kakao: kakao.provider, google: google.provider } }
  );
  return { app, kakao, google };
}

const kakaoProfile = (id = "k1"): OAuthProfile => ({ providerUserId: id, nickname: "카카오여행자", email: null, emailVerified: false });
const googleProfile = (email: string, verified = true, id = "g1"): OAuthProfile => ({
  providerUserId: id,
  nickname: "구글여행자",
  email,
  emailVerified: verified,
});

// start → callback까지 거쳐 세션 쿠키를 가진 agent
async function login(app: ReturnType<typeof setup>["app"], provider: "kakao" | "google") {
  const agent = request.agent(app);
  const start = await agent.get(`/auth/${provider}/start`);
  assert.equal(start.status, 302);
  const state = new URL(start.headers.location).searchParams.get("state");
  const callback = await agent.get(`/auth/${provider}/callback?code=abc&state=${state}`);
  return { agent, callback };
}

function assertNoSecrets(body: unknown, secrets: string[]) {
  const text = JSON.stringify(body);
  assert.ok(!text.includes("encryptedKey"), "encryptedKey 필드가 응답에 있음");
  for (const secret of secrets) assert.ok(!text.includes(secret), "비밀 값이 응답에 섞임");
}

describe("역할 판정", () => {
  const admins = parseAdminEmails(" Boss@Example.com , ops@example.com ");
  it("ADMIN_EMAILS는 소문자 집합", () => {
    assert.deepEqual([...admins].sort(), ["boss@example.com", "ops@example.com"]);
  });
  it("구글 + 인증된 이메일 + 목록에 있을 때만 admin", () => {
    assert.equal(decideRole({ provider: "google", profile: googleProfile("boss@example.com"), adminEmails: admins, merchantApproved: false }), "admin");
    assert.equal(decideRole({ provider: "google", profile: googleProfile("boss@example.com", false), adminEmails: admins, merchantApproved: false }), "traveler");
    assert.equal(decideRole({ provider: "google", profile: googleProfile("x@example.com"), adminEmails: admins, merchantApproved: false }), "traveler");
    // 카카오는 이메일이 있어도 admin이 아님
    assert.equal(
      decideRole({ provider: "kakao", profile: { ...kakaoProfile(), email: "boss@example.com", emailVerified: true }, adminEmails: admins, merchantApproved: false }),
      "traveler"
    );
    assert.equal(decideRole({ provider: "kakao", profile: kakaoProfile(), adminEmails: admins, merchantApproved: true }), "merchant");
  });
});

describe("로그인", () => {
  beforeEach(resetUsers);

  it("첫 로그인: 사용자·지갑 생성, httpOnly 세션 쿠키, 프론트로 이동", async () => {
    const { app, kakao } = setup();
    kakao.state.profile = kakaoProfile();
    const { agent, callback } = await login(app, "kakao");
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.location, `${FRONTEND}/`);
    const sessionCookie = (callback.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("lt_session="));
    assert.ok(sessionCookie);
    assert.match(sessionCookie, /HttpOnly/);
    assert.match(sessionCookie, /SameSite=Lax/);

    const user = await testDb.user.findFirstOrThrow();
    assert.equal(user.provider, "kakao");
    assert.equal(user.email, null);
    assert.equal(user.role, "traveler");
    assert.match(user.walletAddress ?? "", /^0x[0-9a-fA-F]{40}$/);
    // 저장된 암호문을 마스터 키로 풀면 그 주소의 키
    const privateKey = decryptPrivateKey(user.encryptedKey!, user.walletAddress!, MASTER);
    assert.equal(privateKeyToAccount(privateKey).address, user.walletAddress);

    // DB에는 세션 토큰 원문이 아니라 해시만
    const token = sessionCookie.split(";")[0].split("=")[1];
    const session = await testDb.session.findFirstOrThrow();
    assert.notEqual(session.tokenHash, token);

    const me = await agent.get("/auth/me");
    assert.equal(me.status, 200);
    assert.deepEqual(Object.keys(me.body.user).sort(), ["email", "id", "merchant", "nickname", "provider", "role", "walletAddress"]);
    assert.equal(me.body.user.nickname, "카카오여행자");
    assertNoSecrets(me.body, [user.encryptedKey!, privateKey.slice(2), MASTER_B64, token]);
  });

  it("다시 로그인해도 지갑은 그대로, 닉네임은 갱신", async () => {
    const { app, kakao } = setup();
    kakao.state.profile = kakaoProfile();
    await login(app, "kakao");
    const first = await testDb.user.findFirstOrThrow();
    kakao.state.profile = { ...kakaoProfile(), nickname: "새닉네임" };
    await login(app, "kakao");
    const second = await testDb.user.findFirstOrThrow();
    assert.equal(await testDb.user.count(), 1);
    assert.equal(second.walletAddress, first.walletAddress);
    assert.equal(second.encryptedKey, first.encryptedKey);
    assert.equal(second.nickname, "새닉네임");
  });

  it("카카오와 구글은 같은 사람이어도 다른 계정", async () => {
    const { app, kakao, google } = setup();
    kakao.state.profile = kakaoProfile("same");
    google.state.profile = googleProfile("a@example.com", true, "same");
    await login(app, "kakao");
    await login(app, "google");
    assert.equal(await testDb.user.count(), 2);
  });

  it("admin: 구글 인증 이메일이 목록에 있으면 admin, 목록에서 빠지면 다음 로그인에 traveler", async () => {
    const first = setup();
    first.google.state.profile = googleProfile("BOSS@example.com".toLowerCase());
    const { agent } = await login(first.app, "google");
    assert.equal((await agent.get("/auth/me")).body.user.role, "admin");

    const second = setup({ adminEmails: "" });
    second.google.state.profile = googleProfile("boss@example.com");
    const again = await login(second.app, "google");
    assert.equal((await again.agent.get("/auth/me")).body.user.role, "traveler");
  });

  it("state가 다르거나 로그인 쿠키가 없으면 세션 없이 /login?error=expired", async () => {
    const { app, google } = setup();
    google.state.profile = googleProfile("a@example.com");
    const agent = request.agent(app);
    await agent.get("/auth/google/start");
    const bad = await agent.get("/auth/google/callback?code=abc&state=wrong");
    assert.equal(bad.headers.location, `${FRONTEND}/login?error=expired`);
    const noCookie = await request(app).get("/auth/google/callback?code=abc&state=x");
    assert.equal(noCookie.headers.location, `${FRONTEND}/login?error=expired`);
    assert.equal(await testDb.user.count(), 0);
  });

  it("동의 취소는 cancelled, 토큰 교환 실패는 failed", async () => {
    const { app, google } = setup();
    const agent = request.agent(app);
    const start = await agent.get("/auth/google/start");
    const state = new URL(start.headers.location).searchParams.get("state");
    const cancelled = await agent.get(`/auth/google/callback?error=access_denied&state=${state}`);
    assert.equal(cancelled.headers.location, `${FRONTEND}/login?error=cancelled`);

    google.state.fail = true;
    const { callback } = await login(app, "google");
    assert.equal(callback.headers.location, `${FRONTEND}/login?error=failed`);
    assert.equal(await testDb.session.count(), 0);
  });

  it("쓸 수 있는 로그인 방법: 제공자가 설정된 것만, 마스터 키가 없으면 없음", async () => {
    assert.deepEqual((await request(setup().app).get("/auth/providers")).body.providers, ["kakao", "google"]);
    const onlyGoogle = createApp(
      { walletMasterKey: MASTER_B64 },
      { db: testDb, oauthProviders: { google: fakeProvider("google").provider } }
    );
    assert.deepEqual((await request(onlyGoogle).get("/auth/providers")).body.providers, ["google"]);
    assert.deepEqual((await request(setup({ masterKey: "" }).app).get("/auth/providers")).body.providers, []);
  });

  it("WALLET_MASTER_KEY가 없거나 틀리면 로그인을 시작하지 않음", async () => {
    for (const masterKey of ["", "short"]) {
      const { app } = setup({ masterKey });
      const res = await request(app).get("/auth/kakao/start");
      assert.equal(res.headers.location, `${FRONTEND}/login?error=unavailable`);
    }
    assert.equal((await request(setup().app).get("/auth/naver/start")).status, 404);
  });

  it("로그아웃: JSON만 받고, 세션을 지워 다음 요청은 비로그인", async () => {
    const { app, kakao } = setup();
    kakao.state.profile = kakaoProfile();
    const { agent } = await login(app, "kakao");
    assert.equal((await agent.post("/auth/logout").type("form").send("x=1")).status, 415);
    const out = await agent.post("/auth/logout").send({});
    assert.equal(out.status, 200);
    assert.equal(await testDb.session.count(), 0);
    assert.equal((await agent.get("/auth/me")).body.user, null);
  });

  it("만료된 세션은 비로그인", async () => {
    let now = NOW;
    const { app, kakao } = setup({ now: () => now });
    kakao.state.profile = kakaoProfile();
    const { agent } = await login(app, "kakao");
    now += 31 * 24 * 60 * 60 * 1000;
    assert.equal((await agent.get("/auth/me")).body.user, null);
    assert.equal((await agent.get("/merchants/me")).status, 401);
  });
});

describe("권한 (requireRole)", () => {
  beforeEach(resetUsers);

  it("/admin/merchants: 비로그인 401, traveler 403, admin 200", async () => {
    const { app, kakao, google } = setup();
    assert.equal((await request(app).get("/admin/merchants")).status, 401);

    kakao.state.profile = kakaoProfile();
    const traveler = await login(app, "kakao");
    const forbidden = await traveler.agent.get("/admin/merchants");
    assert.equal(forbidden.status, 403);

    google.state.profile = googleProfile("boss@example.com");
    const admin = await login(app, "google");
    const ok = await admin.agent.get("/admin/merchants?status=pending");
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body.merchants, []);
    assert.equal((await admin.agent.get("/admin/merchants?status=weird")).status, 400);
  });

  it("세션 쿠키를 지어내도 비로그인", async () => {
    const { app } = setup();
    const res = await request(app).get("/admin/merchants").set("Cookie", "lt_session=made-up-token");
    assert.equal(res.status, 401);
  });
});

describe("가게 신청", () => {
  beforeEach(resetUsers);
  const form = { name: "바다카페", address: "부산 해운대구 해운대해변로 1", category: "cafe", phone: "051-123-4567" };

  it("비로그인 401, 잘못된 입력 400", async () => {
    const { app, kakao } = setup();
    assert.equal((await request(app).post("/merchants/apply").send(form)).status, 401);
    kakao.state.profile = kakaoProfile();
    const { agent } = await login(app, "kakao");
    for (const bad of [
      { ...form, name: "" },
      { ...form, address: "부산" },
      { ...form, category: "bank" },
      { ...form, phone: "전화번호" },
      { ...form, phone: "123" },
    ]) {
      const res = await agent.post("/merchants/apply").send(bad);
      assert.equal(res.status, 400);
      assert.ok(res.body.error);
    }
    assert.equal(await testDb.merchant.count(), 0);
  });

  it("신청하면 승인 대기, 다시 신청하면 409, 역할은 traveler 그대로", async () => {
    const { app, kakao } = setup();
    kakao.state.profile = kakaoProfile();
    const { agent } = await login(app, "kakao");
    const res = await agent.post("/merchants/apply").send({ ...form, name: "  바다카페  " });
    assert.equal(res.status, 201);
    assert.equal(res.body.merchant.status, "pending");
    assert.equal(res.body.merchant.name, "바다카페");
    assertNoSecrets(res.body, [MASTER_B64]);

    assert.equal((await agent.post("/merchants/apply").send(form)).status, 409);
    assert.equal((await agent.get("/merchants/me")).body.merchant.status, "pending");
    const me = await agent.get("/auth/me");
    assert.equal(me.body.user.role, "traveler");
    assert.deepEqual(me.body.user.merchant, { id: res.body.merchant.id, name: "바다카페", status: "pending" });
  });

  it("거절된 신청은 다시 신청하면 승인 대기로", async () => {
    const { app, kakao } = setup();
    kakao.state.profile = kakaoProfile();
    const { agent } = await login(app, "kakao");
    await agent.post("/merchants/apply").send(form);
    await testDb.merchant.updateMany({ data: { status: "rejected", reviewedAt: new Date() } });
    const again = await agent.post("/merchants/apply").send({ ...form, name: "바다카페 2호점" });
    assert.equal(again.status, 200);
    assert.equal(again.body.merchant.status, "pending");
    assert.equal(again.body.merchant.reviewedAt, null);
    assert.equal(await testDb.merchant.count(), 1);
  });

  it("승인된 가게 주인은 다음 로그인에 merchant", async () => {
    const { app, kakao } = setup();
    kakao.state.profile = kakaoProfile();
    const { agent } = await login(app, "kakao");
    await agent.post("/merchants/apply").send(form);
    await testDb.merchant.updateMany({ data: { status: "approved" } });
    const again = await login(app, "kakao");
    assert.equal((await again.agent.get("/auth/me")).body.user.role, "merchant");
  });
});
