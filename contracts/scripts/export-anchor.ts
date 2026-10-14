// StampAnchor Ignition 배포 결과를 shared/StampAnchor.json으로 내보낸다 (배포 스크립트도 마지막에 자동으로 함).
// 실행: npm run export:anchor                       (기본 배포 ID: base-sepolia-anchor-v1)
//       DEPLOYMENT_ID=<다른 ID> npm run export:anchor
import { ANCHOR_SHARED_FILE, exportAnchorDeployment } from "./lib/anchorDeployment.js";

try {
  const d = exportAnchorDeployment();
  console.log(`[export] ${d.deploymentId} -> ${ANCHOR_SHARED_FILE}`);
  console.log(`[export] address     ${d.address}`);
  console.log(`[export] deployBlock ${d.deployBlock}`);
  console.log(`[export] chainId     ${d.chainId}`);
  console.log(`[export] admin       ${d.roles.admin}`);
  console.log(`[export] anchorer    ${d.roles.anchorer}`);
} catch (err) {
  console.error(`[export] ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
