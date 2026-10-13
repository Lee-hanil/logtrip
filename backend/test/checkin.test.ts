import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import request from "supertest";
import sharp from "sharp";

import { createApp } from "../src/app.js";
import { createSession } from "../src/services/auth.js";
import { DAILY_FOOTPRINT_LIMIT } from "../src/services/checkin.js";
import type { UploadToIpfsFn } from "../src/services/ipfs.js";
import { computeDhash, DHASH_NEAR_DISTANCE, hammingDistance } from "../src/services/photo.js";
import { addPlace, resetPlaces, resetUsers, testDb } from "./helpers/testDb.js";

after(() => testDb.$disconnect());

const DAY_MS = 24 * 60 * 60 * 1000;
// KST 2026-10-13 12:00
const NOON_KST = Date.parse("2026-10-13T03:00:00Z");

// 서울 시청 근처 (서로 1km 이상 떨어진 장소들을 만들 때 기준)
const BASE = { lat: 37.5665, lng: 126.978 };
const at = (i: number) => ({ lat: BASE.lat + i * 0.01, lng: BASE.lng });

// 8×8 무작위 회색 칸을 256px로 키운 PNG. seed가 같으면 같은 그림
async function blockImage(seed: number): Promise<Buffer> {
  let x = seed * 2654435761 + 1;
  const rand = () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
  const raw = Buffer.alloc(8 * 8 * 3);
  for (let i = 0; i < 64; i++) raw.fill(Math.floor(rand() * 256), i * 3, i * 3 + 3);
  return sharp(raw, { raw: { width: 8, height: 8, channels: 3 } })
    .resize(256, 256, { kernel: "nearest" })
    .png()
    .toBuffer();
}

function setup(options: { rateLimit?: number; masterCount?: number; upload?: UploadToIpfsFn } = {}) {
  const clock = { now: NOON_KST };
  const uploads: Buffer[] = [];
  let cidSeq = 0;
  const uploadToIpfs: UploadToIpfsFn =
    options.upload ??
    (async ({ buffer }) => {
      uploads.push(buffer);
      cidSeq += 1;
      return { cid: `bafytest${cidSeq}` };
    });
  const app = createApp(
    {
      checkInRateLimit: { windowMs: 60_000, limit: options.rateLimit ?? 1000 },
      regionMasterCount: options.masterCount ?? 10,
    },
    { db: testDb, now: () => clock.now, uploadToIpfs }
  );
  return { app, clock, uploads };
}

let userSeq = 0;
async function makeUser(nickname = "여행자") {
  userSeq += 1;
  const user = await testDb.user.create({
    data: {
      provider: "kakao",
      providerUserId: `u${userSeq}`,
      nickname,
      walletAddress: `0x${userSeq.toString(16).padStart(40, "0")}`,
      encryptedKey: "v1:secret",
    },
  });
  const { token } = await createSession(testDb, user.id, NOON_KST);
  return { id: user.id, cookie: `lt_session=${token}` };
}

interface CheckInFields {
  placeId: number;
  lat: number;
  lng: number;
  memo?: string;
  shared?: boolean;
  photo?: Buffer;
}

function checkIn(app: ReturnType<typeof setup>["app"], cookie: string, fields: CheckInFields) {
  let req = request(app)
    .post("/check-ins")
    .set("Cookie", cookie)
    .set("X-LogTrip-Client", "web")
    .field("placeId", String(fields.placeId))
    .field("lat", String(fields.lat))
    .field("lng", String(fields.lng))
    .field("memo", fields.memo ?? "")
    .field("shared", String(fields.shared ?? false));
  if (fields.photo) req = req.attach("photo", fields.photo, { filename: "shot.png", contentType: "image/png" });
  return req;
}

beforeEach(async () => {
  await resetUsers();
  await resetPlaces();
});

