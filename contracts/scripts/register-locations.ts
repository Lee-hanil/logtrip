// backend/data의 명소를 TravelLog v2에 지역별로 등록한다 (owner 전용, 다시 실행해도 안전).
// 실행: npx hardhat run scripts/register-locations.ts --network sepolia
//       (배포 키와 RPC는 Hardhat keystore의 SEPOLIA_PRIVATE_KEY, SEPOLIA_RPC_URL)
import { network } from "hardhat";

import { readDeployment } from "./lib/deployment.js";
import { loadRegionPlan, verifyRegistration } from "./lib/registration.js";

// 한 트랜잭션에 보낼 최대 명소 수 (지금 44곳이면 1번)
const BATCH_SIZE = 100;

const deployment = readDeployment();
const plan = loadRegionPlan();

const { viem } = await network.connect();
const publicClient = await viem.getPublicClient();
const [owner] = await viem.getWalletClients();

const chainId = await publicClient.getChainId();
if (chainId !== deployment.chainId) {
  throw new Error(`연결한 네트워크(chainId ${chainId})가 배포 기록(${deployment.chainId})과 달라요. --network sepolia 를 붙였는지 확인하세요.`);
}

const travelLog = await viem.getContractAt("TravelLog", deployment.address);
const onchainOwner = await travelLog.read.owner();
if (onchainOwner.toLowerCase() !== owner.account.address.toLowerCase()) {
  throw new Error(`연결한 지갑 ${owner.account.address}은 owner(${onchainOwner})가 아니에요. keystore의 SEPOLIA_PRIVATE_KEY를 확인하세요.`);
}

console.log(`[register] ${deployment.deploymentId} ${deployment.address} (owner ${owner.account.address})`);

// 이미 같은 지역으로 등록된 명소는 건너뜀
const pending: { locationId: bigint; regionId: number }[] = [];
for (const region of plan) {
  for (const id of region.locationIds) {
    const current = await travelLog.read.regionOf([BigInt(id)]);
    if (current !== region.regionId) pending.push({ locationId: BigInt(id), regionId: region.regionId });
  }
}
console.log(`[register] 등록할 명소 ${pending.length}곳 (이미 등록된 곳은 건너뜀)`);

for (let i = 0; i < pending.length; i += BATCH_SIZE) {
  const batch = pending.slice(i, i + BATCH_SIZE);
  const hash = await travelLog.write.registerLocations(
    [batch.map((b) => b.locationId), batch.map((b) => b.regionId)],
    { account: owner.account }
  );
  console.log(`[register] tx ${hash} (${batch.length}곳) 확정 대기 중`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`트랜잭션 ${hash}이 실패했어요.`);
  console.log(`[register] 확정: 블록 ${receipt.blockNumber}, 가스 ${receipt.gasUsed}`);
}

const ok = await verifyRegistration(travelLog, plan);
if (!ok) process.exitCode = 1;
