// StampAnchor를 Base Sepolia에 Ignition으로 배포하고 shared/StampAnchor.json으로 내보낸다.
// 실행: npm run deploy:anchor   (= hardhat run --build-profile production scripts/deploy-anchor.ts --network baseSepolia)
// - 배포자 = ADMIN (keystore BASE_SEPOLIA_ADMIN_KEY). ANCHOR_ROLE은 MINTER 지갑 (backend/.env MINTER_PRIVATE_KEY에서 주소 계산, 새 키 없음)
// - 키 값은 출력하지 않고 주소만 보여준 뒤 y를 입력해야 배포한다
// - 같은 배포 ID로 다시 실행하면 Ignition이 이어서 하거나(중단된 경우) 이미 배포된 결과를 그대로 돌려준다
import readline from "node:readline/promises";
import { network } from "hardhat";
import { formatEther } from "viem";

import StampAnchorModule from "../ignition/modules/StampAnchor.js";
import { ANCHOR_DEPLOYMENT_ID, ANCHOR_SHARED_FILE, exportAnchorDeployment } from "./lib/anchorDeployment.js";
import { ROLE_SOURCES, RoleKeyError, resolveRoleAddresses, type RoleAddresses } from "./lib/roleKeys.js";

const BASE_SEPOLIA_CHAIN_ID = 84532;

function fail(message: string): never {
  console.error(`\n[deploy] 중단: ${message}`);
  process.exit(1);
}

// 1. 역할 주소 계산 (REDEEMER는 쓰지 않지만 키 확인은 같은 함수로)
let roles: RoleAddresses;
try {
  roles = await resolveRoleAddresses();
} catch (err) {
  fail(err instanceof RoleKeyError ? err.message : String(err));
}

// 2. Base Sepolia 연결 (배포자 = baseSepolia accounts[0] = ADMIN 키)
const { viem, ignition } = await network.connect();
const publicClient = await viem.getPublicClient();
const [deployer] = await viem.getWalletClients();
const chainId = await publicClient.getChainId();
if (chainId !== BASE_SEPOLIA_CHAIN_ID) fail(`Base Sepolia(${BASE_SEPOLIA_CHAIN_ID})가 아니라 체인 ${chainId}에 연결됐어요. --network baseSepolia 로 실행하세요.`);
if (deployer.account.address.toLowerCase() !== roles.admin.toLowerCase()) {
  fail(`배포 계정 ${deployer.account.address}이 ADMIN 주소와 달라요. hardhat.config.ts baseSepolia accounts를 확인하세요.`);
}
const adminBalance = await publicClient.getBalance({ address: roles.admin });
const minterBalance = await publicClient.getBalance({ address: roles.minter });

console.log("\n[deploy] ── 계획 ──");
console.log(`네트워크:       Base Sepolia (${chainId})`);
console.log(`배포 ID:        ${ANCHOR_DEPLOYMENT_ID}`);
console.log(`ADMIN (배포자): ${roles.admin}  잔액 ${formatEther(adminBalance)} ETH  (${ROLE_SOURCES.admin})`);
console.log(`ANCHOR (MINTER):${roles.minter}  잔액 ${formatEther(minterBalance)} ETH  → ANCHOR_ROLE  (${ROLE_SOURCES.minter})`);
if (adminBalance === 0n) fail("ADMIN 잔액이 0이에요. npm run fund:base-sepolia 로 충전하세요.");
if (minterBalance === 0n) console.warn("[deploy] 주의: MINTER 잔액이 0이에요. 배포는 되지만 매일 고정이 실패해요. npm run fund:base-sepolia 로 충전하세요.");

// 3. 확인
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const answer = (await rl.question("\n이대로 배포할까요? 진행하려면 y 입력: ")).trim().toLowerCase();
rl.close();
if (answer !== "y") fail("y를 입력하지 않아 배포하지 않았어요.");

// 4. 배포 (생성자에서 역할 2개 부여)
const { stampAnchor } = await ignition.deploy(StampAnchorModule, {
  parameters: { StampAnchorModule: { admin: roles.admin, anchorer: roles.minter } },
  deploymentId: ANCHOR_DEPLOYMENT_ID,
  displayUi: true,
});

// 5. 역할 확인 후 내보내기
const checks = [
  ["DEFAULT_ADMIN_ROLE", await stampAnchor.read.DEFAULT_ADMIN_ROLE(), roles.admin],
  ["ANCHOR_ROLE", await stampAnchor.read.ANCHOR_ROLE(), roles.minter],
] as const;
let ok = true;
for (const [name, role, account] of checks) {
  const has = await stampAnchor.read.hasRole([role, account]);
  console.log(`[deploy] ${name.padEnd(18)} ${account} ${has ? "있음" : "없음"}`);
  if (!has) ok = false;
}
if (!ok) fail("역할이 기대와 달라요. 배포는 됐으니 Basescan에서 확인하세요.");

const exported = exportAnchorDeployment(ANCHOR_DEPLOYMENT_ID);
console.log(`\n[deploy] 배포 완료: ${exported.address} (블록 ${exported.deployBlock})`);
console.log(`[deploy] https://sepolia.basescan.org/address/${exported.address}`);
console.log(`[deploy] ${ANCHOR_SHARED_FILE} 를 썼어요. 백엔드를 다시 시작하면 매일 고정이 켜져요.`);