describe("POST /check-ins 위치·기간 검사", () => {
  it("반경 밖이면 403 OUT_OF_RANGE, 도장 없음", async () => {
    const { app } = setup();
    const user = await makeUser();
    const place = await addPlace({ name: "덕수궁", ...BASE });
    const res = await checkIn(app, user.cookie, { placeId: place.id, lat: BASE.lat + 0.01, lng: BASE.lng });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "OUT_OF_RANGE");
    assert.equal(res.body.radiusMeter, 200);
    assert.ok(res.body.distanceMeter > 1000);
    assert.equal(await testDb.stamp.count(), 0);
  });

  it("축제 기간 밖이면 403 FESTIVAL_CLOSED, 마지막 날 23:59 KST는 통과", async () => {
    const { app, clock } = setup();
    const user = await makeUser();
    const fest = await addPlace({ name: "빛초롱축제", ...BASE, type: "festival", eventStart: "2026-10-14", eventEnd: "2026-10-20" });

    const before = await checkIn(app, user.cookie, { placeId: fest.id, ...BASE });
    assert.equal(before.status, 403);
    assert.equal(before.body.code, "FESTIVAL_CLOSED");
    assert.equal(before.body.eventStart, "2026-10-14");

    clock.now = Date.parse("2026-10-20T14:59:00Z"); // KST 10-20 23:59
    const last = await checkIn(app, user.cookie, { placeId: fest.id, ...BASE, photo: await blockImage(1) });
    assert.equal(last.status, 201);
    assert.equal(last.body.footprint.granted, true);

    clock.now = Date.parse("2026-10-20T15:00:00Z"); // KST 10-21 00:00
    const ended = await checkIn(app, user.cookie, { placeId: fest.id, ...BASE });
    assert.equal(ended.status, 403);
    assert.equal(ended.body.code, "FESTIVAL_CLOSED");
  });

  it("없는 장소는 404, 같은 장소 같은 날 두 번째는 409 ALREADY_STAMPED_TODAY", async () => {
    const { app, clock } = setup();
    const user = await makeUser();
    const place = await addPlace({ name: "덕수궁", ...BASE });
    assert.equal((await checkIn(app, user.cookie, { placeId: 9999, ...BASE })).body.code, "PLACE_NOT_FOUND");

    assert.equal((await checkIn(app, user.cookie, { placeId: place.id, ...BASE })).status, 201);
    const again = await checkIn(app, user.cookie, { placeId: place.id, ...BASE });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, "ALREADY_STAMPED_TODAY");

    // KST 자정이 지나면 다시 가능
    clock.now = Date.parse("2026-10-13T15:00:00Z");
    assert.equal((await checkIn(app, user.cookie, { placeId: place.id, ...BASE })).status, 201);
  });

  it("같은 장소 동시 요청도 하루 1개만 (unique 제약)", async () => {
    const { app } = setup();
    const user = await makeUser();
    const place = await addPlace({ name: "덕수궁", ...BASE });
    const results = await Promise.all(
      [0, 1, 2, 3].map(() => checkIn(app, user.cookie, { placeId: place.id, ...BASE }))
    );
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.ok(results.filter((r) => r.status !== 201).every((r) => r.body.code === "ALREADY_STAMPED_TODAY"));
    assert.equal(await testDb.stamp.count(), 1);
  });
});

