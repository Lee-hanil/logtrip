// LogTripCoupon 함수별 가스 측정 (로컬 hardhat 네트워크, 배포 없음)
// 실행: npm run gas:coupon
import { network } from "hardhat";
import { keccak256, toHex, type Hex } from "viem";

const { viem, networkHelpers } = await network.create();
const publicClient = await viem.getPublicClient();
const [admin, minter, redeemer, user1, user2] = await viem.getWalletClients();

let opSeq = 0;
const nextOp = (): Hex => keccak256(toHex(`gas-op-${++opSeq}`));
const MERCHANT = keccak256(toHex("merchant"));

const rows: { name: string; gas: bigint }[] = [];
async function measure(name: string, tx: Promise<Hex>) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash: await tx });
  rows.push({ name, gas: receipt.gasUsed });
}

const deployHash = await viem.sendDeploymentTransaction("LogTripCoupon", [
  admin.account.address,
  minter.account.address,
  redeemer.account.address,
  "https://logtrip.example/coupons/{id}.json",
]);
const deployReceipt = await publicClient.waitForTransactionReceipt({ hash: deployHash.deploymentTransaction.hash });
rows.push({ name: "배포 (constructor, 역할 4개 부여)", gas: deployReceipt.gasUsed });
const coupon = deployHash.contract;

const asMinter = await viem.getContractAt("LogTripCoupon", coupon.address, { client: { wallet: minter } });
const asRedeemer = await viem.getContractAt("LogTripCoupon", coupon.address, { client: { wallet: redeemer } });
const now = await networkHelpers.time.latest();
const [s, e, r] = [now, now + 86_400, now + 172_800];

await measure("createCampaign", asMinter.write.createCampaign([1n, MERCHANT, 1, 100, s, e, r]));
await asMinter.write.createCampaign([2n, MERCHANT, 1, 100, s, e, r]);
await measure("updateCampaign", asMinter.write.updateCampaign([1n, 200, s, e, r, true]));
await measure("issue (그 캠페인을 처음 받는 사용자)", asMinter.write.issue([user1.account.address, 1n, nextOp()]));
await measure("issue (이미 1개 이상 가진 사용자)", asMinter.write.issue([user1.account.address, 1n, nextOp()]));
await asMinter.write.issue([user2.account.address, 1n, nextOp()]);
await measure("swap", asMinter.write.swap([user1.account.address, 1n, 2n, nextOp()]));
await measure("redeem", asRedeemer.write.redeem([user1.account.address, 1n, nextOp()]));
await measure("redeem (마지막 1개)", asRedeemer.write.redeem([user1.account.address, 2n, nextOp()]));
await measure("pause", coupon.write.pause());
await measure("unpause", coupon.write.unpause());
await measure("setURI", coupon.write.setURI(["ipfs://bafy-example/{id}.json"]));

const width = Math.max(...rows.map((row) => row.name.length));
console.log("\nLogTripCoupon 가스 사용량 (gasUsed)");
for (const row of rows) console.log(`${row.name.padEnd(width)}  ${row.gas.toLocaleString("en-US").padStart(10)}`);
