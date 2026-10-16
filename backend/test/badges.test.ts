import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import request from "supertest";

import { backfillBadges, countNeed, loadBadgeRules, regionNeeds } from "../src/services/badges.js";
import { parseKakaoAddress, regionCodeFromBcode } from "../src/services/geocode.js";
import { createApp } from "../src/app.js";
import { TEST_BADGE_RULES } from "./helpers/badges.js";
import { BASE, DAY_MS, NOON_KST, at, blockImage, checkIn, makeUser, setup } from "./helpers/checkin.js";
import { addPlace, resetPlaces, resetUsers, testDb } from "./helpers/testDb.js";

after(() => testDb.$disconnect());

beforeEach(async () => {
  await resetUsers();
  await resetPlaces();
});

const passportOf = async (app: ReturnType<typeof setup>["app"], cookie: string) =>
  (await request(app).get("/me/passport").set("Cookie", cookie)).body;

const jejuAt = (i: number) => ({ lat: 33.3 + i * 0.01, lng: 126.5 });

describe("배지 규칙 (data/badges.json)", () => {
  const rules = loadBadgeRules();

  it("파일 규칙: 이름은 첫발·탐험가·마스터, 시·군·구는 '{name} 마스터', 전국 일주", () => {
    assert.deepEqual(rules.regionTiers.map((t) => t.label), ["첫발", "탐험가", "마스터"]);
    assert.equal(rules.sigungu.label, "{name} 마스터");
    assert.equal(rules.nationwide.label, "전국 일주");
    assert.ok(rules.topIds.includes("126508")); // 경복궁 S
  });

  it("단계 기준: 비율을 min·max로 맞추고 장소 수를 넘지 않음, S·A는 마스터의 1/3 (있는 만큼만)", () => {
    const table = (places: number, top: number) => regionNeeds(rules, places, top).map((t) => [t.need, t.needTop]);
    assert.deepEqual(table(171, 77), [[5, 0], [20, 0], [40, 14]]); // 서울
    assert.deepEqual(table(69, 41), [[4, 0], [14, 0], [28, 10]]); // 부산
    assert.deepEqual(table(30, 10), [[3, 0], [8, 0], [15, 5]]); // 대전
    assert.deepEqual(table(16, 4), [[3, 0], [8, 0], [15, 4]]); // 세종: S·A 4곳뿐
    assert.deepEqual(table(2, 0), [[2, 0], [2, 0], [2, 0]]);
    assert.deepEqual(table(0, 0), []);
    assert.deepEqual([5, 7, 13, 20].map((n) => countNeed(rules.sigungu, n)), [3, 5, 8, 8]);
  });
});