describe("POST /check-ins 발자국 규칙", () => {
  it("사진 없이 체크인하면 도장만 (no_photo), 업로드 없음", async () => {
    const { app, uploads } = setup();
    const user = await makeUser();
    const place = await addPlace({ name: "덕수궁", ...BASE });
    const res = await checkIn(app, user.cookie, { placeId: place.id, ...BASE, memo: "  돌담길  " });
    assert.equal(res.status, 201);
    assert.equal(res.body.stamp.memo, "돌담길");
    assert.equal(res.body.stamp.photoCid, null);
    assert.deepEqual(res.body.footprint, { granted: false, reason: "no_photo" });
    assert.deepEqual(res.body.photo, { status: null, reason: null });
    assert.equal(res.body.balance, 0);
    assert.equal(res.body.today.remaining, DAILY_FOOTPRINT_LIMIT);
    assert.equal(uploads.length, 0);
    assert.equal(await testDb.footprintLedger.count(), 0);
  });

  it("사진이 통과하면 발자국 1개, 재방문은 도장만 (revisit)", async () => {
    const { app, clock } = setup();
    const user = await makeUser();
    const place = await addPlace({ name: "덕수궁", ...BASE });

    const first = await checkIn(app, user.cookie, { placeId: place.id, ...BASE, photo: await blockImage(1) });
    assert.equal(first.status, 201);
    assert.deepEqual(first.body.footprint, { granted: true, reason: null });
    assert.deepEqual(first.body.photo, { status: "verified", reason: null });
    assert.equal(first.body.stamp.photoCid, "bafytest1");
    assert.equal(first.body.balance, 1);
    assert.equal(first.body.today.remaining, DAILY_FOOTPRINT_LIMIT - 1);

    clock.now += DAY_MS;
    const second = await checkIn(app, user.cookie, { placeId: place.id, ...BASE, photo: await blockImage(2) });
    assert.equal(second.status, 201);
    assert.deepEqual(second.body.footprint, { granted: false, reason: "revisit" });
    assert.equal(second.body.stamp.photoCid, "bafytest2"); // 통과한 사진은 올라감
    assert.equal(second.body.balance, 1);
    assert.equal(await testDb.stamp.count(), 2);
  });

  it("사진 없이 도장만 받았던 장소는 다음 방문 사진으로 발자국 1번", async () => {
    const { app, clock } = setup();
    const user = await makeUser();
    const place = await addPlace({ name: "덕수궁", ...BASE });

    assert.equal((await checkIn(app, user.cookie, { placeId: place.id, ...BASE })).body.footprint.reason, "no_photo");
    clock.now += DAY_MS;
    const withPhoto = await checkIn(app, user.cookie, { placeId: place.id, ...BASE, photo: await blockImage(1) });
    assert.equal(withPhoto.body.footprint.granted, true);
    clock.now += DAY_MS;
    const third = await checkIn(app, user.cookie, { placeId: place.id, ...BASE, photo: await blockImage(2) });
    assert.equal(third.body.footprint.reason, "revisit");
    assert.equal(third.body.balance, 1);
  });

  it("하루 발자국 상한: 7번째는 도장만 (daily_limit), 다음 날 다시 적립", async () => {
    const { app, clock } = setup();
    const user = await makeUser();
    const places = [];
    for (let i = 0; i < 8; i++) places.push(await addPlace({ name: `명소${i}`, ...at(i) }));

    for (let i = 0; i < 6; i++) {
      const res = await checkIn(app, user.cookie, { placeId: places[i].id, ...at(i), photo: await blockImage(10 + i) });
      assert.equal(res.body.footprint.granted, true, `place ${i}`);
    }
    const seventh = await checkIn(app, user.cookie, { placeId: places[6].id, ...at(6), photo: await blockImage(16) });
    assert.equal(seventh.status, 201);
    assert.deepEqual(seventh.body.footprint, { granted: false, reason: "daily_limit" });
    assert.deepEqual(seventh.body.today, { used: 6, limit: 6, remaining: 0 });
    assert.equal(seventh.body.balance, 6);

    clock.now += DAY_MS;
    const nextDay = await checkIn(app, user.cookie, { placeId: places[7].id, ...at(7), photo: await blockImage(17) });
    assert.equal(nextDay.body.footprint.granted, true);
    assert.equal(nextDay.body.today.remaining, 5);
    assert.equal(nextDay.body.balance, 7);
  });

  it("동시 요청 10개에도 하루 발자국은 6개를 넘지 않음", async () => {
    const { app } = setup();
    const user = await makeUser();
    const places = [];
    for (let i = 0; i < 10; i++) places.push(await addPlace({ name: `명소${i}`, ...at(i) }));
    const photos = await Promise.all(places.map((_, i) => blockImage(100 + i)));

    const results = await Promise.all(
      places.map((p, i) => checkIn(app, user.cookie, { placeId: p.id, ...at(i), photo: photos[i] }))
    );
    assert.ok(results.every((r) => r.status === 201), JSON.stringify(results.map((r) => r.body)));
    assert.equal(results.filter((r) => r.body.footprint.granted).length, 6);
    assert.equal(results.filter((r) => r.body.footprint.reason === "daily_limit").length, 4);
    assert.equal(await testDb.footprintLedger.count({ where: { userId: user.id } }), 6);
    assert.equal(await testDb.stamp.count({ where: { userId: user.id } }), 10);
  });
});

