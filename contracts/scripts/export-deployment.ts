import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT_DIR = path.resolve(__dirname, "../..");
const CONTRACTS_DIR = path.resolve(__dirname, "..");
const SHARED_DIR = path.join(ROOT_DIR, "shared");

function findDeployedAddress(): string | null {
  // 1. 환경 변수로 지정된 경우 우선 사용
  if (process.env.CONTRACT_ADDRESS) {
    return process.env.CONTRACT_ADDRESS;
  }

  // 2. CLI 인자로 지정된 경우 (예: --address 0x...)
  const addrArgIndex = process.argv.indexOf("--address");
  if (addrArgIndex !== -1 && process.argv[addrArgIndex + 1]) {
    return process.argv[addrArgIndex + 1];
  }

  // 3. ignition/deployments/ 하위에서 deployed_addresses.json 탐색
  const deploymentsDir = path.join(CONTRACTS_DIR, "ignition", "deployments");
  if (!fs.existsSync(deploymentsDir)) {
    return null;
  }

  const entries = fs.readdirSync(deploymentsDir, { withFileTypes: true });

  // Sepolia (chain-11155111) 우선 확인
  const candidates = entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort((a, b) => (a.includes("11155111") ? -1 : b.includes("11155111") ? 1 : 0));

  for (const dirName of candidates) {
    const deployedFilePath = path.join(deploymentsDir, dirName, "deployed_addresses.json");
    if (fs.existsSync(deployedFilePath)) {
      try {
        const deployedJson = JSON.parse(fs.readFileSync(deployedFilePath, "utf-8"));
        const address = deployedJson["TravelLogModule#TravelLog"];
        if (address) {
          console.log(`[export] 배포 주소 발견: ${address} (${dirName})`);
          return address;
        }
      } catch (err) {
        console.warn(`[export] 파일 읽기 실패: ${deployedFilePath}`);
      }
    }
  }

  return null;
}

async function main() {
  const artifactPath = path.join(
    CONTRACTS_DIR,
    "artifacts",
    "contracts",
    "TravelLog.sol",
    "TravelLog.json"
  );

  if (!fs.existsSync(artifactPath)) {
    console.error(`[export] 아티팩트를 찾을 수 없습니다: ${artifactPath}`);
    console.error("먼저 'npx hardhat compile'을 실행해 주세요.");
    process.exit(1);
  }

  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf-8"));
  const deployedAddress = findDeployedAddress();

  if (!fs.existsSync(SHARED_DIR)) {
    fs.mkdirSync(SHARED_DIR, { recursive: true });
    console.log(`[export] shared/ 디렉토리 생성됨: ${SHARED_DIR}`);
  }

  const exportData = {
    contractName: "TravelLog",
    address: deployedAddress ?? "NOT_DEPLOYED",
    network: "sepolia",
    chainId: 11155111,
    signer: "0xCb9419767D766A36f7515A40842c26367cf83a23",
    exportedAt: new Date().toISOString(),
    abi: artifact.abi,
  };

  const outputFilePath = path.join(SHARED_DIR, "TravelLog.json");
  fs.writeFileSync(outputFilePath, JSON.stringify(exportData, null, 2), "utf-8");
  console.log(`[export] 컨트랙트 정보 및 ABI 내보내기 완료: ${outputFilePath}`);

  // 순수 ABI만 필요한 경우를 위해 TravelLog.abi.json 도 별도 생성
  const abiFilePath = path.join(SHARED_DIR, "TravelLog.abi.json");
  fs.writeFileSync(abiFilePath, JSON.stringify(artifact.abi, null, 2), "utf-8");
  console.log(`[export] 순수 ABI 내보내기 완료: ${abiFilePath}`);

  if (!deployedAddress) {
    console.warn("\n[주의] 아직 Sepolia에 배포된 주소가 감지되지 않아 address가 'NOT_DEPLOYED'로 설정되었습니다.");
    console.warn("배포 완료 후 다시 실행하거나, 다음과 같이 주소를 직접 전달할 수 있습니다:");
    console.warn("  CONTRACT_ADDRESS=0x... npx hardhat run scripts/export-deployment.ts");
    console.warn("  또는: npx hardhat run scripts/export-deployment.ts -- --address 0x...\n");
  }
}

main().catch((err) => {
  console.error("[export] 오류 발생:", err);
  process.exit(1);
});
