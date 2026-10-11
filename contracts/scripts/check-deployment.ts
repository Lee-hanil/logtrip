// 배포된 TravelLog v2 상태를 읽기만 해서 확인한다 (트랜잭션 없음).
// 실행: npx hardhat run scripts/check-deployment.ts --network sepolia
import fs from "node:fs";
import { network } from "hardhat";

import { SHARED_FILE, readDeployment } from "./lib/deployment.js";
import { loadRegionPlan, verifyRegistration } from "./lib/registration.js";

const deployment = readDeployment();
const plan = loadRegionPlan();

const { viem } = await network.connect();
const publicClient = await viem.getPublicClient();
const travelLog = await viem.getContractAt("TravelLog", deployment.address);

let ok = true;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const chainId = await publicClient.getChainId();
console.log(`[check] 배포 ID ${deployment.deploymentId}, 주소 ${deployment.address}, 배포 블록 ${deployment.deployBlock}`);
if (chainId !== deployment.chainId) {
  console.log(`[check] 체인 불일치: 연결 ${chainId}, 배포 기록 ${deployment.chainId}`);
  ok = false;
}

const onchainSigner = await travelLog.read.signer();
const signerMatch = same(onchainSigner, deployment.signer);
console.log(`[check] signer ${onchainSigner} (배포 시 ${deployment.signer}) ${signerMatch ? "같음" : "다름"}`);
if (!signerMatch) ok = false;

console.log(`[check] owner ${await travelLog.read.owner()}`);
const paused = await travelLog.read.paused();
console.log(`[check] paused ${paused}`);
if (paused) ok = false;

// shared/TravelLog.json이 이 배포를 가리키는지 (export 전이면 아직 v1을 가리키는 게 정상)
if (fs.existsSync(SHARED_FILE)) {
  const shared = JSON.parse(fs.readFileSync(SHARED_FILE, "utf-8"));
  const exported = same(String(shared.address ?? ""), deployment.address);
  console.log(
    exported
      ? `[check] shared/TravelLog.json이 이 배포를 가리켜요 (deployBlock ${shared.deployBlock})`
      : `[check] shared/TravelLog.json은 아직 ${shared.address}를 가리켜요. 프론트를 v2로 바꾼 뒤 npm run export:shared 하세요.`
  );
  if (exported && (shared.deployBlock !== deployment.deployBlock || !same(String(shared.signer), onchainSigner))) {
    console.log("[check] shared의 deployBlock 또는 signer가 실제 값과 달라요. npm run export:shared 를 다시 하세요.");
    ok = false;
  }
}

if (!(await verifyRegistration(travelLog, plan))) ok = false;

console.log(ok ? "\n[check] 모두 정상이에요." : "\n[check] 확인이 필요한 항목이 있어요.");
if (!ok) process.exitCode = 1;
