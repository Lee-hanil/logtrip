// Ignition 배포 결과(ignition/deployments/<배포 ID>/)에서 LogTripCoupon 배포 정보를 읽고 shared/LogTripCoupon.json으로 내보낸다.
// 값은 모두 실제 배포 기록에서 읽고 하드코딩하지 않는다 (TravelLog의 lib/deployment.ts와 같은 방식).
import fs from "node:fs";
import path from "node:path";

import { CONTRACTS_DIR, ROOT_DIR } from "./deployment.js";

export const COUPON_DEPLOYMENT_ID = "base-sepolia-coupon-v1";
export const COUPON_SHARED_FILE = path.join(ROOT_DIR, "shared", "LogTripCoupon.json");
const FUTURE_ID = "LogTripCouponModule#LogTripCoupon";

export interface CouponDeployment {
  deploymentId: string;
  address: `0x${string}`;
  deployBlock: number;
  chainId: number;
  roles: { admin: `0x${string}`; minter: `0x${string}`; redeemer: `0x${string}` };
  abi: unknown[];
}

export function getCouponDeploymentId(): string {
  return process.env.DEPLOYMENT_ID?.trim() || COUPON_DEPLOYMENT_ID;
}

export function readCouponDeployment(deploymentId = getCouponDeploymentId()): CouponDeployment {
  const dir = path.join(CONTRACTS_DIR, "ignition", "deployments", deploymentId);
  if (!fs.existsSync(dir)) {
    throw new Error(`배포 결과 폴더가 없어요: ${dir}\n먼저 npm run deploy:coupon 으로 배포하거나 DEPLOYMENT_ID를 확인하세요.`);
  }

  const addresses = JSON.parse(fs.readFileSync(path.join(dir, "deployed_addresses.json"), "utf-8"));
  const address = addresses[FUTURE_ID];

  const journal = fs
    .readFileSync(path.join(dir, "journal.jsonl"), "utf-8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));

  const chainId = journal.find((e) => e.type === "DEPLOYMENT_INITIALIZE")?.chainId;
  // 생성자 인자: [admin, minter, redeemer, uri]
  const args = journal.find(
    (e) => e.type === "DEPLOYMENT_EXECUTION_STATE_INITIALIZE" && e.futureId === FUTURE_ID
  )?.constructorArgs;
  const deployBlock = journal.find(
    (e) => e.type === "TRANSACTION_CONFIRM" && e.futureId === FUTURE_ID && e.receipt?.contractAddress
  )?.receipt?.blockNumber;

  const artifactPath = path.join(dir, "artifacts", `${FUTURE_ID}.json`);
  const abi = fs.existsSync(artifactPath) ? JSON.parse(fs.readFileSync(artifactPath, "utf-8")).abi : null;

  const missing = [
    !address && "주소(deployed_addresses.json)",
    typeof chainId !== "number" && "chainId(journal)",
    !(Array.isArray(args) && args.length >= 3) && "역할 주소(journal 생성자 인자)",
    typeof deployBlock !== "number" && "배포 블록(journal 영수증)",
    !Array.isArray(abi) && `ABI(${artifactPath})`,
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(`배포 ID ${deploymentId}의 배포 기록에서 값을 찾지 못했어요: ${missing.join(", ")}`);
  }

  return {
    deploymentId,
    address,
    deployBlock,
    chainId,
    roles: { admin: args[0], minter: args[1], redeemer: args[2] },
    abi,
  };
}

/** shared/LogTripCoupon.json(백엔드·프론트가 읽는 단일 기준)과 LogTripCoupon.abi.json을 쓴다 */
export function exportCouponDeployment(deploymentId = getCouponDeploymentId()): CouponDeployment {
  const deployment = readCouponDeployment(deploymentId);
  const exportData = {
    contractName: "LogTripCoupon",
    deploymentId: deployment.deploymentId,
    address: deployment.address,
    deployBlock: deployment.deployBlock,
    chainId: deployment.chainId,
    roles: deployment.roles,
    exportedAt: new Date().toISOString(),
    abi: deployment.abi,
  };
  fs.mkdirSync(path.dirname(COUPON_SHARED_FILE), { recursive: true });
  fs.writeFileSync(COUPON_SHARED_FILE, JSON.stringify(exportData, null, 2) + "\n", "utf-8");
  fs.writeFileSync(
    path.join(path.dirname(COUPON_SHARED_FILE), "LogTripCoupon.abi.json"),
    JSON.stringify(deployment.abi, null, 2) + "\n",
    "utf-8"
  );
  return deployment;
}
