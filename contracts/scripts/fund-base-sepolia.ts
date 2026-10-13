// Ethereum Sepolia의 기존 배포 계정(keystore SEPOLIA_PRIVATE_KEY)에서 Base 공식 L1StandardBridge.depositETHTo로
// Base Sepolia 역할 주소 3개에 가스비를 입금한다. 보내기 전에 계획을 보여주고 y를 입력해야 진행한다.
// 실행: npx hardhat run scripts/fund-base-sepolia.ts --network sepolia
// 받는 주소는 실행할 때 키에서 계산한다 (키 값은 출력하지 않고 주소만 출력):
//   ADMIN    ← Hardhat keystore BASE_SEPOLIA_ADMIN_KEY
//   MINTER   ← backend/.env MINTER_PRIVATE_KEY
//   REDEEMER ← backend/.env REDEEMER_PRIVATE_KEY
import readline from "node:readline/promises";
import { network } from "hardhat";
import { createPublicClient, formatEther, http, parseAbi, parseEther, type Address } from "viem";
import { baseSepolia } from "viem/chains";

import { ROLE_SOURCES, RoleKeyError, resolveRoleAddresses, type RoleAddresses } from "./lib/roleKeys.js";

// Base 공식 문서 "Base Contracts" > L1 Contract Addresses > Ethereum Testnet (Sepolia) > L1StandardBridge
// 출처: https://docs.base.org/base-chain/network-information/base-contracts (2026-10-13 확인, Sepolia에 코드 있음 확인)
const L1_STANDARD_BRIDGE: Address = "0xfd0Bf71F60660E2f608ed56e1659C450eB113120";

// 시그니처 출처: https://github.com/ethereum-optimism/optimism/blob/develop/packages/contracts-bedrock/src/L1/L1StandardBridge.sol
const BRIDGE_ABI = parseAbi(["function depositETHTo(address _to, uint32 _minGasLimit, bytes _extraData) payable"]);
// L2에서 입금 메시지를 실행할 최소 가스 (ETH 입금에 넉넉한 값)
const MIN_GAS_LIMIT = 200_000;

const SEPOLIA_CHAIN_ID = 11155111;
const BASE_SEPOLIA_RPC = "https://sepolia.base.org";
const POLL_INTERVAL_MS = 30_000;
const POLL_TIMEOUT_MS = 15 * 60_000;

const ROLES = [
  { label: "ADMIN", source: ROLE_SOURCES.admin, amount: parseEther("0.01") },
  { label: "MINTER", source: ROLE_SOURCES.minter, amount: parseEther("0.005") },
  { label: "REDEEMER", source: ROLE_SOURCES.redeemer, amount: parseEther("0.005") },
] as const;

function fail(message: string): never {
  console.error(`\n[fund] 중단: ${message}`);
  process.exit(1);
}

// 1. 받는 주소 계산 (scripts/lib/roleKeys.ts). 문제가 있으면 이름과 원인만 알려주고 중단
let roles: RoleAddresses;
try {
  roles = await resolveRoleAddresses();
} catch (err) {
  fail(err instanceof RoleKeyError ? err.message : String(err));
}
const recipients = [
  { ...ROLES[0], to: roles.admin },
  { ...ROLES[1], to: roles.minter },
  { ...ROLES[2], to: roles.redeemer },
];

// 2. Sepolia 연결 (keystore 비밀번호는 여기서 Hardhat이 물어봄)
const { viem } = await network.connect();
const publicClient = await viem.getPublicClient();
const [wallet] = await viem.getWalletClients();
const chainId = await publicClient.getChainId();
if (chainId !== SEPOLIA_CHAIN_ID) fail(`Sepolia(${SEPOLIA_CHAIN_ID})가 아니라 체인 ${chainId}에 연결됐어요. --network sepolia 로 실행하세요.`);
if (!(await publicClient.getCode({ address: L1_STANDARD_BRIDGE }))) fail(`브릿지 주소 ${L1_STANDARD_BRIDGE}에 컨트랙트가 없어요.`);

const sender = wallet.account.address;
const balance = await publicClient.getBalance({ address: sender });
const totalAmount = recipients.reduce((sum, r) => sum + r.amount, 0n);

// 3. 가스비 추정 (첫 입금 기준 × 3, 20% 여유)
const gasPerDeposit = await publicClient.estimateContractGas({
  account: sender,
  address: L1_STANDARD_BRIDGE,
  abi: BRIDGE_ABI,
  functionName: "depositETHTo",
  args: [recipients[0].to, MIN_GAS_LIMIT, "0x"],
  value: recipients[0].amount,
});
const { maxFeePerGas } = await publicClient.estimateFeesPerGas();
const gasCost = (gasPerDeposit * 3n * maxFeePerGas * 12n) / 10n;
const required = totalAmount + gasCost;