describe("POST /check-ins 사진 검사", () => {
  it("타인과 같은 원본(sha256)이면 도장은 주고 발자국 없음, 사유 저장, 업로드 안 함", async () => {
    const { app, uploads } = setup();
    const alice = await makeUser("앨리스");
    const bob = await makeUser("밥");
    const p1 = await addPlace({ name: "덕수궁", ...at(0) });
    const p2 = await addPlace({ name: "경복궁", ...at(1) });
    const photo = await blockImage(7);

    assert.equal((await checkIn(app, alice.cookie, { placeId: p1.id, ...at(0), photo })).body.footprint.granted, true);
    const res = await checkIn(app, bob.cookie, { placeId: p2.id, ...at(1), photo });
    assert.equal(res.status, 201);
    assert.deepEqual(res.body.footprint, { granted: false, reason: "photo_rejected" });
    assert.deepEqual(res.body.photo, { status: "rejected", reason: "duplicate_exact" });
    assert.equal(res.body.stamp.photoCid, null);
    assert.equal(uploads.length, 1);

    const stamp = await testDb.stamp.findUniqueOrThrow({ where: { id: res.body.stamp.id } });
    assert.equal(stamp.verifyStatus, "rejected");
    assert.equal(stamp.verifyReason, "duplicate_exact");
    assert.equal(stamp.footprintReason, "photo_rejected");
    assert.equal((stamp.verification as any).duplicate.ownPhoto, false);
  });

  it("본인 사진을 다시 쓰거나 재압축(근접 dHash)해도 발자국 없음", async () => {
    const { app } = setup();
    const user = await makeUser();
    const other = await makeUser("다른사람");
    const places = [];
    for (let i = 0; i < 3; i++) places.push(await addPlace({ name: `명소${i}`, ...at(i) }));
    const original = await blockImage(42);
    // 같은 그림을 JPEG로 재압축하고 살짝 밝게: 바이트는 다르지만 지각 해시는 가까움
    const recompressed = await sharp(original).modulate({ brightness: 1.05 }).jpeg({ quality: 70 }).toBuffer();
    assert.ok(hammingDistance(await computeDhash(original), await computeDhash(recompressed)) <= DHASH_NEAR_DISTANCE);

    assert.equal((await checkIn(app, user.cookie, { placeId: places[0].id, ...at(0), photo: original })).body.footprint.granted, true);

    const own = await checkIn(app, user.cookie, { placeId: places[1].id, ...at(1), photo: original });
    assert.deepEqual(own.body.photo, { status: "rejected", reason: "duplicate_exact" });

    const near = await request(app)
      .post("/check-ins")
      .set("Cookie", other.cookie)
      .set("X-LogTrip-Client", "web")
      .field("placeId", String(places[2].id))
      .field("lat", String(at(2).lat))
      .field("lng", String(at(2).lng))
      .attach("photo", recompressed, { filename: "shot.jpg", contentType: "image/jpeg" });
    assert.equal(near.status, 201);
    assert.deepEqual(near.body.photo, { status: "rejected", reason: "duplicate_near" });
    assert.equal(near.body.footprint.reason, "photo_rejected");
  });

  it("다른 사진은 중복이 아님", async () => {
    const a = await computeDhash(await blockImage(1));
    const b = await computeDhash(await blockImage(2));
    assert.ok(hammingDistance(a, b) > DHASH_NEAR_DISTANCE);
  });

  it("올리는 사진은 JPEG로 재인코딩되고 EXIF(위치 포함)가 지워짐", async () => {
    const { app, uploads } = setup();
    const user = await makeUser();
    const place = await addPlace({ name: "덕수궁", ...BASE });
    const withExif = await sharp(await blockImage(5))
      .jpeg()
      .withExif({ IFD0: { Make: "LeakyPhone", Copyright: "secret-gps-test" } })
      .toBuffer();
    assert.ok((await sharp(withExif).metadata()).exif);

    const res = await checkIn(app, user.cookie, { placeId: place.id, ...BASE, photo: withExif });
    assert.equal(res.status, 201);
    assert.equal(uploads.length, 1);
    const meta = await sharp(uploads[0]).metadata();
    assert.equal(meta.format, "jpeg");
    assert.equal(meta.exif, undefined);
    assert.ok(!uploads[0].includes(Buffer.from("LeakyPhone")));
  });

  it("이미지가 아니면 400 INVALID_PHOTO, 도장 없음", async () => {
    const { app } = setup();
    const user = await makeUser();
    const place = await addPlace({ name: "덕수궁", ...BASE });
    const res = await checkIn(app, user.cookie, { placeId: place.id, ...BASE, photo: Buffer.from("not an image at all") });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, "INVALID_PHOTO");
    assert.equal(await testDb.stamp.count(), 0);
  });

  it("업로드 실패는 502 UPLOAD_FAILED, 아무것도 저장 안 함", async () => {
    const { app } = setup({
      upload: async () => {
        throw new Error("pinata down");
      },
    });
    const user = await makeUser();
    const place = await addPlace({ name: "덕수궁", ...BASE });
    const res = await checkIn(app, user.cookie, { placeId: place.id, ...BASE, photo: await blockImage(3) });
    assert.equal(res.status, 502);
    assert.equal(res.body.code, "UPLOAD_FAILED");
    assert.equal(await testDb.stamp.count(), 0);
  });
});

