import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { privateKeyToAccount } from "viem/accounts";
import { createApp } from "../../backend/dist/app.js";

const TEST_SIGNER_KEY =
  "0x47e179ec3460c48e95613055da20dd574c6f5f4def61dd8ba4466d0e22234acd";

describe("Backend + Smart Contract Integration Test", async () => {
  const { viem } = await network.create();
  const publicClient = await viem.getPublicClient();
  const walletClients = await viem.getWalletClients();
  const [deployer, user1] = walletClients;

  const signerAccount = privateKeyToAccount(TEST_SIGNER_KEY);

  it("GPS 검증 백엔드에서 서명을 발급받아 TravelLog 온체인에 정상 기록되어야 함", async () => {
    // 1. TravelLog 컨트랙트 배포 (signer 주소를 백엔드 서명 계정으로 지정)
    const travelLog = await viem.deployContract("TravelLog", [
      signerAccount.address,
    ]);
    const chainId = BigInt(publicClient.chain.id);

    // v2: 명소를 지역에 등록해야 기록 가능 (경포해변 id 1 -> 테스트 지역 1)
    await travelLog.write.registerLocations([[1n], [1]]);

    // 2. 백엔드 Express 앱 생성 및 로컬 HTTP 서버 실행
    const app = createApp({
      signerPrivateKey: TEST_SIGNER_KEY,
      contractAddress: travelLog.address,
      chainId: Number(chainId),
      corsOrigin: "http://localhost:3000",
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addressInfo = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addressInfo.port}`;

    try {
      // 3. GET /locations 검증
      const locRes = await fetch(`${baseUrl}/locations`);
      assert.equal(locRes.status, 200);
      const locations = await locRes.json();
      assert.equal(locations.length, 44);
      assert.equal(locations.find((l: any) => l.id === 1)?.region, "강원");

      // 4. POST /verify-visit - 허용 반경(경포해변 lat: 37.8055, lng: 128.9078) 요청
      const verifyRes = await fetch(`${baseUrl}/verify-visit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userAddress: user1.account.address,
          locationId: 1, // 경포해변
          lat: 37.8055,
          lng: 128.9078,
        }),
      });

      assert.equal(verifyRes.status, 200);
      const verifyData = (await verifyRes.json()) as {
        nonce: string;
        deadline: number;
        signature: `0x${string}`;
      };

      assert.ok(verifyData.nonce);
      assert.ok(verifyData.deadline);
      assert.ok(verifyData.signature);

      // 5. 백엔드가 발급한 서명으로 TravelLog.sol의 recordVisit() 호출
      const user1Contract = await viem.getContractAt(
        "TravelLog",
        travelLog.address,
        { client: { wallet: user1 } }
      );

      const locationId = 1n;
      const photoIPFS = "ipfs://QmGyeongpoPhoto123";
      const memo = "백엔드 GPS 인증 완료 후 방문 기록!";

      // shared는 서명 대상이 아니므로 백엔드 signer.ts 변경 없이 그대로 통과해야 함
      const txHash = await user1Contract.write.recordVisit([
        locationId,
        photoIPFS,
        memo,
        true,
        BigInt(verifyData.nonce),
        BigInt(verifyData.deadline),
        verifyData.signature,
      ]);

      const receipt = await publicClient.waitForTransactionReceipt({
        hash: txHash,
      });
      assert.equal(receipt.status, "success");

      // 6. 온체인 상태 검증
      const hasVisited = await travelLog.read.hasVisited([
        user1.account.address,
        locationId,
      ]);
      assert.equal(hasVisited, true);

      const visitCount = await travelLog.read.getVisitCount([
        user1.account.address,
      ]);
      assert.equal(visitCount, 1n);

      const visit = await travelLog.read.getVisit([
        user1.account.address,
        0n,
      ]);
      assert.equal(visit.locationId, Number(locationId));
      assert.equal(visit.photoIPFS, photoIPFS);
      assert.equal(visit.memo, memo);
      assert.equal(visit.shared, true);

      // 7. 반경 100m 밖(서울역 좌표) 요청 시 403 Forbidden 검증
      const outOfRangeRes = await fetch(`${baseUrl}/verify-visit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userAddress: user1.account.address,
          locationId: 1,
          lat: 37.5559, // 서울역
          lng: 126.9723,
        }),
      });

      assert.equal(outOfRangeRes.status, 403);
      const outOfRangeData = (await outOfRangeRes.json()) as any;
      assert.ok(outOfRangeData.error);
      assert.ok(outOfRangeData.distanceMeters > 100);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
