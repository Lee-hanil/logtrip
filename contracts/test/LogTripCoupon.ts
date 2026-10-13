import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { keccak256, toHex, type Hex } from "viem";

import LogTripCouponModule from "../ignition/modules/LogTripCoupon.js";

describe("LogTripCoupon", async function () {
  const { viem, networkHelpers, ignition } = await network.create();
  const [admin, minter, redeemer, user1, user2, stranger] = await viem.getWalletClients();

  type Wallet = typeof admin;

  const URI = "https://logtrip.example/coupons/{id}.json";
  const LIGHT = 0;
  const MEAL = 1;
  const MERCHANT_A = keccak256(toHex("merchant-a"));
  const MERCHANT_B = keccak256(toHex("merchant-b"));
  const MINTER_ROLE = keccak256(toHex("MINTER_ROLE"));
  const REDEEMER_ROLE = keccak256(toHex("REDEEMER_ROLE"));
  const CAMPAIGN_ROLE = keccak256(toHex("CAMPAIGN_ROLE"));
  const DEFAULT_ADMIN_ROLE: Hex = `0x${"00".repeat(32)}`;

  const sameAddress = (expected: string) => (actual: string) => actual.toLowerCase() === expected.toLowerCase();

  let opSeq = 0;
  const nextOp = (): Hex => keccak256(toHex(`op-${++opSeq}`));

  // 캠페인 1 (MEAL, 3개), 2 (MEAL, 2개), 3 (LIGHT, 5개). 발급은 지금~+1000초, 사용은 +5000초까지
  async function deployFixture() {
    const coupon = await viem.deployContract("LogTripCoupon", [
      admin.account.address,
      minter.account.address,
      redeemer.account.address,
      URI,
    ]);
    const asMinter = await viem.getContractAt("LogTripCoupon", coupon.address, { client: { wallet: minter } });
    const asRedeemer = await viem.getContractAt("LogTripCoupon", coupon.address, { client: { wallet: redeemer } });
    const now = BigInt(await networkHelpers.time.latest());
    const period = { startsAt: Number(now), endsAt: Number(now + 1000n), redeemEndsAt: Number(now + 5000n) };
    await asMinter.write.createCampaign([1n, MERCHANT_A, MEAL, 3, period.startsAt, period.endsAt, period.redeemEndsAt]);
    await asMinter.write.createCampaign([2n, MERCHANT_B, MEAL, 2, period.startsAt, period.endsAt, period.redeemEndsAt]);
    await asMinter.write.createCampaign([3n, MERCHANT_B, LIGHT, 5, period.startsAt, period.endsAt, period.redeemEndsAt]);
    return { coupon, asMinter, asRedeemer, period };
  }

  async function asWallet(address: `0x${string}`, wallet: Wallet) {
    return viem.getContractAt("LogTripCoupon", address, { client: { wallet } });
  }

  async function campaign(coupon: Awaited<ReturnType<typeof deployFixture>>["coupon"], id: bigint) {
    const [merchantId, tier, active, maxSupply, issued, redeemed, swappedOut, startsAt, endsAt, redeemEndsAt] =
      await coupon.read.campaigns([id]);
    return { merchantId, tier, active, maxSupply, issued, redeemed, swappedOut, startsAt, endsAt, redeemEndsAt };
  }

  // ───────────────────────── 역할 ─────────────────────────

  it("생성자가 역할 4개를 부여하고, 0 주소는 거부", async function () {
    const { coupon } = await networkHelpers.loadFixture(deployFixture);
    assert.equal(await coupon.read.hasRole([DEFAULT_ADMIN_ROLE, admin.account.address]), true);
    assert.equal(await coupon.read.hasRole([CAMPAIGN_ROLE, minter.account.address]), true);
    assert.equal(await coupon.read.hasRole([MINTER_ROLE, minter.account.address]), true);
    assert.equal(await coupon.read.hasRole([REDEEMER_ROLE, redeemer.account.address]), true);
    assert.equal(await coupon.read.hasRole([MINTER_ROLE, admin.account.address]), false);
    assert.equal(await coupon.read.uri([1n]), URI);

    await viem.assertions.revertWithCustomError(
      viem.deployContract("LogTripCoupon", [admin.account.address, "0x0000000000000000000000000000000000000000", redeemer.account.address, URI]),
      coupon,
      "InvalidAddress"
    );
  });

  it("Ignition 모듈 배포: parameters의 주소에 역할이 부여됨 (배포 스크립트와 같은 경로)", async function () {
    const { coupon } = await ignition.deploy(LogTripCouponModule, {
      parameters: {
        LogTripCouponModule: { admin: admin.account.address, minter: minter.account.address, redeemer: redeemer.account.address },
      },
    });
    assert.equal(await coupon.read.hasRole([DEFAULT_ADMIN_ROLE, admin.account.address]), true);
    assert.equal(await coupon.read.hasRole([CAMPAIGN_ROLE, minter.account.address]), true);
    assert.equal(await coupon.read.hasRole([MINTER_ROLE, minter.account.address]), true);
    assert.equal(await coupon.read.hasRole([REDEEMER_ROLE, redeemer.account.address]), true);
    assert.equal(await coupon.read.uri([1n]), "");
  });

  it("권한 없는 호출 거부: 캠페인·발급·교환·사용·일시정지·uri", async function () {
    const { coupon, period } = await networkHelpers.loadFixture(deployFixture);
    const asStranger = await asWallet(coupon.address, stranger);
    const asRedeemer = await asWallet(coupon.address, redeemer);
    const asMinter = await asWallet(coupon.address, minter);
    const unauthorized = (role: Hex, who: Wallet): [(actual: string) => boolean, Hex] => [sameAddress(who.account.address), role];

    await viem.assertions.revertWithCustomErrorWithArgs(
      asStranger.write.createCampaign([9n, MERCHANT_A, MEAL, 1, period.startsAt, period.endsAt, period.redeemEndsAt]),
      coupon,
      "AccessControlUnauthorizedAccount",
      unauthorized(CAMPAIGN_ROLE, stranger)
    );
    await viem.assertions.revertWithCustomErrorWithArgs(
      asStranger.write.updateCampaign([1n, 3, period.startsAt, period.endsAt, period.redeemEndsAt, false]),
      coupon,
      "AccessControlUnauthorizedAccount",
      unauthorized(CAMPAIGN_ROLE, stranger)
    );
    // REDEEMER는 발급·교환 불가, MINTER는 사용 처리 불가
    await viem.assertions.revertWithCustomErrorWithArgs(
      asRedeemer.write.issue([user1.account.address, 1n, nextOp()]),
      coupon,
      "AccessControlUnauthorizedAccount",
      unauthorized(MINTER_ROLE, redeemer)
    );
    await viem.assertions.revertWithCustomErrorWithArgs(
      asRedeemer.write.swap([user1.account.address, 1n, 2n, nextOp()]),
      coupon,
      "AccessControlUnauthorizedAccount",
      unauthorized(MINTER_ROLE, redeemer)
    );
    await viem.assertions.revertWithCustomErrorWithArgs(
      asMinter.write.redeem([user1.account.address, 1n, nextOp()]),
      coupon,
      "AccessControlUnauthorizedAccount",
      unauthorized(REDEEMER_ROLE, minter)
    );
    await viem.assertions.revertWithCustomErrorWithArgs(
      asMinter.write.pause(),
      coupon,
      "AccessControlUnauthorizedAccount",
      unauthorized(DEFAULT_ADMIN_ROLE, minter)
    );
    await viem.assertions.revertWithCustomErrorWithArgs(
      asStranger.write.setURI(["https://evil.example/{id}"]),
      coupon,
      "AccessControlUnauthorizedAccount",
      unauthorized(DEFAULT_ADMIN_ROLE, stranger)
    );
  });

  it("ADMIN이 일시정지·해제, uri 변경", async function () {
    const { coupon } = await networkHelpers.loadFixture(deployFixture);
    await viem.assertions.emit(coupon.write.pause(), coupon, "Paused");
    await viem.assertions.emit(coupon.write.unpause(), coupon, "Unpaused");
    await viem.assertions.emitWithArgs(coupon.write.setURI(["ipfs://new/{id}.json"]), coupon, "BaseURIUpdated", [
      "ipfs://new/{id}.json",
    ]);
    assert.equal(await coupon.read.uri([1n]), "ipfs://new/{id}.json");
  });

  // ───────────────────────── 캠페인 ─────────────────────────

  it("캠페인 생성: 값 저장과 이벤트, 같은 id는 CampaignExists", async function () {
    const { coupon, asMinter, period } = await networkHelpers.loadFixture(deployFixture);
    await viem.assertions.emitWithArgs(
      asMinter.write.createCampaign([10n, MERCHANT_A, 2, 7, period.startsAt, period.endsAt, period.redeemEndsAt]),
      coupon,
      "CampaignCreated",
      [10n, MERCHANT_A, 2, 7, period.startsAt, period.endsAt, period.redeemEndsAt]
    );
    const c = await campaign(coupon, 10n);
    assert.deepEqual(
      { ...c },
      {
        merchantId: MERCHANT_A,
        tier: 2,
        active: true,
        maxSupply: 7,
        issued: 0,
        redeemed: 0,
        swappedOut: 0,
        startsAt: period.startsAt,
        endsAt: period.endsAt,
        redeemEndsAt: period.redeemEndsAt,
      }
    );
    assert.equal(await coupon.read.remaining([10n]), 7n);

    await viem.assertions.revertWithCustomErrorWithArgs(
      asMinter.write.createCampaign([10n, MERCHANT_B, 1, 1, period.startsAt, period.endsAt, period.redeemEndsAt]),
      coupon,
      "CampaignExists",
      [10n]
    );
  });

  it("캠페인 생성 입력 검사: id 0, 등급, 수량 0, 기간 순서", async function () {
    const { coupon, asMinter, period } = await networkHelpers.loadFixture(deployFixture);
    const { startsAt, endsAt, redeemEndsAt } = period;
    await viem.assertions.revertWithCustomError(
      asMinter.write.createCampaign([0n, MERCHANT_A, MEAL, 1, startsAt, endsAt, redeemEndsAt]),
      coupon,
      "InvalidCampaignId"
    );
    await viem.assertions.revertWithCustomErrorWithArgs(
      asMinter.write.createCampaign([11n, MERCHANT_A, 4, 1, startsAt, endsAt, redeemEndsAt]),
      coupon,
      "InvalidTier",
      [4]
    );
    await viem.assertions.revertWithCustomErrorWithArgs(
      asMinter.write.createCampaign([11n, MERCHANT_A, MEAL, 0, startsAt, endsAt, redeemEndsAt]),
      coupon,
      "InvalidSupply",
      [0, 1]
    );
    // startsAt >= endsAt, endsAt > redeemEndsAt, startsAt 0
    for (const [s, e, r] of [
      [endsAt, endsAt, redeemEndsAt],
      [startsAt, redeemEndsAt + 1, redeemEndsAt],
      [0, endsAt, redeemEndsAt],
    ]) {
      await viem.assertions.revertWithCustomErrorWithArgs(
        asMinter.write.createCampaign([11n, MERCHANT_A, MEAL, 1, s, e, r]),
        coupon,
        "InvalidPeriod",
        [s, e, r]
      );
    }
    // 발급 마감과 사용 마감이 같아도 됨
    await asMinter.write.createCampaign([11n, MERCHANT_A, MEAL, 1, startsAt, endsAt, endsAt]);
  });

  it("캠페인 수정: 값과 이벤트, 없는 캠페인은 CampaignNotFound", async function () {
    const { coupon, asMinter, period } = await networkHelpers.loadFixture(deployFixture);
    const newEnd = period.endsAt + 100;
    await viem.assertions.emitWithArgs(
      asMinter.write.updateCampaign([1n, 10, period.startsAt, newEnd, newEnd + 100, false]),
      coupon,
      "CampaignUpdated",
      [1n, 10, period.startsAt, newEnd, newEnd + 100, false]
    );
    const c = await campaign(coupon, 1n);
    assert.equal(c.maxSupply, 10);
    assert.equal(c.endsAt, newEnd);
    assert.equal(c.redeemEndsAt, newEnd + 100);
    assert.equal(c.active, false);
    assert.equal(c.merchantId, MERCHANT_A);
    assert.equal(c.tier, MEAL);

    await viem.assertions.revertWithCustomErrorWithArgs(
      asMinter.write.updateCampaign([99n, 1, period.startsAt, period.endsAt, period.redeemEndsAt, true]),
      coupon,
      "CampaignNotFound",
      [99n]
    );
    await viem.assertions.revertWithCustomErrorWithArgs(
      asMinter.write.updateCampaign([1n, 10, period.startsAt, period.redeemEndsAt + 1, period.redeemEndsAt, true]),
      coupon,
      "InvalidPeriod",
      [period.startsAt, period.redeemEndsAt + 1, period.redeemEndsAt]
    );
  });

  it("수량 하한은 issued - swappedOut (사용분 포함): 발급 → 일부 사용 → 그 아래로 줄이기 거부", async function () {
    const { coupon, asMinter, asRedeemer, period } = await networkHelpers.loadFixture(deployFixture);
    const { startsAt, endsAt, redeemEndsAt } = period;
    await asMinter.write.issue([user1.account.address, 1n, nextOp()]);
    await asMinter.write.issue([user1.account.address, 1n, nextOp()]);
    await asRedeemer.write.redeem([user1.account.address, 1n, nextOp()]);
    // 유통 1개, 사용 1개: 하한은 2
    await viem.assertions.revertWithCustomErrorWithArgs(
      asMinter.write.updateCampaign([1n, 1, startsAt, endsAt, redeemEndsAt, true]),
      coupon,
      "InvalidSupply",
      [1, 2]
    );
    await asMinter.write.updateCampaign([1n, 2, startsAt, endsAt, redeemEndsAt, true]);
    assert.equal(await coupon.read.remaining([1n]), 0n);
  });

  it("교환 후 줄이기 경계값: 빠져나간 만큼 하한이 내려감", async function () {
    const { coupon, asMinter, period } = await networkHelpers.loadFixture(deployFixture);
    const { startsAt, endsAt, redeemEndsAt } = period;
    await asMinter.write.issue([user1.account.address, 1n, nextOp()]);
    await asMinter.write.issue([user2.account.address, 1n, nextOp()]);
    await asMinter.write.swap([user1.account.address, 1n, 2n, nextOp()]);
    // 캠페인 1: issued 2, swappedOut 1 → 하한 1
    await viem.assertions.revertWithCustomErrorWithArgs(
      asMinter.write.updateCampaign([1n, 0, startsAt, endsAt, redeemEndsAt, true]),
      coupon,
      "InvalidSupply",
      [0, 1]
    );
    await asMinter.write.updateCampaign([1n, 1, startsAt, endsAt, redeemEndsAt, true]);
    assert.equal(await coupon.read.remaining([1n]), 0n);
    // 캠페인 2: 교환으로 1개 받음 → 하한 1
    await viem.assertions.revertWithCustomErrorWithArgs(
      asMinter.write.updateCampaign([2n, 0, startsAt, endsAt, redeemEndsAt, true]),
      coupon,
      "InvalidSupply",
      [0, 1]
    );
  });

  // ───────────────────────── 발급 ─────────────────────────

  it("발급: 잔액·발급 수·남은 수량, CouponIssued와 TransferSingle", async function () {
    const { coupon, asMinter } = await networkHelpers.loadFixture(deployFixture);
    const claimId = nextOp();
    await viem.assertions.emitWithArgs(
      asMinter.write.issue([user1.account.address, 1n, claimId]),
      coupon,
      "CouponIssued",
      [sameAddress(user1.account.address), 1n, claimId]
    );
    await viem.assertions.emit(asMinter.write.issue([user1.account.address, 1n, nextOp()]), coupon, "TransferSingle");
    assert.equal(await coupon.read.balanceOf([user1.account.address, 1n]), 2n);
    assert.equal((await campaign(coupon, 1n)).issued, 2);
    assert.equal(await coupon.read.remaining([1n]), 1n);
    assert.equal(await coupon.read.isOperationUsed([claimId]), true);
  });

  it("발급 거부: 기간 전, 기간 후, 수량 초과, 비활성, 일시정지, claimId 재사용, 0 주소, 없는 캠페인", async function () {
    const { coupon, asMinter, period } = await networkHelpers.loadFixture(deployFixture);
    const to = user1.account.address;

    const future = Number(BigInt(await networkHelpers.time.latest()) + 500n);
    await asMinter.write.createCampaign([20n, MERCHANT_A, MEAL, 5, future, future + 100, future + 200]);
    await viem.assertions.revertWithCustomErrorWithArgs(asMinter.write.issue([to, 20n, nextOp()]), coupon, "CampaignNotStarted", [20n]);

    for (let i = 0; i < 3; i++) await asMinter.write.issue([to, 1n, nextOp()]);
    await viem.assertions.revertWithCustomErrorWithArgs(asMinter.write.issue([to, 1n, nextOp()]), coupon, "SoldOut", [1n]);

    await asMinter.write.updateCampaign([2n, 2, period.startsAt, period.endsAt, period.redeemEndsAt, false]);
    await viem.assertions.revertWithCustomErrorWithArgs(asMinter.write.issue([to, 2n, nextOp()]), coupon, "CampaignInactive", [2n]);

    const claimId = nextOp();
    await asMinter.write.issue([to, 3n, claimId]);
    await viem.assertions.revertWithCustomErrorWithArgs(
      asMinter.write.issue([user2.account.address, 3n, claimId]),
      coupon,
      "OperationAlreadyUsed",
      [claimId]
    );
    await viem.assertions.revertWithCustomError(
      asMinter.write.issue(["0x0000000000000000000000000000000000000000", 3n, nextOp()]),
      coupon,
      "InvalidAddress"
    );
    await viem.assertions.revertWithCustomErrorWithArgs(asMinter.write.issue([to, 77n, nextOp()]), coupon, "CampaignNotFound", [77n]);

    await coupon.write.pause();
    await viem.assertions.revertWithCustomError(asMinter.write.issue([to, 3n, nextOp()]), coupon, "EnforcedPause");
    await coupon.write.unpause();

    await networkHelpers.time.increaseTo(period.endsAt);
    await viem.assertions.revertWithCustomErrorWithArgs(asMinter.write.issue([to, 3n, nextOp()]), coupon, "CampaignExpired", [3n]);
  });

  it("실패한 발급은 claimId를 소진하지 않음 (재시도 가능)", async function () {
    const { coupon, asMinter, period } = await networkHelpers.loadFixture(deployFixture);
    const claimId = nextOp();
    await asMinter.write.updateCampaign([1n, 3, period.startsAt, period.endsAt, period.redeemEndsAt, false]);
    await viem.assertions.revertWithCustomError(asMinter.write.issue([user1.account.address, 1n, claimId]), coupon, "CampaignInactive");
    assert.equal(await coupon.read.isOperationUsed([claimId]), false);
    await asMinter.write.updateCampaign([1n, 3, period.startsAt, period.endsAt, period.redeemEndsAt, true]);
    await asMinter.write.issue([user1.account.address, 1n, claimId]);
    assert.equal(await coupon.read.balanceOf([user1.account.address, 1n]), 1n);
  });

  // ───────────────────────── 교환 ─────────────────────────

  it("교환: from 소각 + to 발급, 재고 반환, CouponSwapped", async function () {
    const { coupon, asMinter } = await networkHelpers.loadFixture(deployFixture);
    const user = user1.account.address;
    await asMinter.write.issue([user, 1n, nextOp()]);
    const swapId = nextOp();
    await viem.assertions.emitWithArgs(asMinter.write.swap([user, 1n, 2n, swapId]), coupon, "CouponSwapped", [
      sameAddress(user),
      1n,
      2n,
      swapId,
    ]);
    assert.equal(await coupon.read.balanceOf([user, 1n]), 0n);
    assert.equal(await coupon.read.balanceOf([user, 2n]), 1n);
    const from = await campaign(coupon, 1n);
    const to = await campaign(coupon, 2n);
    assert.equal(from.issued, 1);
    assert.equal(from.swappedOut, 1);
    assert.equal(to.issued, 1);
    assert.equal(await coupon.read.remaining([1n]), 3n);
    assert.equal(await coupon.read.remaining([2n]), 1n);
  });

  it("교환 거부: 등급 다름, 같은 캠페인, 보유 없음, swapId 재사용, 받는 쪽 매진, 만료", async function () {
    const { coupon, asMinter, period } = await networkHelpers.loadFixture(deployFixture);
    const user = user1.account.address;
    await asMinter.write.issue([user, 1n, nextOp()]);

    await viem.assertions.revertWithCustomErrorWithArgs(asMinter.write.swap([user, 1n, 3n, nextOp()]), coupon, "TierMismatch", [MEAL, LIGHT]);
    await viem.assertions.revertWithCustomErrorWithArgs(asMinter.write.swap([user, 1n, 1n, nextOp()]), coupon, "SameCampaign", [1n]);
    await viem.assertions.revertWithCustomErrorWithArgs(
      asMinter.write.swap([user2.account.address, 1n, 2n, nextOp()]),
      coupon,
      "NoCoupon",
      [sameAddress(user2.account.address), 1n]
    );

    const swapId = nextOp();
    await asMinter.write.swap([user, 1n, 2n, swapId]);
    await viem.assertions.revertWithCustomErrorWithArgs(asMinter.write.swap([user, 2n, 1n, swapId]), coupon, "OperationAlreadyUsed", [swapId]);

    // 캠페인 2(2개) 매진 후 교환해 오기
    await asMinter.write.issue([user2.account.address, 2n, nextOp()]);
    await asMinter.write.issue([user2.account.address, 1n, nextOp()]);
    await viem.assertions.revertWithCustomErrorWithArgs(asMinter.write.swap([user2.account.address, 1n, 2n, nextOp()]), coupon, "SoldOut", [2n]);

    await networkHelpers.time.increaseTo(period.endsAt);
    await viem.assertions.revertWithCustomErrorWithArgs(asMinter.write.swap([user, 2n, 1n, nextOp()]), coupon, "CampaignExpired", [2n]);
  });

  it("교환 거부: 받는 쪽만 만료되거나 비활성", async function () {
    const { coupon, asMinter, period } = await networkHelpers.loadFixture(deployFixture);
    const user = user1.account.address;
    const now = await networkHelpers.time.latest();
    await asMinter.write.createCampaign([30n, MERCHANT_B, MEAL, 5, now, now + 50, now + 60]);
    await asMinter.write.issue([user, 1n, nextOp()]);
    await asMinter.write.updateCampaign([2n, 2, period.startsAt, period.endsAt, period.redeemEndsAt, false]);
    await viem.assertions.revertWithCustomErrorWithArgs(asMinter.write.swap([user, 1n, 2n, nextOp()]), coupon, "CampaignInactive", [2n]);
    await networkHelpers.time.increaseTo(now + 50);
    await viem.assertions.revertWithCustomErrorWithArgs(asMinter.write.swap([user, 1n, 30n, nextOp()]), coupon, "CampaignExpired", [30n]);
  });

  // ───────────────────────── 사용 ─────────────────────────

  it("사용: 1개 소각, 사용 수, CouponRedeemed에 가게 식별자", async function () {
    const { coupon, asMinter, asRedeemer } = await networkHelpers.loadFixture(deployFixture);
    const user = user1.account.address;
    await asMinter.write.issue([user, 2n, nextOp()]);
    const redeemId = nextOp();
    await viem.assertions.emitWithArgs(asRedeemer.write.redeem([user, 2n, redeemId]), coupon, "CouponRedeemed", [
      sameAddress(user),
      2n,
      MERCHANT_B,
      redeemId,
    ]);
    assert.equal(await coupon.read.balanceOf([user, 2n]), 0n);
    assert.equal((await campaign(coupon, 2n)).redeemed, 1);
    // 사용한 쿠폰은 재고로 돌아오지 않음
    assert.equal(await coupon.read.remaining([2n]), 1n);
  });

  it("사용: 발급 마감 후에도 사용 마감 전이면 가능, 비활성 캠페인도 가능, 사용 마감 후 거부", async function () {
    const { coupon, asMinter, asRedeemer, period } = await networkHelpers.loadFixture(deployFixture);
    const user = user1.account.address;
    for (let i = 0; i < 3; i++) await asMinter.write.issue([user, 1n, nextOp()]);

    await networkHelpers.time.increaseTo(period.endsAt + 10);
    await asRedeemer.write.redeem([user, 1n, nextOp()]);

    await asMinter.write.updateCampaign([1n, 3, period.startsAt, period.endsAt, period.redeemEndsAt, false]);
    await asRedeemer.write.redeem([user, 1n, nextOp()]);

    await networkHelpers.time.increaseTo(period.redeemEndsAt);
    await viem.assertions.revertWithCustomErrorWithArgs(asRedeemer.write.redeem([user, 1n, nextOp()]), coupon, "RedeemPeriodEnded", [1n]);
    assert.equal(await coupon.read.balanceOf([user, 1n]), 1n);
  });

  it("사용 거부: 보유 없음, redeemId 재사용, 일시정지, 없는 캠페인", async function () {
    const { coupon, asMinter, asRedeemer } = await networkHelpers.loadFixture(deployFixture);
    const user = user1.account.address;
    await viem.assertions.revertWithCustomErrorWithArgs(asRedeemer.write.redeem([user, 1n, nextOp()]), coupon, "NoCoupon", [
      sameAddress(user),
      1n,
    ]);
    await asMinter.write.issue([user, 1n, nextOp()]);
    await asMinter.write.issue([user, 1n, nextOp()]);
    const redeemId = nextOp();
    await asRedeemer.write.redeem([user, 1n, redeemId]);
    await viem.assertions.revertWithCustomErrorWithArgs(asRedeemer.write.redeem([user, 1n, redeemId]), coupon, "OperationAlreadyUsed", [redeemId]);
    await viem.assertions.revertWithCustomErrorWithArgs(asRedeemer.write.redeem([user, 88n, nextOp()]), coupon, "CampaignNotFound", [88n]);

    await coupon.write.pause();
    await viem.assertions.revertWithCustomError(asRedeemer.write.redeem([user, 1n, nextOp()]), coupon, "EnforcedPause");
    await coupon.write.unpause();
    await asRedeemer.write.redeem([user, 1n, nextOp()]);
  });

  // ───────────────────────── 전송·승인 차단 ─────────────────────────

  it("사용자 간 전송과 승인은 막힘", async function () {
    const { coupon, asMinter } = await networkHelpers.loadFixture(deployFixture);
    const from = user1.account.address;
    const to = user2.account.address;
    await asMinter.write.issue([from, 1n, nextOp()]);
    await asMinter.write.issue([from, 3n, nextOp()]);
    const asUser = await asWallet(coupon.address, user1);

    await viem.assertions.revertWithCustomError(asUser.write.safeTransferFrom([from, to, 1n, 1n, "0x"]), coupon, "TransferNotAllowed");
    await viem.assertions.revertWithCustomError(
      asUser.write.safeBatchTransferFrom([from, to, [1n, 3n], [1n, 1n], "0x"]),
      coupon,
      "TransferNotAllowed"
    );
    await viem.assertions.revertWithCustomError(asUser.write.setApprovalForAll([to, true]), coupon, "ApprovalNotAllowed");
    // 운영자 지갑도 남의 쿠폰을 옮길 수 없음
    await viem.assertions.revertWithCustomError(asMinter.write.safeTransferFrom([from, to, 1n, 1n, "0x"]), coupon, "ERC1155MissingApprovalForAll");
    assert.equal(await coupon.read.isApprovedForAll([from, to]), false);
    assert.equal(await coupon.read.balanceOf([from, 1n]), 1n);
    assert.equal(await coupon.read.balanceOf([to, 1n]), 0n);
  });

  it("supportsInterface: ERC1155, AccessControl", async function () {
    const { coupon } = await networkHelpers.loadFixture(deployFixture);
    assert.equal(await coupon.read.supportsInterface(["0xd9b67a26"]), true); // ERC1155
    assert.equal(await coupon.read.supportsInterface(["0x7965db0b"]), true); // IAccessControl
    assert.equal(await coupon.read.supportsInterface(["0xffffffff"]), false);
  });
});
