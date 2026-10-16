import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  toBytes,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

import type { CouponDeployment } from "../config.js";

/**
 * LogTripCoupon 온체인 호출 (MINTER 지갑). 테스트는 가짜를 주입하고 실제 네트워크는 부르지 않음.
 * 보내기 전에 시뮬레이션해서 커스텀 에러 이름을 받고, 되돌려질 트랜잭션은 보내지 않음.
 */
export type SendResult =
  | { ok: true; txHash: Hex }
  // 컨트랙트가 거부 (OperationAlreadyUsed, SoldOut, CampaignExists …)
  | { ok: false; kind: "revert"; error: string }
  // RPC·네트워크 오류: 다시 시도할 수 있음
  | { ok: false; kind: "network"; message: string };

export type ReceiptState = "success" | "reverted" | "pending";

export interface CreateCampaignArgs {
  tokenId: bigint;
  merchantId: Hex;
  tier: number;
  maxSupply: number;
  startsAt: number;
  endsAt: number;
  redeemEndsAt: number;
}

export interface CouponChain {
  minterAddress: Address;
  createCampaign(args: CreateCampaignArgs): Promise<SendResult>;
  issue(to: Address, tokenId: bigint, opId: Hex): Promise<SendResult>;
  // 운영자 교환: fromToken 1개 소각 + toToken 1개 발급 (같은 등급, 둘 다 발급 기간 안)
  swap(user: Address, fromTokenId: bigint, toTokenId: bigint, opId: Hex): Promise<SendResult>;
  // timeoutMs 안에 영수증이 없으면 pending
  receipt(txHash: Hex, timeoutMs: number): Promise<ReceiptState>;
  isOperationUsed(opId: Hex): Promise<boolean>;
  campaignExists(tokenId: bigint): Promise<boolean>;
  minterBalance(): Promise<bigint>;
}

/** 쿠폰 사용(소각)은 REDEEMER 키 전용 (MINTER와 nonce가 섞이지 않게 별도 클라이언트) */
export interface RedeemerChain {
  redeemerAddress: Address;
  redeem(user: Address, tokenId: bigint, opId: Hex): Promise<SendResult>;
  receipt(txHash: Hex, timeoutMs: number): Promise<ReceiptState>;
  isOperationUsed(opId: Hex): Promise<boolean>;
  redeemerBalance(): Promise<bigint>;
}

export const TIER_INDEX = { LIGHT: 0, MEAL: 1, STAY: 2, SPECIAL: 3 } as const;

/** 가게 식별자 bytes32: DB 가게 id에서 결정적으로 (개인정보 없음) */
export function merchantIdOf(merchantDbId: number): Hex {
  return keccak256(toBytes(`logtrip:merchant:${merchantDbId}`));
}

/** 쿠폰 작업 id bytes32 (claimId·swapId·redeemId) */
export function operationIdOf(uuid: string): Hex {
  return keccak256(toBytes(`logtrip:op:${uuid}`));
}

export function basescanTxUrl(txHash: string): string {
  return `https://sepolia.basescan.org/tx/${txHash}`;
}

// 에러 체인에서 컨트랙트 커스텀 에러 이름 (없으면 null)
export function revertName(error: unknown): string | null {
  if (!(error instanceof BaseError)) return null;
  const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
  if (!(reverted instanceof ContractFunctionRevertedError)) return null;
  return reverted.data?.errorName ?? reverted.reason ?? "Reverted";
}

// 키나 URL이 섞이지 않게 짧은 메시지만
export function shortMessage(error: unknown): string {
  const message = error instanceof BaseError ? error.shortMessage : error instanceof Error ? error.message : String(error);
  return message.split("\n")[0].slice(0, 200);
}

function createViemBase(options: { rpcUrl: string; privateKey: string; deployment: CouponDeployment }) {
  const key = options.privateKey.trim();
  const account = privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as Hex);
  if (options.deployment.chainId !== baseSepolia.id) {
    throw new Error(`LogTripCoupon chainId ${options.deployment.chainId}가 Base Sepolia(${baseSepolia.id})가 아니에요.`);
  }
  const transport = http(options.rpcUrl, { timeout: 15_000 });
  const publicClient = createPublicClient({ chain: baseSepolia, transport });
  const walletClient = createWalletClient({ chain: baseSepolia, transport, account });
  const contract = { address: options.deployment.address, abi: options.deployment.abi as Abi };

  async function send(functionName: string, args: readonly unknown[]): Promise<SendResult> {
    try {
      const { request } = await publicClient.simulateContract({ ...contract, functionName, args, account });
      const txHash = await walletClient.writeContract(request);
      return { ok: true, txHash };
    } catch (error) {
      const name = revertName(error);
      if (name) return { ok: false, kind: "revert", error: name };
      return { ok: false, kind: "network", message: shortMessage(error) };
    }
  }
  async function receipt(txHash: Hex, timeoutMs: number): Promise<ReceiptState> {
    try {
      const r = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: timeoutMs });
      return r.status === "success" ? "success" : "reverted";
    } catch {
      return "pending";
    }
  }
  async function isOperationUsed(opId: Hex) {
    return (await publicClient.readContract({ ...contract, functionName: "isOperationUsed", args: [opId] })) as boolean;
  }
  return { account, publicClient, contract, send, receipt, isOperationUsed };
}

export function createViemCouponChain(options: { rpcUrl: string; minterPrivateKey: string; deployment: CouponDeployment }): CouponChain {
  const base = createViemBase({ rpcUrl: options.rpcUrl, privateKey: options.minterPrivateKey, deployment: options.deployment });
  return {
    minterAddress: base.account.address,
    createCampaign: (a) =>
      base.send("createCampaign", [a.tokenId, a.merchantId, a.tier, a.maxSupply, a.startsAt, a.endsAt, a.redeemEndsAt]),
    issue: (to, tokenId, opId) => base.send("issue", [to, tokenId, opId]),
    swap: (user, fromTokenId, toTokenId, opId) => base.send("swap", [user, fromTokenId, toTokenId, opId]),
    receipt: base.receipt,
    isOperationUsed: base.isOperationUsed,
    async campaignExists(tokenId) {
      const campaign = (await base.publicClient.readContract({ ...base.contract, functionName: "campaigns", args: [tokenId] })) as readonly unknown[];
      // 없는 캠페인은 startsAt(7번째 값)이 0
      return Number(campaign[7]) !== 0;
    },
    minterBalance: () => base.publicClient.getBalance({ address: base.account.address }),
  };
}

export function createViemRedeemerChain(options: { rpcUrl: string; redeemerPrivateKey: string; deployment: CouponDeployment }): RedeemerChain {
  const base = createViemBase({ rpcUrl: options.rpcUrl, privateKey: options.redeemerPrivateKey, deployment: options.deployment });
  return {
    redeemerAddress: base.account.address,
    redeem: (user, tokenId, opId) => base.send("redeem", [user, tokenId, opId]),
    receipt: base.receipt,
    isOperationUsed: base.isOperationUsed,
    redeemerBalance: () => base.publicClient.getBalance({ address: base.account.address }),
  };
}