describe("체크인 직후 배지 판정", () => {
  it("첫발 → 탐험가 → 마스터(S·A 조건), 축제는 보너스로만, 응답에 새 배지", async () => {
    const { app, clock } = setup();
    const user = await makeUser();
    // 보이는 관광지 4곳(그중 S·A 1곳) + 축제 + 숨긴 관광지
    const places = [
      await addPlace({ name: "서울1", ...at(0) }),
      await addPlace({ name: "서울2", ...at(1) }),
      await addPlace({ name: "서울3", ...at(2) }),
      await addPlace({ name: "경복궁", ...at(3), tourapiId: "top1" }),
    ];
    const fest = await addPlace({ name: "축제", ...at(4), type: "festival", eventStart: "2026-10-01", eventEnd: "2026-10-30" });
    await addPlace({ name: "숨김", ...at(5), hidden: true });

    const first = await checkIn(app, user.cookie, { placeId: places[0].id, ...at(0) });
    assert.equal(first.status, 201);
    assert.deepEqual(first.body.newBadges.map((b: any) => [b.kind, b.regionCode, b.tier, b.title]), [["region", "11", "starter", "서울 첫발"]]);

    const festRes = await checkIn(app, user.cookie, { placeId: fest.id, ...at(4) });
    assert.deepEqual(festRes.body.newBadges, []);
    let seoul = (await passportOf(app, user.cookie)).regions.find((r: any) => r.code === "11");
    assert.deepEqual([seoul.places, seoul.topPlaces, seoul.stamped, seoul.festivalStamped, seoul.tier], [4, 1, 1, 1, "starter"]);
    assert.deepEqual(seoul.next, { tier: "explorer", label: "탐험가", remaining: 1, remainingTop: 0 });

    assert.deepEqual((await checkIn(app, user.cookie, { placeId: places[1].id, ...at(1) })).body.newBadges.map((b: any) => b.title), ["서울 탐험가"]);
    // 3곳이지만 S·A가 없어 마스터 아님
    assert.deepEqual((await checkIn(app, user.cookie, { placeId: places[2].id, ...at(2) })).body.newBadges, []);
    seoul = (await passportOf(app, user.cookie)).regions.find((r: any) => r.code === "11");
    assert.deepEqual(seoul.next, { tier: "master", label: "마스터", remaining: 0, remainingTop: 1 });

    const master = await checkIn(app, user.cookie, { placeId: places[3].id, ...at(3) });
    assert.deepEqual(master.body.newBadges.map((b: any) => b.title), ["서울 마스터"]);
    // 같은 장소 다음 날 다시: 새 배지 없음
    clock.now += DAY_MS;
    assert.deepEqual((await checkIn(app, user.cookie, { placeId: places[3].id, ...at(3) })).body.newBadges, []);

    const passport = await passportOf(app, user.cookie);
    seoul = passport.regions.find((r: any) => r.code === "11");
    assert.deepEqual([seoul.tier, seoul.next, seoul.stamped], ["master", null, 4]);
    assert.equal(passport.totals.masteredRegions, 1);
    assert.deepEqual(passport.badges.map((b: any) => b.title), ["서울 첫발", "서울 탐험가", "서울 마스터"]);
    const rows = await testDb.userBadge.findMany({ where: { userId: user.id } });
    assert.ok(rows.every((b) => b.ruleVersion === 1 && b.sigunguCode === ""));
  });

  it("받은 배지는 장소가 숨겨져도 유지, 진행도는 보이는 장소 기준으로 100%를 넘지 않음", async () => {
    const { app } = setup();
    const user = await makeUser();
    const a = await addPlace({ name: "서울1", ...at(0) });
    const b = await addPlace({ name: "서울2", ...at(1) });
    await checkIn(app, user.cookie, { placeId: a.id, ...at(0) });
    await checkIn(app, user.cookie, { placeId: b.id, ...at(1) });
    await testDb.place.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { hidden: true, hiddenReason: "not_curated" } });
    await addPlace({ name: "서울3", ...at(2) });

    const passport = await passportOf(app, user.cookie);
    const seoul = passport.regions.find((r: any) => r.code === "11");
    assert.deepEqual([seoul.places, seoul.stamped, seoul.tier], [1, 0, "master"]);
    assert.ok(seoul.stamped <= seoul.places);
    assert.deepEqual(passport.places.map((p: any) => p.hidden), [true, true]);
  });

  it("여권 조회는 판정하지 않음 (도장만 있고 배지 없음 → 그대로)", async () => {
    const { app } = setup();
    const user = await makeUser();
    const place = await addPlace({ name: "서울1", ...BASE });
    await testDb.stamp.create({ data: { userId: user.id, placeId: place.id, kstDate: new Date("2026-10-13T00:00:00Z"), distanceMeter: 1, memo: "" } });
    const passport = await passportOf(app, user.cookie);
    assert.equal(passport.regions.find((r: any) => r.code === "11").tier, null);
    assert.equal(await testDb.userBadge.count(), 0);
  });

  it("시·군·구 마스터: 관광지 minPlaces곳 이상인 시만, 구는 시로 묶음", async () => {
    const { app } = setup();
    const user = await makeUser();
    await testDb.sigungu.createMany({
      data: [
        { regionCode: "41", code: "110", name: "수원시" },
        { regionCode: "41", code: "111", name: "수원시 장안구", parentCode: "110" },
        { regionCode: "41", code: "113", name: "수원시 팔달구", parentCode: "110" },
        { regionCode: "41", code: "500", name: "이천시" },
      ],
    });
    const p = (i: number, sigunguCode: string) => addPlace({ name: `경기${i}`, ...at(i), regionCode: "41", sigunguCode });
    const suwon = [await p(0, "111"), await p(1, "113"), await p(2, "113"), await p(3, "111")];
    const icheon = await p(4, "500"); // 이천은 1곳뿐이라 대상 아님

    await checkIn(app, user.cookie, { placeId: icheon.id, ...at(4) });
    await checkIn(app, user.cookie, { placeId: suwon[0].id, ...at(0) });
    const res = await checkIn(app, user.cookie, { placeId: suwon[1].id, ...at(1) });
    assert.ok(res.body.newBadges.some((b: any) => b.kind === "sigungu" && b.sigunguCode === "110" && b.title === "수원시 마스터"));

    const passport = await passportOf(app, user.cookie);
    assert.deepEqual(
      passport.sigungus.map((s: any) => [s.code, s.title, s.places, s.stamped, s.need, Boolean(s.earnedAt)]),
      [["110", "수원시 마스터", 4, 2, 2, true]]
    );
  });

  it("전국 일주: 마스터 2개(또는 탐험가 이상 n개)", async () => {
    const { app } = setup();
    const user = await makeUser();
    const seoul = [0, 1, 2].map((i) => addPlace({ name: `서울${i}`, ...at(i), tourapiId: i === 0 ? "top1" : undefined }));
    const jeju = [0, 1, 2].map((i) => addPlace({ name: `제주${i}`, ...jejuAt(i), regionCode: "50", tourapiId: i === 0 ? "top2" : undefined }));
    const ps = await Promise.all(seoul);
    const js = await Promise.all(jeju);
    for (const [i, p] of ps.entries()) await checkIn(app, user.cookie, { placeId: p.id, ...at(i) });
    for (const [i, p] of js.slice(0, 2).entries()) await checkIn(app, user.cookie, { placeId: p.id, ...jejuAt(i) });
    assert.equal((await passportOf(app, user.cookie)).nationwide.earnedAt, null);
    const last = await checkIn(app, user.cookie, { placeId: js[2].id, ...jejuAt(2) });
    assert.deepEqual(last.body.newBadges.map((b: any) => b.title), ["제주 마스터", "전국 일주"]);
    const nationwide = (await passportOf(app, user.cookie)).nationwide;
    assert.ok(nationwide.earnedAt);
    assert.deepEqual(nationwide.anyOf.map((c: any) => [c.label, c.count, c.reached]), [["마스터", 2, 2], ["탐험가", 3, 2]]);
  });
});

