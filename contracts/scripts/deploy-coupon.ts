// LogTripCoupon을 Base Sepolia에 Ignition으로 배포하고 shared/LogTripCoupon.json으로 내보낸다.
// 실행: npm run deploy:coupon   (= hardhat run --build-profile production scripts/deploy-coupon.ts --network baseSepolia)
// - 배포자 = ADMIN (keystore BASE_SEPOLIA_ADMIN_KEY). MINTER·REDEEMER 주소는 backend/.env 키에서 계산 (scripts/lib/roleKeys.ts)
// - 키 값은 출력하지 않고 주소만 보여준 뒤 y를 입력해야 배포한다
// - 같은 배포 ID로 다시 실행하면 Ignition이 이어서 하거나(중단된 경우) 이미 배포된 결과를 그대로 돌려준다
import readline from "node:readline/promises";
import { network } from "hardhat";
import { formatEther } from "viem";

import LogTripCouponModule from "../ignition/modules/LogTripCoupon.js";
import { COUPON_DEPLOYMENT_ID, COUPON_SHARED_FILE, exportCouponDeployment } from "./lib/couponDeployment.js";
import { ROLE_SOURCES, RoleKeyError, resolveRoleAddresses, type RoleAddresses } from "./lib/roleKeys.js";

const BASE_SEPOLIA_CHAIN_ID = 84532;

function fail(message: string): never {
  console.error(`\n[deploy] 중단: ${message}`);
  process.exit(1);
}

// 1. 역할 주소 계산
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

console.log("\n[deploy] ── 계획 ──");
console.log(`네트워크:       Base Sepolia (${chainId})`);
console.log(`배포 ID:        ${COUPON_DEPLOYMENT_ID}`);
console.log(`ADMIN (배포자): ${roles.admin}  잔액 ${formatEther(adminBalance)} ETH  (${ROLE_SOURCES.admin})`);
console.log(`MINTER:         ${roles.minter}  → MINTER_ROLE, CAMPAIGN_ROLE  (${ROLE_SOURCES.minter})`);
console.log(`REDEEMER:       ${roles.redeemer}  → REDEEMER_ROLE  (${ROLE_SOURCES.redeemer})`);
if (adminBalance === 0n) fail("ADMIN 잔액이 0이에요. npm run fund:base-sepolia 로 충전하세요.");

// 3. 확인
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const answer = (await rl.question("\n이대로 배포할까요? 진행하려면 y 입력: ")).trim().toLowerCase();
rl.close();
if (answer !== "y") fail("y를 입력하지 않아 배포하지 않았어요.");

// 4. 배포 (생성자에서 역할 4개 부여)
const { coupon } = await ignition.deploy(LogTripCouponModule, {
  parameters: { LogTripCouponModule: { admin: roles.admin, minter: roles.minter, redeemer: roles.redeemer } },
  deploymentId: COUPON_DEPLOYMENT_ID,
  displayUi: true,
});

// 5. 역할 확인 후 내보내기
const checks = [
  ["DEFAULT_ADMIN_ROLE", await coupon.read.DEFAULT_ADMIN_ROLE(), roles.admin],
  ["CAMPAIGN_ROLE", await coupon.read.CAMPAIGN_ROLE(), roles.minter],
  ["MINTER_ROLE", await coupon.read.MINTER_ROLE(), roles.minter],
  ["REDEEMER_ROLE", await coupon.read.REDEEMER_ROLE(), roles.redeemer],
] as const;
let ok = true;
for (const [name, role, account] of checks) {
  const has = await coupon.read.hasRole([role, account]);
  console.log(`[deploy] ${name.padEnd(18)} ${account} ${has ? "있음" : "없음"}`);
  if (!has) ok = false;
}
if (!ok) fail("역할이 기대와 달라요. 배포는 됐으니 Basescan에서 확인하세요.");

const exported = exportCouponDeployment(COUPON_DEPLOYMENT_ID);
console.log(`\n[deploy] 배포 완료: ${exported.address} (블록 ${exported.deployBlock})`);
console.log(`[deploy] https://sepolia.basescan.org/address/${exported.address}`);
console.log(`[deploy] ${COUPON_SHARED_FILE} 를 썼어요.`);
