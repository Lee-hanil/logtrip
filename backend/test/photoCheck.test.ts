import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import request from "supertest";

import { runPhotoRecheck } from "../src/services/recheck.js";
import { REFERENCE_URL, at, blockImage, checkIn, DAY_MS, makeUser, setup } from "./helpers/checkin.js";
import { addPlace, resetPlaces, resetUsers, testDb } from "./helpers/testDb.js";

after(() => testDb.$disconnect());

beforeEach(async () => {
  await resetUsers();
  await resetPlaces();
});

// 기준 사진이 있는 장소 i개
async function placesWithReference(count: number) {
  const places = [];
  for (let i = 0; i < count; i++) places.push(await addPlace({ name: `명소${i}`, ...at(i), imageUrl: REFERENCE_URL }));
  return places;
}

const balanceOf = async (userId: number) =>
  (await testDb.footprintLedger.aggregate({ where: { userId }, _sum: { amount: true } }))._sum.amount ?? 0;

describe("사진 판정: 유사도·화면 의심·기준 사진", () => {
  it("유사도가 높으면 verified, 발자국 지급, 점수 저장, 기준 임베딩은 한 번만 계산", async () => {
    const ctx = setup();
    const alice = await makeUser("앨리스");
    const bob = await makeUser("밥");
    const [place] = await placesWithReference(1);
    ctx.analyzer.similarity = 0.82;

    const res = await checkIn(ctx.app, alice.cookie, { placeId: place.id, ...at(0), photo: await blockImage(1) });
    assert.equal(res.status, 201);
    assert.equal(res.body.footprint.status, "granted");
    assert.equal(res.body.photo.status, "verified");
    assert.equal(res.body.photo.reason, null);
    assert.ok(Math.abs(res.body.photo.similarity - 0.82) < 1e-6);
    assert.equal(res.body.photo.screenScore, 0.05);

    await checkIn(ctx.app, bob.cookie, { placeId: place.id, ...at(0), photo: await blockImage(2) });
    assert.deepEqual(ctx.referenceFetches, [REFERENCE_URL]);
    const cached = await testDb.placeEmbedding.findUniqueOrThrow({ where: { placeId: place.id } });
    assert.equal(cached.model, "fake-clip");
    assert.equal(cached.imageUrl, REFERENCE_URL);
  });

  it("유사도가 낮으면 422 RETAKE_SUGGESTED, 도장·업로드 없음", async () => {
    const ctx = setup();
    const user = await makeUser();
    const [place] = await placesWithReference(1);
    ctx.analyzer.similarity = 0.4;

    const res = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(1) });
    assert.equal(res.status, 422);
    assert.equal(res.body.code, "RETAKE_SUGGESTED");
    assert.equal(res.body.reason, "low_similarity");
    assert.equal(res.body.retakesLeft, 2);
    assert.equal(await testDb.stamp.count(), 0);
    assert.equal(ctx.uploads.length, 0);
  });

  it("화면 의심 점수가 높으면 재촬영 권유 (screen_suspect), 기준 사진이 없어도", async () => {
    const ctx = setup();
    const user = await makeUser();
    const place = await addPlace({ name: "기준없음", ...at(0) });
    ctx.analyzer.screen = 0.8;
    const res = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(1) });
    assert.equal(res.status, 422);
    assert.equal(res.body.reason, "screen_suspect");
  });

  it("재촬영 2번을 다 쓰면 세 번째에 도장만 기록 (rejected, low_similarity)", async () => {
    const ctx = setup();
    const user = await makeUser();
    const [place] = await placesWithReference(1);
    ctx.analyzer.similarity = 0.4;

    const first = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(1) });
    assert.equal(first.body.retakesLeft, 2);
    const second = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(2) });
    assert.equal(second.body.retakesLeft, 1);
    const third = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(3) });
    assert.equal(third.status, 201);
    assert.deepEqual(third.body.footprint, { status: "rejected", granted: false, reason: "photo_rejected" });
    assert.equal(third.body.photo.status, "rejected");
    assert.equal(third.body.photo.reason, "low_similarity");
    assert.equal(third.body.stamp.photoCid, "bafytest1");
    assert.equal(third.body.balance, 0);
    // 미지급은 하루 상한에 들어가지 않음
    assert.equal(third.body.today.used, 0);

    // 다음 날 다시 찍으면 발자국을 받을 수 있음 (재방문 아님)
    ctx.clock.now += DAY_MS;
    ctx.analyzer.similarity = 0.9;
    const nextDay = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(4) });
    assert.equal(nextDay.body.footprint.status, "granted");
  });

  it("\"도장만 받기\"(stampOnly)는 재촬영 권유 없이 바로 도장만 기록", async () => {
    const ctx = setup();
    const user = await makeUser();
    const [place] = await placesWithReference(1);
    ctx.analyzer.screen = 0.9;
    const res = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(1), stampOnly: true });
    assert.equal(res.status, 201);
    assert.equal(res.body.footprint.status, "rejected");
    assert.equal(res.body.photo.reason, "screen_suspect");
    assert.equal(await testDb.photoRetake.count(), 0);
  });

  it("재촬영한 사진의 유사도가 높으면 지급", async () => {
    const ctx = setup();
    const user = await makeUser();
    const [place] = await placesWithReference(1);
    ctx.analyzer.similarity = 0.5;
    assert.equal((await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(1) })).status, 422);
    ctx.analyzer.similarity = 0.88;
    const retake = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(2) });
    assert.equal(retake.status, 201);
    assert.equal(retake.body.footprint.status, "granted");
    assert.equal(retake.body.balance, 1);
  });

  it("발자국을 어차피 못 받으면(재방문) 재촬영을 권하지 않고 도장만", async () => {
    const ctx = setup();
    const user = await makeUser();
    const [place] = await placesWithReference(1);
    await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(1) });
    ctx.clock.now += DAY_MS;
    ctx.analyzer.similarity = 0.3;
    const res = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(2) });
    assert.equal(res.status, 201);
    assert.deepEqual(res.body.footprint, { status: "none", granted: false, reason: "revisit" });
    assert.equal(res.body.photo.reason, "low_similarity");
  });

  it("기준 사진이 없으면 no_reference로 verified, 허용 목록 밖 호스트는 받지 않음", async () => {
    const ctx = setup();
    const user = await makeUser();
    const none = await addPlace({ name: "기준없음", ...at(0) });
    const evil = await addPlace({ name: "다른호스트", ...at(1), imageUrl: "https://169.254.169.254/latest/meta-data" });
    const plainHttp = await addPlace({ name: "http", ...at(2), imageUrl: "http://tong.visitkorea.or.kr/a.jpg" });

    for (const [i, place] of [none, evil, plainHttp].entries()) {
      const res = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(i), photo: await blockImage(10 + i) });
      assert.equal(res.body.photo.status, "verified");
      assert.equal(res.body.photo.reason, "no_reference");
      assert.equal(res.body.photo.similarity, null);
      assert.equal(res.body.footprint.status, "granted");
    }
    assert.equal(ctx.referenceFetches.length, 0);
  });
});

