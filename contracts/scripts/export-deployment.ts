// Ignition 배포 결과를 shared/TravelLog.json(백엔드와 프론트가 읽는 단일 기준)으로 내보낸다.
// 실행: npm run export:shared                      (기본 배포 ID: sepolia-v2)
//       DEPLOYMENT_ID=chain-11155111 npm run export:shared   (v1)
import fs from "node:fs";
import path from "node:path";

import { SHARED_FILE, readDeployment } from "./lib/deployment.js";

function main() {
  const deployment = readDeployment();

  const exportData = {
    contractName: "TravelLog",
    deploymentId: deployment.deploymentId,
    address: deployment.address,
    deployBlock: deployment.deployBlock,
    chainId: deployment.chainId,
    signer: deployment.signer,
    exportedAt: new Date().toISOString(),
    abi: deployment.abi,
  };

  fs.mkdirSync(path.dirname(SHARED_FILE), { recursive: true });
  fs.writeFileSync(SHARED_FILE, JSON.stringify(exportData, null, 2) + "\n", "utf-8");

  // 순수 ABI만 필요한 경우를 위해 TravelLog.abi.json 도 함께 갱신
  const abiFile = path.join(path.dirname(SHARED_FILE), "TravelLog.abi.json");
  fs.writeFileSync(abiFile, JSON.stringify(deployment.abi, null, 2) + "\n", "utf-8");

  console.log(`[export] ${deployment.deploymentId} -> ${SHARED_FILE}`);
  console.log(`[export] address     ${deployment.address}`);
  console.log(`[export] deployBlock ${deployment.deployBlock}`);
  console.log(`[export] chainId     ${deployment.chainId}`);
  console.log(`[export] signer      ${deployment.signer} (배포 시 생성자 인자. 이후 setSigner로 바꿨다면 npm run check:sepolia로 확인)`);
}

try {
  main();
} catch (err) {
  console.error(`[export] ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