describe("npm run badges:backfill", () => {
  it("기존 도장으로 판정해 저장, 다시 돌려도 그대로(멱등), 이미 받은 배지는 유지", async () => {
    const user = await makeUser();
    const other = await makeUser("다른 사람");
    const places = [await addPlace({ name: "서울1", ...at(0) }), await addPlace({ name: "서울2", ...at(1) })];
    await addPlace({ name: "서울3", ...at(2) }); // 마스터는 3곳 필요
    for (const p of places) {
      await testDb.stamp.create({ data: { userId: user.id, placeId: p.id, kstDate: new Date("2026-10-13T00:00:00Z"), distanceMeter: 1, memo: "" } });
    }
    // 예전에 받은 배지 (지금 규칙으로는 못 받는 시·도라도 유지)
    await testDb.userBadge.create({ data: { userId: user.id, kind: "region", regionCode: "26", tier: "starter", ruleVersion: 0, earnedAt: new Date(NOON_KST - DAY_MS) } });

    const first = await backfillBadges(testDb, NOON_KST, TEST_BADGE_RULES);
    assert.equal(first.users, 1);
    assert.deepEqual(first.awarded.map((b) => b.title).sort(), ["서울 첫발", "서울 탐험가"]);
    const second = await backfillBadges(testDb, NOON_KST + DAY_MS, TEST_BADGE_RULES);
    assert.deepEqual(second.awarded, []);
    const rows = await testDb.userBadge.findMany({ where: { userId: user.id }, orderBy: { id: "asc" } });
    assert.deepEqual(rows.map((b) => [b.regionCode, b.tier, b.ruleVersion]), [["26", "starter", 0], ["11", "starter", 1], ["11", "explorer", 1]]);
    assert.equal(await testDb.userBadge.count({ where: { userId: other.id } }), 0);
  });
});