describe("사진 판정 실패: 보류와 자동 재검사", () => {
  it("모델 실패면 도장은 기록, 발자국 pending, 잔액엔 없음", async () => {
    const ctx = setup();
    const user = await makeUser();
    const [place] = await placesWithReference(1);
    ctx.analyzer.fail = true;
    const res = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(1) });
    assert.equal(res.status, 201);
    assert.deepEqual(res.body.footprint, { status: "pending", granted: false, reason: null });
    assert.equal(res.body.photo.status, "pending");
    assert.equal(res.body.photo.reason, "analysis_failed");
    assert.equal(res.body.balance, 0);
    assert.equal(res.body.today.used, 1);
    const stamp = await testDb.stamp.findUniqueOrThrow({ where: { id: res.body.stamp.id } });
    assert.equal(stamp.nextRecheckAt?.getTime(), ctx.clock.now + 60_000);
    const footprints = await request(ctx.app).get("/me/footprints").set("Cookie", user.cookie);
    assert.equal(footprints.body.pendingCount, 1);
    assert.equal(footprints.body.balance, 0);
  });

  it("시간 초과도 pending", async () => {
    const ctx = setup({ config: { photoCheck: { similarityMin: 0.7, screenSuspectMin: 0.6, timeoutMs: 30, referenceHosts: ["tong.visitkorea.or.kr"] } } });
    const user = await makeUser();
    const [place] = await placesWithReference(1);
    ctx.analyzer.delayMs = 200;
    const res = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(1) });
    assert.equal(res.body.footprint.status, "pending");
    assert.equal(res.body.photo.reason, "analysis_failed");
  });

  it("pending도 하루 상한과 재방문에 받은 것으로 셈", async () => {
    const ctx = setup();
    const user = await makeUser();
    const places = await placesWithReference(7);
    ctx.analyzer.fail = true;
    for (let i = 0; i < 6; i++) {
      const res = await checkIn(ctx.app, user.cookie, { placeId: places[i].id, ...at(i), photo: await blockImage(30 + i) });
      assert.equal(res.body.footprint.status, "pending");
    }
    ctx.analyzer.fail = false;
    const seventh = await checkIn(ctx.app, user.cookie, { placeId: places[6].id, ...at(6), photo: await blockImage(36) });
    assert.equal(seventh.body.footprint.reason, "daily_limit");

    ctx.clock.now += DAY_MS;
    const revisit = await checkIn(ctx.app, user.cookie, { placeId: places[0].id, ...at(0), photo: await blockImage(37) });
    assert.equal(revisit.body.footprint.reason, "revisit");
  });

  it("자동 재검사가 성공하면 지급, 두 번(동시에) 돌아도 한 번만", async () => {
    const ctx = setup();
    const user = await makeUser();
    const [place] = await placesWithReference(1);
    ctx.analyzer.fail = true;
    const res = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(1) });
    ctx.analyzer.fail = false;
    ctx.analyzer.similarity = 0.85;

    const deps = {
      photoCheck: ctx.photoCheck,
      fetchStoredPhoto: async () => ctx.uploads[0],
      nowMs: ctx.clock.now,
      intervalMs: 60_000,
      maxRechecks: 3,
    };
    // 아직 다음 시각 전이면 건드리지 않음
    assert.equal((await runPhotoRecheck(testDb, deps)).checked, 0);

    const later = { ...deps, nowMs: ctx.clock.now + 60_000 };
    const [a, b] = await Promise.all([runPhotoRecheck(testDb, later), runPhotoRecheck(testDb, later)]);
    assert.equal(a.granted + b.granted, 1);
    await runPhotoRecheck(testDb, later);

    const stamp = await testDb.stamp.findUniqueOrThrow({ where: { id: res.body.stamp.id } });
    assert.equal(stamp.footprintStatus, "granted");
    assert.equal(stamp.verifyStatus, "verified");
    assert.ok(Math.abs((stamp.similarity ?? 0) - 0.85) < 1e-6);
    assert.equal(await testDb.footprintLedger.count({ where: { stampId: stamp.id } }), 1);
    assert.equal(await balanceOf(user.id), 1);
  });

  it("재검사 결과 유사도가 낮으면 미지급 (rejected)", async () => {
    const ctx = setup();
    const user = await makeUser();
    const [place] = await placesWithReference(1);
    ctx.analyzer.fail = true;
    const res = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(1) });
    ctx.analyzer.fail = false;
    ctx.analyzer.similarity = 0.3;
    const summary = await runPhotoRecheck(testDb, {
      photoCheck: ctx.photoCheck,
      fetchStoredPhoto: async () => ctx.uploads[0],
      nowMs: ctx.clock.now + 60_000,
      intervalMs: 60_000,
      maxRechecks: 3,
    });
    assert.equal(summary.rejected, 1);
    const stamp = await testDb.stamp.findUniqueOrThrow({ where: { id: res.body.stamp.id } });
    assert.equal(stamp.footprintStatus, "rejected");
    assert.equal(stamp.verifyReason, "low_similarity");
    assert.equal(await balanceOf(user.id), 0);
  });

  it("재검사 한도까지 분석하지 못하면 analysis_unavailable로 지급", async () => {
    const ctx = setup();
    const user = await makeUser();
    const [place] = await placesWithReference(1);
    ctx.analyzer.fail = true;
    const res = await checkIn(ctx.app, user.cookie, { placeId: place.id, ...at(0), photo: await blockImage(1) });

    let nowMs = ctx.clock.now;
    const run = () => {
      nowMs += 60_000;
      return runPhotoRecheck(testDb, {
        photoCheck: ctx.photoCheck,
        // 게이트웨이 장애도 분석 실패로 셈
        fetchStoredPhoto: async () => {
          throw new Error("gateway down");
        },
        nowMs,
        intervalMs: 60_000,
        maxRechecks: 2,
      });
    };
    assert.equal((await run()).retried, 1);
    let stamp = await testDb.stamp.findUniqueOrThrow({ where: { id: res.body.stamp.id } });
    assert.equal(stamp.recheckCount, 1);
    assert.equal(stamp.footprintStatus, "pending");

    assert.equal((await run()).granted, 1);
    stamp = await testDb.stamp.findUniqueOrThrow({ where: { id: res.body.stamp.id } });
    assert.equal(stamp.verifyStatus, "verified");
    assert.equal(stamp.verifyReason, "analysis_unavailable");
    assert.equal(stamp.footprintStatus, "granted");
    assert.equal(await balanceOf(user.id), 1);

    // 확정된 뒤에는 다시 돌아도 변화 없음
    assert.equal((await run()).checked, 0);
    assert.equal(await balanceOf(user.id), 1);
  });
});