console.log("\n[fund] ── 계획 ──");
console.log(`보내는 계정 (Sepolia): ${sender}`);
console.log(`Sepolia 잔액:          ${formatEther(balance)} ETH`);
console.log(`브릿지 (L1StandardBridge): ${L1_STANDARD_BRIDGE}`);
for (const r of recipients) {
  console.log(`  → ${r.label.padEnd(8)} ${r.to}  ${formatEther(r.amount)} ETH (Base Sepolia, 주소 출처: ${r.source})`);
}
console.log(`보낼 합계:             ${formatEther(totalAmount)} ETH`);
console.log(`예상 가스비 (여유 포함): 약 ${formatEther(gasCost)} ETH`);
console.log(`필요한 잔액:           약 ${formatEther(required)} ETH`);

if (balance < required) {
  fail(`Sepolia 잔액이 부족해요. 약 ${formatEther(required)} ETH가 필요하고 ${formatEther(required - balance)} ETH가 모자라요.`);
}

// 4. 확인
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const answer = (await rl.question("\n이대로 보낼까요? 진행하려면 y 입력: ")).trim().toLowerCase();
rl.close();
if (answer !== "y") fail("y를 입력하지 않아 보내지 않았어요.");

// 도착 확인용: 보내기 전 Base Sepolia 잔액
const baseClient = createPublicClient({ chain: baseSepolia, transport: http(BASE_SEPOLIA_RPC) });
const startBalances = new Map<Address, bigint>();
for (const r of recipients) startBalances.set(r.to, await baseClient.getBalance({ address: r.to }));

// 5. 하나씩 입금 (실패하면 거기서 멈추고 보낸 것만 알려줌)
const sent: typeof recipients = [];
for (const r of recipients) {
  try {
    const hash = await wallet.writeContract({
      address: L1_STANDARD_BRIDGE,
      abi: BRIDGE_ABI,
      functionName: "depositETHTo",
      args: [r.to, MIN_GAS_LIMIT, "0x"],
      value: r.amount,
    });
    console.log(`\n[fund] ${r.label} 입금 전송: https://sepolia.etherscan.io/tx/${hash}`);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`트랜잭션 실패 (블록 ${receipt.blockNumber})`);
    console.log(`[fund] ${r.label} Sepolia 확정 (블록 ${receipt.blockNumber})`);
    sent.push(r);
  } catch (err) {
    const done = sent.map((s) => s.label).join(", ") || "없음";
    console.error(`\n[fund] ${r.label} 입금 실패: ${(err as Error).message?.split("\n")[0]}`);
    console.error(`[fund] 이미 보낸 역할: ${done}. 다시 실행하면 세 곳 모두 다시 보내니, 계획을 보고 n으로 멈추거나 금액을 확인하세요.`);
    if (sent.length === 0) process.exit(1);
    break;
  }
}

// 6. Base Sepolia 도착 확인 (30초 간격, 최대 15분)
console.log(`\n[fund] Base Sepolia 도착을 ${POLL_INTERVAL_MS / 1000}초마다 확인해요 (최대 ${POLL_TIMEOUT_MS / 60_000}분).`);
const waiting = new Set(sent.map((r) => r.to));
const deadline = Date.now() + POLL_TIMEOUT_MS;
while (waiting.size > 0 && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  for (const r of sent) {
    if (!waiting.has(r.to)) continue;
    try {
      const now = await baseClient.getBalance({ address: r.to });
      if (now >= startBalances.get(r.to)! + r.amount) {
        console.log(`[fund] ${r.label} 도착: ${r.to} 잔액 ${formatEther(now)} ETH`);
        waiting.delete(r.to);
      }
    } catch {
      console.log("[fund] Base Sepolia RPC 응답이 없어요. 다음 확인 때 다시 볼게요.");
    }
  }
  if (waiting.size > 0) console.log(`[fund] 아직 ${waiting.size}곳 대기 중이에요.`);
}

if (waiting.size === 0) {
  console.log("\n[fund] 모두 도착했어요.");
} else {
  const labels = sent.filter((r) => waiting.has(r.to)).map((r) => r.label).join(", ");
  console.log(`\n[fund] 15분 안에 도착하지 않았어요: ${labels}. 입금은 보통 몇 분이면 되지만 더 걸릴 수 있어요.`);
  console.log("[fund] https://sepolia.basescan.org 에서 주소를 직접 확인해 주세요.");
}