describe("첫 도장 환영 발자국", () => {
  it("첫 도장에 +2(사진 없어도, 하루 상한과 별개), 두 번째부터 없음, 원장 kind=welcome 한 번", async () => {
    const { app, clock } = setup({ welcome: 2 });
    const user = await makeUser();
    const a = await addPlace({ name: "덕수궁", ...BASE, imageUrl: "https://tong.visitkorea.or.kr/cms/resource/ref.jpg" });
    const b = await addPlace({ name: "서울2", ...at(1) });

    const first = await checkIn(app, user.cookie, { placeId: a.id, ...BASE, photo: await blockImage(1) });
    assert.equal(first.status, 201);
    assert.equal(first.body.welcome, 2);
    assert.equal(first.body.balance, 3); // 사진 발자국 1 + 환영 2
    assert.deepEqual(first.body.today, { used: 1, limit: 6, remaining: 5 });

    clock.now += DAY_MS;
    const second = await checkIn(app, user.cookie, { placeId: b.id, ...at(1) });
    assert.equal(second.body.welcome, 0);
    assert.equal(second.body.balance, 3);

    const ledger = await testDb.footprintLedger.findMany({ where: { userId: user.id, kind: "welcome" } });
    assert.deepEqual(ledger.map((l) => [l.amount, l.grantKey, l.stampId]), [[2, `welcome:${user.id}`, null]]);
    const items = (await request(app).get("/me/footprints").set("Cookie", user.cookie)).body.items;
    assert.ok(items.some((i: any) => i.kind === "welcome" && i.amount === 2));
  });

  it("이미 도장이 있는 계정(첫 도장이 아님)은 받지 않음, 0이면 꺼짐", async () => {
    const { app } = setup({ welcome: 2 });
    const user = await makeUser();
    const old = await addPlace({ name: "옛 장소", ...at(2) });
    await testDb.stamp.create({ data: { userId: user.id, placeId: old.id, kstDate: new Date("2026-10-01T00:00:00Z"), distanceMeter: 1, memo: "" } });
    const place = await addPlace({ name: "덕수궁", ...BASE });
    assert.equal((await checkIn(app, user.cookie, { placeId: place.id, ...BASE })).body.welcome, 0);

    const off = setup({ welcome: 0 });
    const fresh = await makeUser();
    assert.equal((await checkIn(off.app, fresh.cookie, { placeId: place.id, ...BASE })).body.welcome, 0);
    assert.equal(await testDb.footprintLedger.count({ where: { kind: "welcome" } }), 0);
  });
});

describe("가게 주소 좌표", () => {
  it("법정동 코드 → 시·도 (광주·전남 12, 세종 36110, 옛 강원·전북 코드)", () => {
    assert.deepEqual(
      ["1168010100", "2911010100", "4613010100", "3611010100", "4211010100", "4511010100", "5011010100", "99", null].map(regionCodeFromBcode),
      ["11", "12", "12", "36110", "51", "52", "50", null, null]
    );
    assert.deepEqual(parseKakaoAddress({ documents: [{ x: "126.97", y: "37.56", address: { b_code: "1114010300" } }] }), {
      lat: 37.56,
      lng: 126.97,
      regionCode: "11",
    });
    assert.equal(parseKakaoAddress({ documents: [] }), null);
  });

  it("가게 신청 때 찾은 좌표·시·도를 저장하고, 못 찾으면 주소만 저장", async () => {
    const user = await makeUser();
    const calls: string[] = [];
    const app = createApp({}, {
      db: testDb,
      geocode: async (address) => {
        calls.push(address);
        return address.includes("없는") ? null : { lat: 33.5, lng: 126.5, regionCode: "50" };
      },
    });
    const form = { name: "바다카페", address: "제주시 애월읍 바다로 1", category: "cafe", phone: "064-123-4567" };
    const res = await request(app).post("/merchants/apply").set("Cookie", user.cookie).send(form);
    assert.equal(res.status, 201);
    assert.deepEqual([res.body.merchant.lat, res.body.merchant.lng, res.body.merchant.regionCode], [33.5, 126.5, "50"]);
    assert.deepEqual(calls, [form.address]);

    await testDb.merchant.update({ where: { ownerId: user.id }, data: { status: "rejected" } });
    const again = await request(app).post("/merchants/apply").set("Cookie", user.cookie).send({ ...form, address: "없는 주소 123" });
    assert.equal(again.status, 200);
    assert.deepEqual([again.body.merchant.lat, again.body.merchant.regionCode, again.body.merchant.address], [null, null, "없는 주소 123"]);
  });
});
