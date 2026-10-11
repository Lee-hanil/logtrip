import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { encodePacked, keccak256, type Hex } from "viem";

describe("TravelLog", async function () {
  const { viem } = await network.create();
  const publicClient = await viem.getPublicClient();
  const walletClients = await viem.getWalletClients();
  const [deployer, backendSigner, user1, user2, unauthorizedSigner] = walletClients;

  type Wallet = typeof deployer;

  // 테스트용 지역: 1 = 지역 A(명소 1, 2), 2 = 지역 B(명소 3)
  const REGION_A = 1;
  const REGION_B = 2;
  const SEED_LOCATIONS = [1n, 2n, 3n];
  const SEED_REGIONS = [REGION_A, REGION_A, REGION_B];

  const sameAddress = (expected: string) => (actual: string) =>
    actual.toLowerCase() === expected.toLowerCase();

  async function deployFixture() {
    const travelLog = await viem.deployContract("TravelLog", [
      backendSigner.account.address,
    ]);
    await travelLog.write.registerLocations([SEED_LOCATIONS, SEED_REGIONS]);
    const chainId = BigInt(publicClient.chain.id);
    return { travelLog, chainId };
  }

  async function createSignature(params: {
    signerWallet: typeof backendSigner;
    userAddress: `0x${string}`;
    locationId: bigint;
    nonce: bigint;
    deadline: bigint;
    chainId: bigint;
    contractAddress: `0x${string}`;
  }): Promise<Hex> {
    const messageHash = keccak256(
      encodePacked(
        ["address", "uint256", "uint256", "uint256", "uint256", "address"],
        [
          params.userAddress,
          params.locationId,
          params.nonce,
          params.deadline,
          params.chainId,
          params.contractAddress,
        ]
      )
    );

    return await params.signerWallet.signMessage({
      message: { raw: messageHash },
    });
  }

  let nonceCounter = 1000n;

  /**
   * recordVisit 인자를 만든다. 기본값: backendSigner 서명, 1시간 뒤 만료, 새 nonce, shared=true
   */
  async function prepareVisit(
    travelLog: { address: `0x${string}` },
    chainId: bigint,
    params: {
      user: Wallet;
      locationId: bigint;
      photoIPFS?: string;
      memo?: string;
      shared?: boolean;
      nonce?: bigint;
      deadline?: bigint;
      signerWallet?: Wallet;
      signedFor?: Wallet;
    }
  ) {
    const nonce = params.nonce ?? ++nonceCounter;
    const deadline =
      params.deadline ?? (await publicClient.getBlock()).timestamp + 3600n;
    const signature = await createSignature({
      signerWallet: params.signerWallet ?? backendSigner,
      userAddress: (params.signedFor ?? params.user).account.address,
      locationId: params.locationId,
      nonce,
      deadline,
      chainId,
      contractAddress: travelLog.address,
    });
    return [
      params.locationId,
      params.photoIPFS ?? "bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy",
      params.memo ?? "한 줄 기록",
      params.shared ?? true,
      nonce,
      deadline,
      signature,
    ] as const;
  }

  async function asWallet(travelLog: { address: `0x${string}` }, wallet: Wallet) {
    return viem.getContractAt("TravelLog", travelLog.address, {
      client: { wallet },
    });
  }

  async function recordAndWait(
    travelLog: { address: `0x${string}` },
    chainId: bigint,
    user: Wallet,
    locationId: bigint,
    extra: { shared?: boolean; photoIPFS?: string; memo?: string } = {}
  ) {
    const contract = await asWallet(travelLog, user);
    const args = await prepareVisit(travelLog, chainId, { user, locationId, ...extra });
    const hash = await contract.write.recordVisit(args);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, "success");
    return receipt;
  }

  // ───────────────────────── 기록 ─────────────────────────

  it("정상 기록: 유효한 서명으로 방문 기록 저장 및 이벤트 발생 (shared=true)", async function () {
    const { travelLog, chainId } = await deployFixture();

    const locationId = 1n;
    const photoIPFS = "bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy";
    const memo = "제주도 성산일출봉 방문!";

    await recordAndWait(travelLog, chainId, user1, locationId, { photoIPFS, memo, shared: true });

    const events = await publicClient.getContractEvents({
      address: travelLog.address,
      abi: travelLog.abi,
      eventName: "VisitRecorded",
      fromBlock: 0n,
    });

    assert.equal(events.length, 1);
    assert.equal(
      events[0].args.user?.toLowerCase(),
      user1.account.address.toLowerCase()
    );
    assert.equal(events[0].args.locationId, locationId);
    assert.equal(events[0].args.photoIPFS, photoIPFS);
    assert.equal(events[0].args.memo, memo);
    assert.equal(events[0].args.shared, true);
    assert.ok((events[0].args.timestamp ?? 0n) > 0n);

    assert.equal(await travelLog.read.getVisitCount([user1.account.address]), 1n);
    assert.equal(
      await travelLog.read.hasVisited([user1.account.address, locationId]),
      true
    );

    const visits = await travelLog.read.getVisits([user1.account.address]);
    assert.equal(visits.length, 1);
    assert.equal(visits[0].locationId, 1);
    assert.equal(visits[0].photoIPFS, photoIPFS);
    assert.equal(visits[0].memo, memo);
    assert.equal(visits[0].shared, true);

    const singleVisit = await travelLog.read.getVisit([user1.account.address, 0n]);
    assert.equal(singleVisit.locationId, 1);
    assert.equal(singleVisit.timestamp, events[0].args.timestamp);
  });

  it("공유 선택: shared=false도 기록되고 저장값과 이벤트에 false로 남음", async function () {
    const { travelLog, chainId } = await deployFixture();

    await recordAndWait(travelLog, chainId, user1, 1n, { shared: false });
    await recordAndWait(travelLog, chainId, user1, 2n, { shared: true });

    const visits = await travelLog.read.getVisits([user1.account.address]);
    assert.deepEqual(
      visits.map((v) => v.shared),
      [false, true]
    );

    const events = await publicClient.getContractEvents({
      address: travelLog.address,
      abi: travelLog.abi,
      eventName: "VisitRecorded",
      fromBlock: 0n,
    });
    assert.deepEqual(
      events.map((e) => e.args.shared),
      [false, true]
    );
  });

  it("사진 없는 기록: photoIPFS가 빈 문자열이어도 기록 저장 및 이벤트 발생", async function () {
    const { travelLog, chainId } = await deployFixture();

    const memo = "사진 없이 남긴 한 줄";
    await recordAndWait(travelLog, chainId, user1, 2n, { photoIPFS: "", memo });

    const events = await publicClient.getContractEvents({
      address: travelLog.address,
      abi: travelLog.abi,
      eventName: "VisitRecorded",
      fromBlock: 0n,
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].args.photoIPFS, "");
    assert.equal(events[0].args.memo, memo);

    const visits = await travelLog.read.getVisits([user1.account.address]);
    assert.equal(visits.length, 1);
    assert.equal(visits[0].photoIPFS, "");
    assert.equal(
      await travelLog.read.hasVisited([user1.account.address, 2n]),
      true
    );
  });

  it("미등록 명소 거부: 등록 안 된 id는 LocationNotRegistered, 255 초과는 LocationIdOutOfRange", async function () {
    const { travelLog, chainId } = await deployFixture();
    const user1TravelLog = await asWallet(travelLog, user1);

    const unregistered = await prepareVisit(travelLog, chainId, { user: user1, locationId: 77n });
    await viem.assertions.revertWithCustomErrorWithArgs(
      user1TravelLog.write.recordVisit(unregistered),
      travelLog,
      "LocationNotRegistered",
      [77n]
    );

    const outOfRange = await prepareVisit(travelLog, chainId, { user: user1, locationId: 256n });
    await viem.assertions.revertWithCustomErrorWithArgs(
      user1TravelLog.write.recordVisit(outOfRange),
      travelLog,
      "LocationIdOutOfRange",
      [256n]
    );

    assert.equal(await travelLog.read.hasVisited([user1.account.address, 256n]), false);
    assert.equal(await travelLog.read.regionOf([77n]), 0);
  });

  it("getVisit 범위 밖 인덱스는 IndexOutOfBounds", async function () {
    const { travelLog } = await deployFixture();
    await viem.assertions.revertWithCustomError(
      travelLog.read.getVisit([user1.account.address, 0n]),
      travelLog,
      "IndexOutOfBounds"
    );
  });

  // ───────────────────────── 지역 마스터 ─────────────────────────

  it("지역 완성: RegionCompleted는 지역이 처음 채워지는 방문에서 딱 한 번만 발생", async function () {
    const { travelLog, chainId } = await deployFixture();
    const user1TravelLog = await asWallet(travelLog, user1);

    // 지역 A의 첫 명소, 같은 명소 재방문: 아직 미완성
    await recordAndWait(travelLog, chainId, user1, 1n);
    await recordAndWait(travelLog, chainId, user1, 1n);

    // 두 번째 명소로 지역 A 완성
    const completing = await prepareVisit(travelLog, chainId, { user: user1, locationId: 2n });
    await viem.assertions.emitWithArgs(
      user1TravelLog.write.recordVisit(completing),
      travelLog,
      "RegionCompleted",
      [sameAddress(user1.account.address), REGION_A]
    );

    // 완성 후 재방문은 다시 내지 않음
    await recordAndWait(travelLog, chainId, user1, 2n);
    await recordAndWait(travelLog, chainId, user1, 1n);

    const completed = await publicClient.getContractEvents({
      address: travelLog.address,
      abi: travelLog.abi,
      eventName: "RegionCompleted",
      fromBlock: 0n,
    });
    assert.equal(completed.length, 1);
    assert.equal(completed[0].args.regionId, REGION_A);

    // 명소 하나짜리 지역 B는 첫 방문에 바로 완성
    await recordAndWait(travelLog, chainId, user2, 3n);
    const completedB = await publicClient.getContractEvents({
      address: travelLog.address,
      abi: travelLog.abi,
      eventName: "RegionCompleted",
      args: { regionId: REGION_B },
      fromBlock: 0n,
    });
    assert.equal(completedB.length, 1);
  });

  it("중복 방문: 같은 명소 재방문은 기록 수만 늘리고 지역 진행도는 그대로", async function () {
    const { travelLog, chainId } = await deployFixture();

    await recordAndWait(travelLog, chainId, user1, 1n);
    const bitmapAfterFirst = await travelLog.read.visitedBitmap([user1.account.address]);
    await recordAndWait(travelLog, chainId, user1, 1n);
    await recordAndWait(travelLog, chainId, user1, 1n);

    assert.equal(await travelLog.read.getVisitCount([user1.account.address]), 3n);
    assert.deepEqual(
      await travelLog.read.getRegionProgress([user1.account.address, REGION_A]),
      [1n, 2n]
    );
    assert.equal(
      await travelLog.read.visitedBitmap([user1.account.address]),
      bitmapAfterFirst
    );
    assert.equal(bitmapAfterFirst, 1n << 1n);
  });

  it("isRegionMaster와 getRegionProgress: 방문에 따라 진행도와 마스터 여부가 바뀜", async function () {
    const { travelLog, chainId } = await deployFixture();
    const addr = user1.account.address;

    assert.deepEqual(await travelLog.read.getRegionProgress([addr, REGION_A]), [0n, 2n]);
    assert.equal(await travelLog.read.isRegionMaster([addr, REGION_A]), false);

    await recordAndWait(travelLog, chainId, user1, 1n);
    assert.deepEqual(await travelLog.read.getRegionProgress([addr, REGION_A]), [1n, 2n]);
    assert.equal(await travelLog.read.isRegionMaster([addr, REGION_A]), false);

    await recordAndWait(travelLog, chainId, user1, 2n);
    assert.deepEqual(await travelLog.read.getRegionProgress([addr, REGION_A]), [2n, 2n]);
    assert.equal(await travelLog.read.isRegionMaster([addr, REGION_A]), true);

    // 다른 지역과 다른 사용자에는 영향 없음
    assert.equal(await travelLog.read.isRegionMaster([addr, REGION_B]), false);
    assert.equal(await travelLog.read.isRegionMaster([user2.account.address, REGION_A]), false);

    // 명소가 없는 지역은 마스터가 아니고 진행도 (0, 0)
    assert.equal(await travelLog.read.isRegionMaster([addr, 99]), false);
    assert.deepEqual(await travelLog.read.getRegionProgress([addr, 99]), [0n, 0n]);
  });

  it("지역 재등록: 다른 지역으로 다시 등록하면 기존 마스크에서 빠지고 새 마스크에 들어감", async function () {
    const { travelLog, chainId } = await deployFixture();

    // 명소 2를 지역 A -> 지역 B로 이동
    await viem.assertions.emitWithArgs(
      travelLog.write.registerLocations([[2n], [REGION_B]]),
      travelLog,
      "LocationRegistered",
      [2n, REGION_B]
    );

    assert.equal(await travelLog.read.regionOf([2n]), REGION_B);
    assert.equal(await travelLog.read.regionMask([REGION_A]), 1n << 1n);
    assert.equal(await travelLog.read.regionMask([REGION_B]), (1n << 2n) | (1n << 3n));

    // 같은 지역으로 다시 등록해도 마스크는 그대로
    await travelLog.write.registerLocations([[2n], [REGION_B]]);
    assert.equal(await travelLog.read.regionMask([REGION_B]), (1n << 2n) | (1n << 3n));

    // 이제 지역 A는 명소 1만으로 완성
    await recordAndWait(travelLog, chainId, user1, 1n);
    assert.equal(await travelLog.read.isRegionMaster([user1.account.address, REGION_A]), true);
    assert.deepEqual(
      await travelLog.read.getRegionProgress([user1.account.address, REGION_B]),
      [0n, 2n]
    );
  });

  it("registerLocations 입력 검증: 길이 불일치, 지역 0, 255 초과 id 거부", async function () {
    const { travelLog } = await deployFixture();

    await viem.assertions.revertWithCustomError(
      travelLog.write.registerLocations([[4n, 5n], [REGION_A]]),
      travelLog,
      "LengthMismatch"
    );
    await viem.assertions.revertWithCustomError(
      travelLog.write.registerLocations([[4n], [0]]),
      travelLog,
      "InvalidRegion"
    );
    await viem.assertions.revertWithCustomErrorWithArgs(
      travelLog.write.registerLocations([[256n], [REGION_A]]),
      travelLog,
      "LocationIdOutOfRange",
      [256n]
    );

    // 경계값 0과 255는 등록 가능
    await travelLog.write.registerLocations([[0n, 255n], [REGION_B, REGION_B]]);
    assert.equal(await travelLog.read.regionOf([0n]), REGION_B);
    assert.equal(await travelLog.read.regionOf([255n]), REGION_B);
  });

  // ───────────────────────── 일시정지와 권한 ─────────────────────────

  it("일시정지: recordVisit은 EnforcedPause로 막히고 조회는 그대로 됨, 해제 후 다시 기록 가능", async function () {
    const { travelLog, chainId } = await deployFixture();
    const user1TravelLog = await asWallet(travelLog, user1);

    await recordAndWait(travelLog, chainId, user1, 1n);

    // owner가 아니면 pause 불가
    await viem.assertions.revertWithCustomError(
      user1TravelLog.write.pause(),
      travelLog,
      "OwnableUnauthorizedAccount"
    );

    await viem.assertions.emit(travelLog.write.pause(), travelLog, "Paused");
    assert.equal(await travelLog.read.paused(), true);

    const args = await prepareVisit(travelLog, chainId, { user: user1, locationId: 2n });
    await viem.assertions.revertWithCustomError(
      user1TravelLog.write.recordVisit(args),
      travelLog,
      "EnforcedPause"
    );

    // 조회는 일시정지 중에도 동작
    const addr = user1.account.address;
    assert.equal(await travelLog.read.hasVisited([addr, 1n]), true);
    assert.equal(await travelLog.read.getVisitCount([addr]), 1n);
    assert.equal((await travelLog.read.getVisits([addr])).length, 1);
    assert.equal((await travelLog.read.getVisit([addr, 0n])).locationId, 1);
    assert.deepEqual(await travelLog.read.getRegionProgress([addr, REGION_A]), [1n, 2n]);
    assert.equal(await travelLog.read.isRegionMaster([addr, REGION_A]), false);
    assert.equal(await travelLog.read.regionOf([1n]), REGION_A);

    // 해제하면 같은 인자로 기록 가능 (막힌 시도는 nonce를 소모하지 않음)
    await travelLog.write.unpause();
    const hash = await user1TravelLog.write.recordVisit(args);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, "success");
  });

  it("Ownable2Step: 새 owner가 acceptOwnership 해야 이전되고, 이전 후 권한이 넘어감", async function () {
    const { travelLog } = await deployFixture();
    const user1TravelLog = await asWallet(travelLog, user1);
    const user2TravelLog = await asWallet(travelLog, user2);

    await viem.assertions.emit(
      travelLog.write.transferOwnership([user1.account.address]),
      travelLog,
      "OwnershipTransferStarted"
    );

    // 수락 전에는 owner 그대로
    assert.equal(
      (await travelLog.read.owner()).toLowerCase(),
      deployer.account.address.toLowerCase()
    );
    assert.equal(
      (await travelLog.read.pendingOwner()).toLowerCase(),
      user1.account.address.toLowerCase()
    );

    // 지정되지 않은 지갑은 수락 불가
    await viem.assertions.revertWithCustomError(
      user2TravelLog.write.acceptOwnership(),
      travelLog,
      "OwnableUnauthorizedAccount"
    );

    await user1TravelLog.write.acceptOwnership();
    assert.equal(
      (await travelLog.read.owner()).toLowerCase(),
      user1.account.address.toLowerCase()
    );

    // 이전 owner는 권한을 잃고, 새 owner는 관리 가능
    await viem.assertions.revertWithCustomError(
      travelLog.write.setSigner([user2.account.address]),
      travelLog,
      "OwnableUnauthorizedAccount"
    );
    await user1TravelLog.write.registerLocations([[9n], [REGION_B]]);
    assert.equal(await travelLog.read.regionOf([9n]), REGION_B);
  });

  it("권한: owner가 아니면 registerLocations와 setSigner가 거부됨", async function () {
    const { travelLog } = await deployFixture();
    const user1TravelLog = await asWallet(travelLog, user1);

    await viem.assertions.revertWithCustomErrorWithArgs(
      user1TravelLog.write.registerLocations([[10n], [REGION_A]]),
      travelLog,
      "OwnableUnauthorizedAccount",
      [sameAddress(user1.account.address)]
    );
    await viem.assertions.revertWithCustomErrorWithArgs(
      user1TravelLog.write.setSigner([user2.account.address]),
      travelLog,
      "OwnableUnauthorizedAccount",
      [sameAddress(user1.account.address)]
    );
  });

  it("setSigner 동작: owner가 바꾸면 SignerUpdated(old, new), 0 주소는 거부", async function () {
    const { travelLog } = await deployFixture();

    assert.equal(
      (await travelLog.read.signer()).toLowerCase(),
      backendSigner.account.address.toLowerCase()
    );

    await viem.assertions.emitWithArgs(
      travelLog.write.setSigner([user2.account.address]),
      travelLog,
      "SignerUpdated",
      [sameAddress(backendSigner.account.address), sameAddress(user2.account.address)]
    );
    assert.equal(
      (await travelLog.read.signer()).toLowerCase(),
      user2.account.address.toLowerCase()
    );

    await viem.assertions.revertWithCustomError(
      travelLog.write.setSigner(["0x0000000000000000000000000000000000000000"]),
      travelLog,
      "InvalidSignerAddress"
    );
  });

  // ───────────────────────── 서명 공격 ─────────────────────────

  it("잘못된 signer 서명 거부: 인가되지 않은 지갑이 서명한 경우 InvalidSignature", async function () {
    const { travelLog, chainId } = await deployFixture();
    const user1TravelLog = await asWallet(travelLog, user1);

    const args = await prepareVisit(travelLog, chainId, {
      user: user1,
      locationId: 1n,
      signerWallet: unauthorizedSigner,
    });
    await viem.assertions.revertWithCustomError(
      user1TravelLog.write.recordVisit(args),
      travelLog,
      "InvalidSignature"
    );
  });

  it("형식이 잘못된 서명 거부: 길이가 틀린 서명도 InvalidSignature", async function () {
    const { travelLog, chainId } = await deployFixture();
    const user1TravelLog = await asWallet(travelLog, user1);

    const [locationId, photo, memo, shared, nonce, deadline] = await prepareVisit(
      travelLog,
      chainId,
      { user: user1, locationId: 1n }
    );
    await viem.assertions.revertWithCustomError(
      user1TravelLog.write.recordVisit([locationId, photo, memo, shared, nonce, deadline, "0x1234"]),
      travelLog,
      "InvalidSignature"
    );
  });

  it("만료된 서명 거부: deadline이 지난 서명은 SignatureExpired", async function () {
    const { travelLog, chainId } = await deployFixture();
    const user1TravelLog = await asWallet(travelLog, user1);

    const pastDeadline = (await publicClient.getBlock()).timestamp - 1n;
    const args = await prepareVisit(travelLog, chainId, {
      user: user1,
      locationId: 1n,
      deadline: pastDeadline,
    });
    await viem.assertions.revertWithCustomError(
      user1TravelLog.write.recordVisit(args),
      travelLog,
      "SignatureExpired"
    );
  });

  it("같은 서명 재사용 거부: 동일 nonce 재사용 시 NonceUsed", async function () {
    const { travelLog, chainId } = await deployFixture();
    const user1TravelLog = await asWallet(travelLog, user1);

    const args = await prepareVisit(travelLog, chainId, { user: user1, locationId: 1n, nonce: 7n });
    const hash = await user1TravelLog.write.recordVisit(args);
    await publicClient.waitForTransactionReceipt({ hash });
    assert.equal(await travelLog.read.isNonceUsed([user1.account.address, 7n]), true);

    await viem.assertions.revertWithCustomError(
      user1TravelLog.write.recordVisit(args),
      travelLog,
      "NonceUsed"
    );
  });

  it("다른 지갑이 남의 서명 사용 거부: user1용 서명을 user2가 제출하면 InvalidSignature", async function () {
    const { travelLog, chainId } = await deployFixture();
    const user2TravelLog = await asWallet(travelLog, user2);

    const argsForUser1 = await prepareVisit(travelLog, chainId, {
      user: user2,
      signedFor: user1,
      locationId: 1n,
    });
    await viem.assertions.revertWithCustomError(
      user2TravelLog.write.recordVisit(argsForUser1),
      travelLog,
      "InvalidSignature"
    );
  });

  // ───────────────────────── 피드 이벤트 ─────────────────────────

  it("이벤트 검증: locationId 및 user indexed 필터링으로 피드 조회", async function () {
    const { travelLog, chainId } = await deployFixture();

    await recordAndWait(travelLog, chainId, user1, 1n, { memo: "user1의 명소 1 방문" });
    await recordAndWait(travelLog, chainId, user2, 1n, { memo: "user2의 명소 1 방문", shared: false });
    await recordAndWait(travelLog, chainId, user1, 2n, { memo: "user1의 명소 2 방문" });

    // locationId = 1 (피드 필터링): user1, user2 이벤트 2건
    const feedEventsLoc1 = await publicClient.getContractEvents({
      address: travelLog.address,
      abi: travelLog.abi,
      eventName: "VisitRecorded",
      args: { locationId: 1n },
      fromBlock: 0n,
    });
    assert.equal(feedEventsLoc1.length, 2);
    assert.deepEqual(
      feedEventsLoc1.map((e) => e.args.shared),
      [true, false]
    );

    // user = user1: 명소 1, 2 이벤트 2건
    const user1Events = await publicClient.getContractEvents({
      address: travelLog.address,
      abi: travelLog.abi,
      eventName: "VisitRecorded",
      args: { user: user1.account.address },
      fromBlock: 0n,
    });
    assert.equal(user1Events.length, 2);

    // locationId = 1 그리고 user = user2: 1건
    const user2Loc1 = await publicClient.getContractEvents({
      address: travelLog.address,
      abi: travelLog.abi,
      eventName: "VisitRecorded",
      args: { locationId: 1n, user: user2.account.address },
      fromBlock: 0n,
    });
    assert.equal(user2Loc1.length, 1);
    assert.equal(user2Loc1[0].args.memo, "user2의 명소 1 방문");
  });
});
