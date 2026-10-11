// recordVisit 가스 측정 (로컬 hardhat 네트워크, 배포 없음, 기본 컴파일 프로필)
// 실행: npx hardhat run scripts/measure-gas.ts
// 사진 있음/없음을 각각 새 지갑으로 같은 순서로 보내고 receipt.gasUsed를 읽는다.
import { network } from "hardhat";
import { encodePacked, keccak256 } from "viem";

const MEMO = "오늘 바다 보며 커피 한 잔 했어요!"; // 20자 (공백 포함, UTF-8 46바이트)
const CID = "bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy"; // 59자 CIDv1

const { viem } = await network.create();
const publicClient = await viem.getPublicClient();
const [, signerWallet, userWithPhoto, userWithoutPhoto] = await viem.getWalletClients();
const chainId = BigInt(publicClient.chain.id);

const travelLog = await viem.deployContract("TravelLog", [signerWallet.account.address]);
// 지역 1 = 명소 1~4 (측정 중 완성되지 않음), 지역 2 = 명소 5 (방문하면 바로 완성)
await travelLog.write.registerLocations([[1n, 2n, 3n, 4n, 5n], [1, 1, 1, 1, 2]]);

let nonce = 0n;
async function measure(user: typeof userWithPhoto, locationId: bigint, photoIPFS: string): Promise<bigint> {
  const asUser = await viem.getContractAt("TravelLog", travelLog.address, { client: { wallet: user } });
  nonce += 1n;
  const deadline = (await publicClient.getBlock()).timestamp + 3600n;
  const hash = keccak256(
    encodePacked(
      ["address", "uint256", "uint256", "uint256", "uint256", "address"],
      [user.account.address, locationId, nonce, deadline, chainId, travelLog.address]
    )
  );
  const signature = await signerWallet.signMessage({ message: { raw: hash } });
  const tx = await asUser.write.recordVisit([locationId, photoIPFS, MEMO, true, nonce, deadline, signature]);
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  return receipt.gasUsed;
}

// 같은 조건 비교: 첫 방문 -> 다른 명소 -> 같은 명소 재방문 -> 지역을 완성하는 방문
const scenarios = [
  ["첫 방문", 1n],
  ["두 번째 방문(다른 명소)", 2n],
  ["같은 명소 재방문", 2n],
  ["지역을 완성하는 방문", 5n],
] as const;

console.log(`memo: ${MEMO.length}자 / ${new TextEncoder().encode(MEMO).length}바이트`);
for (const [label, locationId] of scenarios) {
  const withPhoto = await measure(userWithPhoto, locationId, CID);
  const withoutPhoto = await measure(userWithoutPhoto, locationId, "");
  console.log(`${label}\t사진 있음 ${withPhoto}\t사진 없음 ${withoutPhoto}`);
}