describe("POST /check-ins 접근 제한", () => {
  it("로그인 안 하면 401, 클라이언트 헤더가 없으면 415", async () => {
    const { app } = setup();
    const user = await makeUser();
    const place = await addPlace({ name: "덕수궁", ...BASE });
    const anon = await request(app).post("/check-ins").set("X-LogTrip-Client", "web").field("placeId", String(place.id));
    assert.equal(anon.status, 401);
    const noHeader = await request(app).post("/check-ins").set("Cookie", user.cookie).field("placeId", String(place.id));
    assert.equal(noHeader.status, 415);
  });

  it("사용자별 rate limit: 한도를 넘으면 429 (다른 사용자는 영향 없음)", async () => {
    const { app } = setup({ rateLimit: 2 });
    const user = await makeUser();
    const other = await makeUser("다른사람");
    const places = [];
    for (let i = 0; i < 3; i++) places.push(await addPlace({ name: `명소${i}`, ...at(i) }));
    assert.equal((await checkIn(app, user.cookie, { placeId: places[0].id, ...at(0) })).status, 201);
    assert.equal((await checkIn(app, user.cookie, { placeId: places[1].id, ...at(1) })).status, 201);
    const limited = await checkIn(app, user.cookie, { placeId: places[2].id, ...at(2) });
    assert.equal(limited.status, 429);
    assert.equal(limited.body.code, "RATE_LIMITED");
    assert.equal((await checkIn(app, other.cookie, { placeId: places[2].id, ...at(2) })).status, 201);
  });
});

describe("발자국 원장", () => {
  it("적립은 stampId당 한 번만 (unique 제약)", async () => {
    const { app } = setup();
    const user = await makeUser();
    const place = await addPlace({ name: "덕수궁", ...BASE });
    const res = await checkIn(app, user.cookie, { placeId: place.id, ...BASE, photo: await blockImage(1) });
    await assert.rejects(
      testDb.footprintLedger.create({ data: { userId: user.id, kind: "earn", amount: 1, stampId: res.body.stamp.id } }),
      (err: any) => err.code === "P2002"
    );
    assert.equal(await testDb.footprintLedger.count(), 1);
  });

  it("잔액은 원장 합계 (적립 + 예약 hold + 환불)", async () => {
    const { app } = setup();
    const user = await makeUser();
    for (let i = 0; i < 4; i++) {
      const place = await addPlace({ name: `명소${i}`, ...at(i) });
      await checkIn(app, user.cookie, { placeId: place.id, ...at(i), photo: await blockImage(20 + i) });
    }
    await testDb.footprintLedger.createMany({
      data: [
        { userId: user.id, kind: "hold", amount: -3 },
        { userId: user.id, kind: "refund", amount: 3 },
        { userId: user.id, kind: "hold", amount: -3 },
      ],
    });
    const res = await request(app).get("/me/footprints").set("Cookie", user.cookie);
    assert.equal(res.status, 200);
    assert.equal(res.body.balance, 1);
    assert.equal(res.body.items.length, 7);
    assert.equal(res.body.items[0].kind, "hold");
    assert.equal(res.body.items.at(-1).placeName, "명소0");

    const passport = await request(app).get("/me/passport").set("Cookie", user.cookie);
    assert.equal(passport.body.footprints.balance, 1);
    assert.deepEqual(passport.body.footprints.today, { used: 4, limit: 6, remaining: 2 });
  });
});

