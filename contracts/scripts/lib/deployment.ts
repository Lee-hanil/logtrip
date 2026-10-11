// Ignition 배포 결과(ignition/deployments/<배포 ID>/)에서 TravelLog 배포 정보를 읽는다.
// export, 등록, 확인 스크립트가 함께 쓴다. 값은 모두 실제 배포 기록에서 읽고 하드코딩하지 않는다.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const CONTRACTS_DIR = path.resolve(__dirname, "../..");
export const ROOT_DIR = path.resolve(CONTRACTS_DIR, "..");
export const SHARED_FILE = path.join(ROOT_DIR, "shared", "TravelLog.json");

// v2부터 새 배포 ID를 써서 v1(chain-11155111)과 섞이지 않게 함
export const DEFAULT_DEPLOYMENT_ID = "sepolia-v2";
const FUTURE_ID = "TravelLogModule#TravelLog";

export interface TravelLogDeployment {
  deploymentId: string;
  address: `0x${string}`;
  deployBlock: number;
  chainId: number;
  signer: `0x${string}`;
  abi: unknown[];
}

export function getDeploymentId(): string {
  return process.env.DEPLOYMENT_ID?.trim() || DEFAULT_DEPLOYMENT_ID;
}

export function readDeployment(deploymentId = getDeploymentId()): TravelLogDeployment {
  const dir = path.join(CONTRACTS_DIR, "ignition", "deployments", deploymentId);
  if (!fs.existsSync(dir)) {
    throw new Error(
      `배포 결과 폴더가 없어요: ${dir}\n먼저 npm run deploy:sepolia 로 배포하거나 DEPLOYMENT_ID를 확인하세요.`
    );
  }

  const addresses = JSON.parse(fs.readFileSync(path.join(dir, "deployed_addresses.json"), "utf-8"));
  const address = addresses[FUTURE_ID];

  const journal = fs
    .readFileSync(path.join(dir, "journal.jsonl"), "utf-8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));

  const chainId = journal.find((e) => e.type === "DEPLOYMENT_INITIALIZE")?.chainId;
  const signer = journal.find(
    (e) => e.type === "DEPLOYMENT_EXECUTION_STATE_INITIALIZE" && e.futureId === FUTURE_ID
  )?.constructorArgs?.[0];
  const deployBlock = journal.find(
    (e) => e.type === "TRANSACTION_CONFIRM" && e.futureId === FUTURE_ID && e.receipt?.contractAddress
  )?.receipt?.blockNumber;

  const artifactPath = path.join(dir, "artifacts", `${FUTURE_ID}.json`);
  const abi = fs.existsSync(artifactPath) ? JSON.parse(fs.readFileSync(artifactPath, "utf-8")).abi : null;

  const missing = [
    !address && "주소(deployed_addresses.json)",
    typeof chainId !== "number" && "chainId(journal)",
    !signer && "signer(journal 생성자 인자)",
    typeof deployBlock !== "number" && "배포 블록(journal 영수증)",
    !Array.isArray(abi) && `ABI(${artifactPath})`,
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(`배포 ID ${deploymentId}의 배포 기록에서 값을 찾지 못했어요: ${missing.join(", ")}`);
  }

  return { deploymentId, address, deployBlock, chainId, signer, abi };
}