describe("GET /admin/verifications", () => {
  it("로그인 안 하면 401, admin이 아니면 403", async () => {
    const ctx = setup();
    const user = await makeUser();
    assert.equal((await request(ctx.app).get("/admin/verifications")).status, 401);
    assert.equal((await request(ctx.app).get("/admin/verifications").set("Cookie", user.cookie)).status, 403);
  });

  it("admin은 사진·기준 사진·점수·결과를 사유별로 봄 (승인·거절 기능 없음)", async () => {
    const ctx = setup();
    const admin = await makeUser("운영자", "admin");
    const user = await makeUser("여행자");
    const places = await placesWithReference(2);
    const noRef = await addPlace({ name: "기준없음", ...at(5) });

    await checkIn(ctx.app, user.cookie, { placeId: places[0].id, ...at(0), photo: await blockImage(1) });
    ctx.analyzer.similarity = 0.4;
    await checkIn(ctx.app, user.cookie, { placeId: places[1].id, ...at(1), photo: await blockImage(2), stampOnly: true });
    ctx.analyzer.similarity = 0.9;
    await checkIn(ctx.app, user.cookie, { placeId: noRef.id, ...at(5), photo: await blockImage(3) });
    await checkIn(ctx.app, user.cookie, { placeId: places[0].id, ...at(0) }).then(() => undefined); // 같은 날이라 409, 기록 없음

    const all = await request(ctx.app).get("/admin/verifications").set("Cookie", admin.cookie);
    assert.equal(all.status, 200);
    assert.equal(all.body.items.length, 3);
    const low = all.body.items.find((i: any) => i.placeId === places[1].id);
    assert.equal(low.verifyReason, "low_similarity");
    assert.equal(low.footprintStatus, "rejected");
    assert.equal(low.referenceImageUrl, REFERENCE_URL);
    assert.equal(low.stampOnly, true);
    assert.ok(low.photoCid);

    const filtered = await request(ctx.app).get("/admin/verifications?reason=no_reference").set("Cookie", admin.cookie);
    assert.deepEqual(filtered.body.items.map((i: any) => i.placeName), ["기준없음"]);
    const passed = await request(ctx.app).get("/admin/verifications?reason=none&status=verified").set("Cookie", admin.cookie);
    assert.deepEqual(passed.body.items.map((i: any) => i.placeId), [places[0].id]);
    assert.equal((await request(ctx.app).get("/admin/verifications?reason=bogus").set("Cookie", admin.cookie)).status, 400);
    assert.equal((await request(ctx.app).post(`/admin/verifications/${low.id}/approve`).set("Cookie", admin.cookie)).status, 404);
  });
});