describe("여권과 피드", () => {
  it("지역 마스터: 서로 다른 장소 N곳, 장소가 N보다 적은 지역은 전부", async () => {
    const { app, clock } = setup({ masterCount: 2 });
    const user = await makeUser();
    const seoul = [await addPlace({ name: "서울1", ...at(0) }), await addPlace({ name: "서울2", ...at(1) }), await addPlace({ name: "서울3", ...at(2) })];
    const jeju = await addPlace({ name: "한라산", lat: 33.36, lng: 126.53, regionCode: "50" });

    await checkIn(app, user.cookie, { placeId: seoul[0].id, ...at(0) });
    clock.now += DAY_MS;
    await checkIn(app, user.cookie, { placeId: seoul[0].id, ...at(0) }); // 같은 장소는 한 곳으로 셈
    let passport = (await request(app).get("/me/passport").set("Cookie", user.cookie)).body;
    let region = (code: string) => passport.regions.find((r: any) => r.code === code);
    assert.deepEqual(region("11"), { code: "11", shortName: "서울", stampedPlaces: 1, target: 2, mastered: false });

    await checkIn(app, user.cookie, { placeId: seoul[1].id, ...at(1) });
    await checkIn(app, user.cookie, { placeId: jeju.id, lat: 33.36, lng: 126.53 });
    passport = (await request(app).get("/me/passport").set("Cookie", user.cookie)).body;
    assert.equal(region("11").mastered, true);
    assert.deepEqual(region("50"), { code: "50", shortName: "제주", stampedPlaces: 1, target: 1, mastered: true });
    assert.deepEqual(region("26"), { code: "26", shortName: "부산", stampedPlaces: 0, target: 0, mastered: false });
    assert.equal(passport.regions.length, 16);
    assert.deepEqual(passport.totals, { stamps: 4, places: 3, masteredRegions: 2 });
    const first = passport.places.find((p: any) => p.placeId === seoul[0].id);
    assert.equal(first.visits, 2);
    assert.equal(first.latestPhotoCid, null);
  });

  it("피드는 공개한 도장만 최신순, 로그인 없이 보이고 지갑·사용자 id는 없음", async () => {
    const { app, clock } = setup();
    const alice = await makeUser("앨리스");
    const bob = await makeUser("밥");
    const place = await addPlace({ name: "덕수궁", ...BASE });
    await checkIn(app, alice.cookie, { placeId: place.id, ...BASE, memo: "공개1", shared: true, photo: await blockImage(1) });
    await checkIn(app, bob.cookie, { placeId: place.id, ...BASE, memo: "비공개", shared: false });
    clock.now += DAY_MS;
    await checkIn(app, alice.cookie, { placeId: place.id, ...BASE, memo: "공개2", shared: true });

    const feed = await request(app).get(`/places/${place.id}/feed`);
    assert.equal(feed.status, 200);
    assert.deepEqual(feed.body.items.map((i: any) => i.memo), ["공개2", "공개1"]);
    assert.equal(feed.body.items[1].photoCid, "bafytest1");
    const alicePassport = (await request(app).get("/me/passport").set("Cookie", alice.cookie)).body;
    assert.equal(alicePassport.places[0].latestPhotoCid, "bafytest1");
    assert.equal(alicePassport.places[0].visits, 2);
    assert.equal(feed.body.items[0].nickname, "앨리스");
    const text = JSON.stringify(feed.body);
    assert.ok(!/0x[0-9a-f]{40}/i.test(text));
    assert.ok(!text.includes("userId") && !text.includes("encrypted"));

    const page = await request(app).get(`/places/${place.id}/feed?limit=1`);
    assert.equal(page.body.items.length, 1);
    const next = await request(app).get(`/places/${place.id}/feed?limit=1&cursor=${page.body.nextCursor}`);
    assert.equal(next.body.items[0].memo, "공개1");
    assert.equal((await request(app).get("/places/9999/feed")).status, 404);
  });

  it("PATCH /stamps/:id로 본인 도장만 공개를 바꿈", async () => {
    const { app } = setup();
    const alice = await makeUser("앨리스");
    const bob = await makeUser("밥");
    const place = await addPlace({ name: "덕수궁", ...BASE });
    const stampId = (await checkIn(app, alice.cookie, { placeId: place.id, ...BASE, shared: true })).body.stamp.id;

    const byBob = await request(app).patch(`/stamps/${stampId}`).set("Cookie", bob.cookie).send({ shared: false });
    assert.equal(byBob.status, 404);
    const form = await request(app).patch(`/stamps/${stampId}`).set("Cookie", alice.cookie).type("form").send("shared=false");
    assert.equal(form.status, 415);
    const ok = await request(app).patch(`/stamps/${stampId}`).set("Cookie", alice.cookie).send({ shared: false });
    assert.deepEqual(ok.body, { id: stampId, shared: false });
    assert.equal((await request(app).get(`/places/${place.id}/feed`)).body.items.length, 0);

    const mine = await request(app).get(`/me/stamps?placeId=${place.id}`).set("Cookie", alice.cookie);
    assert.equal(mine.body.items[0].shared, false);
    assert.equal(mine.body.items[0].placeName, "덕수궁");
    assert.equal(mine.body.items[0].footprintReason, "no_photo");
  });
});
