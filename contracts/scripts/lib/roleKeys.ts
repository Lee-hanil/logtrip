// 역할 지갑 주소를 실행할 때 키에서 계산한다. 키는 이 안에서만 쓰고 주소만 돌려준다 (키 값은 출력·저장하지 않음).
//   ADMIN    ← Hardhat keystore BASE_SEPOLIA_ADMIN_KEY (hardhat.config.ts baseSepolia accounts[0])
//   MINTER   ← backend/.env MINTER_PRIVATE_KEY
//   REDEEMER ← backend/.env REDEEMER_PRIVATE_KEY
// 충전(fund-base-sepolia)과 쿠폰 배포(deploy-coupon) 스크립트가 함께 쓴다.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import hre from "hardhat";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const BACKEND_ENV_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../backend/.env");

export const ROLE_SOURCES = {
  admin: "keystore BASE_SEPOLIA_ADMIN_KEY",
  minter: "backend/.env MINTER_PRIVATE_KEY",
  redeemer: "backend/.env REDEEMER_PRIVATE_KEY",
} as const;

export interface RoleAddresses {
  admin: Address;
  minter: Address;
  redeemer: Address;
}

/** 키가 없거나 형식이 틀리면 문제 목록(이름과 원인만, 값 없음)을 담아 던짐 */
export class RoleKeyError extends Error {
  constructor(readonly problems: string[]) {
    super(`역할 키를 쓸 수 없어요.\n  - ${problems.join("\n  - ")}`);
    this.name = "RoleKeyError";
  }
}

function addressFromKey(value: string | undefined): Address | null {
  const trimmed = value?.trim() ?? "";
  const hex = (trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hex)) return null;
  try {
    return privateKeyToAccount(hex).address;
  } catch {
    return null;
  }
}

// 키가 왜 안 되는지 값은 빼고 원인만 (길이와 문자 종류만 알려줌)
function describeKeyProblem(value: string | undefined): string {
  if (value === undefined) return "backend/.env에 이 이름의 줄이 없어요 (철자, 앞의 # 주석, 루트 .env에만 있는지 확인)";
  const trimmed = value.trim();
  if (!trimmed) return "값이 비어 있어요";
  const body = trimmed.startsWith("0x") ? trimmed.slice(2) : trimmed;
  if (/[^0-9a-fA-F]/.test(body)) return `hex(0-9, a-f)가 아닌 문자가 있어요 (따옴표·공백·주소를 넣었는지 확인, 0x 뺀 길이 ${body.length}자)`;
  if (body.length !== 64) return `길이가 64자가 아니에요 (0x 뺀 길이 ${body.length}자${body.length === 40 ? ", 주소를 넣은 것 같아요" : ""})`;
  return "올바른 개인키가 아니에요 (secp256k1 범위 밖)";
}

/** ADMIN·MINTER·REDEEMER 주소. keystore 비밀번호는 Hardhat이 물어봄. 문제가 있으면 RoleKeyError */
export async function resolveRoleAddresses(): Promise<RoleAddresses> {
  const problems: string[] = [];

  let admin: Address | null = null;
  const baseSepoliaConfig = hre.config.networks.baseSepolia;
  const adminVariable =
    baseSepoliaConfig?.type === "http" && Array.isArray(baseSepoliaConfig.accounts) ? baseSepoliaConfig.accounts[0] : undefined;
  if (!adminVariable || typeof adminVariable === "string") {
    problems.push("BASE_SEPOLIA_ADMIN_KEY (hardhat.config.ts baseSepolia accounts 설정)");
  } else {
    try {
      admin = addressFromKey(await adminVariable.get());
    } catch {
      admin = null;
    }
    if (!admin) problems.push("BASE_SEPOLIA_ADMIN_KEY (keystore): 없거나 0x + 64자리 hex 개인키가 아니에요");
  }

  let backendEnv: Record<string, string | undefined> | null = null;
  if (!fs.existsSync(BACKEND_ENV_FILE)) {
    problems.push(`MINTER_PRIVATE_KEY, REDEEMER_PRIVATE_KEY: ${BACKEND_ENV_FILE} 파일이 없어요`);
  } else {
    try {
      backendEnv = parseEnv(fs.readFileSync(BACKEND_ENV_FILE, "utf-8"));
    } catch {
      problems.push("MINTER_PRIVATE_KEY, REDEEMER_PRIVATE_KEY: backend/.env를 읽지 못했어요 (파일 권한이나 형식 확인)");
    }
  }
  let minter: Address | null = null;
  let redeemer: Address | null = null;
  if (backendEnv) {
    minter = addressFromKey(backendEnv.MINTER_PRIVATE_KEY);
    if (!minter) problems.push(`MINTER_PRIVATE_KEY: ${describeKeyProblem(backendEnv.MINTER_PRIVATE_KEY)}`);
    redeemer = addressFromKey(backendEnv.REDEEMER_PRIVATE_KEY);
    if (!redeemer) problems.push(`REDEEMER_PRIVATE_KEY: ${describeKeyProblem(backendEnv.REDEEMER_PRIVATE_KEY)}`);
    backendEnv = null;
  }

  if (problems.length > 0) throw new RoleKeyError(problems);
  if (new Set([admin, minter, redeemer]).size !== 3) {
    throw new RoleKeyError(["역할 키 중 같은 키가 있어요. ADMIN, MINTER, REDEEMER는 서로 다른 키여야 해요."]);
  }
  return { admin: admin!, minter: minter!, redeemer: redeemer! };
}
