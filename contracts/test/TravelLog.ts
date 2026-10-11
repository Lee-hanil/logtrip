import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { encodePacked, keccak256, type Hex } from "viem";

describe("TravelLog", async function () {
  const { viem } = await network.create();
  const publicClient = await viem.getPublicClient();
  const walletClients = await viem.getWalletClients();
  const [deployer, backendSigner, user1, user2, unauthorizedSigner] = walletClients;

  async function deployFixture() {
    const travelLog = await viem.deployContract("TravelLog", [
      backendSigner.account.address,
    ]);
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

  it("정상 기록: 유효한 서명으로 방문 기록 저장 및 이벤트 발생", async function () {
    const { travelLog, chainId } = await deployFixture();

    const locationId = 101n;
    const photoIPFS = "ipfs://QmTravelPhoto123";
    const memo = "제주도 성산일출봉 방문!";
    const nonce = 1n;
    const currentBlock = await publicClient.getBlock();
    const deadline = currentBlock.timestamp + 3600n; // 1시간 뒤

    const signature = await createSignature({
      signerWallet: backendSigner,
      userAddress: user1.account.address,
      locationId,
      nonce,
      deadline,
      chainId,
      contractAddress: travelLog.address,
    });

    const user1TravelLog = await viem.getContractAt(
      "TravelLog",
      travelLog.address,
      { client: { wallet: user1 } }
    );

    const txHash = await user1TravelLog.write.recordVisit([
      locationId,
      photoIPFS,
      memo,
      nonce,
      deadline,
      signature,
    ]);

    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    assert.equal(receipt.status, "success");

    const events = await publicClient.getContractEvents({
      address: travelLog.address,
      abi: travelLog.abi,
      eventName: "VisitRecorded",
    });

    assert.equal(events.length, 1);
    assert.equal(
      events[0].args.user?.toLowerCase(),
      user1.account.address.toLowerCase()
    );
    assert.equal(events[0].args.locationId, locationId);
    assert.equal(events[0].args.photoIPFS, photoIPFS);
    assert.equal(events[0].args.memo, memo);
    assert.ok((events[0].args.timestamp ?? 0n) > 0n);

    // 방문 횟수 및 방문 여부 확인
    const count = await travelLog.read.getVisitCount([user1.account.address]);
    assert.equal(count, 1n);

    const visited = await travelLog.read.hasVisited([
      user1.account.address,
      locationId,
    ]);
    assert.equal(visited, true);

    const visits = await travelLog.read.getVisits([user1.account.address]);
    assert.equal(visits.length, 1);
    assert.equal(visits[0].locationId, locationId);
    assert.equal(visits[0].photoIPFS, photoIPFS);
    assert.equal(visits[0].memo, memo);

    const singleVisit = await travelLog.read.getVisit([
      user1.account.address,
      0n,
    ]);
    assert.equal(singleVisit.locationId, locationId);
  });

  it("사진 없는 기록: photoIPFS가 빈 문자열이어도 기록 저장 및 이벤트 발생", async function () {
    const { travelLog, chainId } = await deployFixture();

    const locationId = 102n;
    const memo = "사진 없이 남긴 한 줄";
    const nonce = 1n;
    const currentBlock = await publicClient.getBlock();
    const deadline = currentBlock.timestamp + 3600n;

    const signature = await createSignature({
      signerWallet: backendSigner,
      userAddress: user1.account.address,
      locationId,
      nonce,
      deadline,
      chainId,
      contractAddress: travelLog.address,
    });

    const user1TravelLog = await viem.getContractAt(
      "TravelLog",
      travelLog.address,
      { client: { wallet: user1 } }
    );

    const txHash = await user1TravelLog.write.recordVisit([
      locationId,
      "",
      memo,
      nonce,
      deadline,
      signature,
    ]);

    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    assert.equal(receipt.status, "success");

    const events = await publicClient.getContractEvents({
      address: travelLog.address,
      abi: travelLog.abi,
      eventName: "VisitRecorded",
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].args.photoIPFS, "");
    assert.equal(events[0].args.memo, memo);

    const visits = await travelLog.read.getVisits([user1.account.address]);
    assert.equal(visits.length, 1);
    assert.equal(visits[0].photoIPFS, "");
    assert.equal(
      await travelLog.read.hasVisited([user1.account.address, locationId]),
      true
    );
  });

  it("잘못된 signer 서명 거부: 인가되지 않은 지갑이 서명한 경우 실패", async function () {
    const { travelLog, chainId } = await deployFixture();

    const locationId = 102n;
    const nonce = 1n;
    const currentBlock = await publicClient.getBlock();
    const deadline = currentBlock.timestamp + 3600n;

    // unauthorizedSigner가 서명
    const signature = await createSignature({
      signerWallet: unauthorizedSigner,
      userAddress: user1.account.address,
      locationId,
      nonce,
      deadline,
      chainId,
      contractAddress: travelLog.address,
    });

    const user1TravelLog = await viem.getContractAt(
      "TravelLog",
      travelLog.address,
      { client: { wallet: user1 } }
    );

    await assert.rejects(
      async () => {
        await user1TravelLog.write.recordVisit([
          locationId,
          "ipfs://photo",
          "메모",
          nonce,
          deadline,
          signature,
        ]);
      },
      (err: any) => {
        assert.match(err.message, /Invalid signature/);
        return true;
      }
    );
  });

  it("만료된 서명 거부: deadline이 지난 서명 제출 시 실패", async function () {
    const { travelLog, chainId } = await deployFixture();

    const locationId = 103n;
    const nonce = 1n;
    const currentBlock = await publicClient.getBlock();
    const deadline = currentBlock.timestamp - 10n; // 이미 만료된 과거 시간

    const signature = await createSignature({
      signerWallet: backendSigner,
      userAddress: user1.account.address,
      locationId,
      nonce,
      deadline,
      chainId,
      contractAddress: travelLog.address,
    });

    const user1TravelLog = await viem.getContractAt(
      "TravelLog",
      travelLog.address,
      { client: { wallet: user1 } }
    );

    await assert.rejects(
      async () => {
        await user1TravelLog.write.recordVisit([
          locationId,
          "ipfs://photo",
          "메모",
          nonce,
          deadline,
          signature,
        ]);
      },
      (err: any) => {
        assert.match(err.message, /Signature expired/);
        return true;
      }
    );
  });

  it("같은 서명 재사용 거부: 동일 nonce 재사용 시 실패", async function () {
    const { travelLog, chainId } = await deployFixture();

    const locationId = 104n;
    const nonce = 42n;
    const currentBlock = await publicClient.getBlock();
    const deadline = currentBlock.timestamp + 3600n;

    const signature = await createSignature({
      signerWallet: backendSigner,
      userAddress: user1.account.address,
      locationId,
      nonce,
      deadline,
      chainId,
      contractAddress: travelLog.address,
    });

    const user1TravelLog = await viem.getContractAt(
      "TravelLog",
      travelLog.address,
      { client: { wallet: user1 } }
    );

    // 첫 번째 호출은 성공
    await user1TravelLog.write.recordVisit([
      locationId,
      "ipfs://photo",
      "첫 번째 방문",
      nonce,
      deadline,
      signature,
    ]);

    // 동일한 nonce 및 서명으로 두 번째 호출 시 실패
    await assert.rejects(
      async () => {
        await user1TravelLog.write.recordVisit([
          locationId,
          "ipfs://photo",
          "동일 서명 재호출",
          nonce,
          deadline,
          signature,
        ]);
      },
      (err: any) => {
        assert.match(err.message, /Nonce already used/);
        return true;
      }
    );
  });

  it("다른 지갑이 남의 서명 사용 거부: 타인 지갑으로 발급된 서명 제출 시 실패", async function () {
    const { travelLog, chainId } = await deployFixture();

    const locationId = 105n;
    const nonce = 1n;
    const currentBlock = await publicClient.getBlock();
    const deadline = currentBlock.timestamp + 3600n;

    // user1을 대상으로 발급된 서명
    const signatureForUser1 = await createSignature({
      signerWallet: backendSigner,
      userAddress: user1.account.address,
      locationId,
      nonce,
      deadline,
      chainId,
      contractAddress: travelLog.address,
    });

    // user2가 해당 서명을 탈취하여 제출 시도
    const user2TravelLog = await viem.getContractAt(
      "TravelLog",
      travelLog.address,
      { client: { wallet: user2 } }
    );

    await assert.rejects(
      async () => {
        await user2TravelLog.write.recordVisit([
          locationId,
          "ipfs://photo",
          "도용 시도",
          nonce,
          deadline,
          signatureForUser1,
        ]);
      },
      (err: any) => {
        assert.match(err.message, /Invalid signature/);
        return true;
      }
    );
  });

  it("hasVisited 동작: 방문 전 false, 방문 후 true, 미방문 장소 false 확인", async function () {
    const { travelLog, chainId } = await deployFixture();

    const visitedLocation = 201n;
    const unvisitedLocation = 999n;
    const nonce = 10n;
    const currentBlock = await publicClient.getBlock();
    const deadline = currentBlock.timestamp + 3600n;

    // 방문 전 상태 검증
    const beforeStatus = await travelLog.read.hasVisited([
      user1.account.address,
      visitedLocation,
    ]);
    assert.equal(beforeStatus, false);

    const signature = await createSignature({
      signerWallet: backendSigner,
      userAddress: user1.account.address,
      locationId: visitedLocation,
      nonce,
      deadline,
      chainId,
      contractAddress: travelLog.address,
    });

    const user1TravelLog = await viem.getContractAt(
      "TravelLog",
      travelLog.address,
      { client: { wallet: user1 } }
    );

    await user1TravelLog.write.recordVisit([
      visitedLocation,
      "ipfs://visited",
      "방문 완료",
      nonce,
      deadline,
      signature,
    ]);

    // 방문 후 검증
    const afterStatus = await travelLog.read.hasVisited([
      user1.account.address,
      visitedLocation,
    ]);
    assert.equal(afterStatus, true);

    // 미방문 장소 검증
    const unvisitedStatus = await travelLog.read.hasVisited([
      user1.account.address,
      unvisitedLocation,
    ]);
    assert.equal(unvisitedStatus, false);
  });

  it("setSigner 동작: owner만 signer 주소를 변경할 수 있음", async function () {
    const { travelLog } = await deployFixture();

    assert.equal(
      (await travelLog.read.signer()).toLowerCase(),
      backendSigner.account.address.toLowerCase()
    );

    // non-owner(user1) 호출 시 revert
    const user1TravelLog = await viem.getContractAt(
      "TravelLog",
      travelLog.address,
      { client: { wallet: user1 } }
    );

    await assert.rejects(async () => {
      await user1TravelLog.write.setSigner([user2.account.address]);
    });

    // owner(deployer) 호출 시 정상 변경
    const deployerTravelLog = await viem.getContractAt(
      "TravelLog",
      travelLog.address,
      { client: { wallet: deployer } }
    );

    await deployerTravelLog.write.setSigner([user2.account.address]);
    assert.equal(
      (await travelLog.read.signer()).toLowerCase(),
      user2.account.address.toLowerCase()
    );
  });

  it("이벤트 검증: locationId 및 user indexed 필터링으로 피드 조회", async function () {
    const { travelLog, chainId } = await deployFixture();

    const locationA = 501n;
    const locationB = 502n;
    const currentBlock = await publicClient.getBlock();
    const deadline = currentBlock.timestamp + 3600n;

    const user1TravelLog = await viem.getContractAt(
      "TravelLog",
      travelLog.address,
      { client: { wallet: user1 } }
    );
    const user2TravelLog = await viem.getContractAt(
      "TravelLog",
      travelLog.address,
      { client: { wallet: user2 } }
    );

    // 1. user1 -> locationA 기록
    const sig1 = await createSignature({
      signerWallet: backendSigner,
      userAddress: user1.account.address,
      locationId: locationA,
      nonce: 101n,
      deadline,
      chainId,
      contractAddress: travelLog.address,
    });
    const tx1 = await user1TravelLog.write.recordVisit([
      locationA,
      "ipfs://locA-user1",
      "user1의 locationA 방문",
      101n,
      deadline,
      sig1,
    ]);
    await publicClient.waitForTransactionReceipt({ hash: tx1 });

    // 2. user2 -> locationA 기록
    const sig2 = await createSignature({
      signerWallet: backendSigner,
      userAddress: user2.account.address,
      locationId: locationA,
      nonce: 102n,
      deadline,
      chainId,
      contractAddress: travelLog.address,
    });
    const tx2 = await user2TravelLog.write.recordVisit([
      locationA,
      "ipfs://locA-user2",
      "user2의 locationA 방문",
      102n,
      deadline,
      sig2,
    ]);
    await publicClient.waitForTransactionReceipt({ hash: tx2 });

    // 3. user1 -> locationB 기록
    const sig3 = await createSignature({
      signerWallet: backendSigner,
      userAddress: user1.account.address,
      locationId: locationB,
      nonce: 103n,
      deadline,
      chainId,
      contractAddress: travelLog.address,
    });
    const tx3 = await user1TravelLog.write.recordVisit([
      locationB,
      "ipfs://locB-user1",
      "user1의 locationB 방문",
      103n,
      deadline,
      sig3,
    ]);
    await publicClient.waitForTransactionReceipt({ hash: tx3 });

    // [검증 1] locationId = locationA (피드 필터링): user1, user2 이벤트 2건 조회
    const feedEventsLocA = await publicClient.getContractEvents({
      address: travelLog.address,
      abi: travelLog.abi,
      eventName: "VisitRecorded",
      args: {
        locationId: locationA,
      },
      fromBlock: 0n,
    });
    assert.equal(feedEventsLocA.length, 2);
    assert.equal(feedEventsLocA[0].args.locationId, locationA);
    assert.equal(feedEventsLocA[0].args.user?.toLowerCase(), user1.account.address.toLowerCase());
    assert.equal(feedEventsLocA[0].args.memo, "user1의 locationA 방문");
    assert.equal(feedEventsLocA[1].args.locationId, locationA);
    assert.equal(feedEventsLocA[1].args.user?.toLowerCase(), user2.account.address.toLowerCase());
    assert.equal(feedEventsLocA[1].args.memo, "user2의 locationA 방문");

    // [검증 2] locationId = locationB 필터링: 1건만 조회
    const feedEventsLocB = await publicClient.getContractEvents({
      address: travelLog.address,
      abi: travelLog.abi,
      eventName: "VisitRecorded",
      args: {
        locationId: locationB,
      },
      fromBlock: 0n,
    });
    assert.equal(feedEventsLocB.length, 1);
    assert.equal(feedEventsLocB[0].args.locationId, locationB);
    assert.equal(feedEventsLocB[0].args.user?.toLowerCase(), user1.account.address.toLowerCase());

    // [검증 3] user = user1 필터링: user1이 남긴 2개 장소의 이벤트 조회
    const user1Events = await publicClient.getContractEvents({
      address: travelLog.address,
      abi: travelLog.abi,
      eventName: "VisitRecorded",
      args: {
        user: user1.account.address,
      },
      fromBlock: 0n,
    });
    assert.equal(user1Events.length, 2);

    // [검증 4] user = user2 AND locationId = locationA 복합 필터링: 1건 조회
    const specificEvent = await publicClient.getContractEvents({
      address: travelLog.address,
      abi: travelLog.abi,
      eventName: "VisitRecorded",
      args: {
        user: user2.account.address,
        locationId: locationA,
      },
      fromBlock: 0n,
    });
    assert.equal(specificEvent.length, 1);
    assert.equal(specificEvent[0].args.memo, "user2의 locationA 방문");
  });
});
