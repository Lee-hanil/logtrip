// StampAnchor 가스 측정 (로컬 hardhat 네트워크, 배포 없음)
// 실행: npm run gas:anchor
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { network } from "hardhat";
import { encodeFunctionData, keccak256, toHex, type Hex } from "viem";

const { viem } = await network.create();
const publicClient = await viem.getPublicClient();
const [admin, anchorer, user] = await viem.getWalletClients();

const LEAF_TYPES = ["uint256", "uint256", "address", "uint64", "bytes32"];
function treeOf(count: number) {
  const leaves = Array.from({ length: count }, (_, i) => [
    BigInt(i + 1),
    BigInt(100 + (i % 50)),
    user.account.address,
    BigInt(1_760_400_000 + i),
    i % 2 ? keccak256(toHex(`bafkrei${i}`)) : (`0x${"00".repeat(32)}` as Hex),
  ]);
  return { leaves, tree: StandardMerkleTree.of(leaves, LEAF_TYPES) };
}

const rows: { name: string; gas: bigint }[] = [];
const deployed = await viem.sendDeploymentTransaction("StampAnchor", [admin.account.address, anchorer.account.address]);
rows.push({
  name: "배포 (constructor, 역할 2개 부여)",
  gas: (await publicClient.waitForTransactionReceipt({ hash: deployed.deploymentTransaction.hash })).gasUsed,
});
const asAnchorer = await viem.getContractAt("StampAnchor", deployed.contract.address, { client: { wallet: anchorer } });

let day = 20261001;
for (const count of [1, 100, 10_000]) {
  const { leaves, tree } = treeOf(count);
  const hash = await asAnchorer.write.anchor([day, tree.root as Hex, count]);
  rows.push({ name: `anchor (잎 ${count.toLocaleString("en-US")}개, 잎 수와 무관)`, gas: (await publicClient.waitForTransactionReceipt({ hash })).gasUsed });
  // verify는 view라 사용자 가스는 없음. 운영자가 eth_call로 부를 때의 계산량 참고값
  const proof = tree.getProof(0) as Hex[];
  const gas = await publicClient.estimateGas({
    to: deployed.contract.address,
    data: encodeFunctionData({
      abi: deployed.contract.abi,
      functionName: "verify",
      args: [day, tree.leafHash(leaves[0]) as Hex, proof],
    }),
  });
  rows.push({ name: `verify view (증명 ${proof.length}개, eth_call 참고값)`, gas });
  day += 1;
}

const width = Math.max(...rows.map((row) => row.name.length));
console.log("\nStampAnchor 가스 사용량 (gasUsed)");
for (const row of rows) console.log(`${row.name.padEnd(width)}  ${row.gas.toLocaleString("en-US").padStart(10)}`);
