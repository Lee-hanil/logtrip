// LogTripCoupon Ignition 배포 결과를 shared/LogTripCoupon.json으로 내보낸다 (배포 스크립트도 마지막에 자동으로 함).
// 실행: npm run export:coupon                       (기본 배포 ID: base-sepolia-coupon-v1)
//       DEPLOYMENT_ID=<다른 ID> npm run export:coupon
import { COUPON_SHARED_FILE, exportCouponDeployment } from "./lib/couponDeployment.js";

try {
  const d = exportCouponDeployment();
  console.log(`[export] ${d.deploymentId} -> ${COUPON_SHARED_FILE}`);
  console.log(`[export] address     ${d.address}`);
  console.log(`[export] deployBlock ${d.deployBlock}`);
  console.log(`[export] chainId     ${d.chainId}`);
  console.log(`[export] admin       ${d.roles.admin}`);
  console.log(`[export] minter      ${d.roles.minter}`);
  console.log(`[export] redeemer    ${d.roles.redeemer}`);
} catch (err) {
  console.error(`[export] ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
