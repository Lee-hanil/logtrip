import { createPublicClient, createWalletClient, http, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

import type { AnchorDeployment } from "../config.js";
import { revertName, shortMessage, type ReceiptState, type SendResult } from "./couponChain.js";

/**
 * StampAnchor 온체인 호출. anchor는 MINTER 지갑(ANCHOR_ROLE)이 보내므로 MINTER 큐 안에서만 부름 (nonce가 쿠폰과 섞이지 않게).
 * 읽기(anchoredRoot·verify)는 키 없이 RPC만. 테스트는 가짜를 주입.
 */
export interface AnchorChain {
  anchorerAddress: Address | null;
  anchor(dayId: number, root: Hex, leafCount: number): Promise<SendResult>;
  receipt(txHash: Hex, timeoutMs: number): Promise<ReceiptState>;
  // 고정 안 된 날은 null
  anchoredRoot(dayId: number): Promise<{ root: Hex; leafCount: number } | null>;
  verify(dayId: number, leaf: Hex, proof: Hex[]): Promise<boolean>;
}

const ZERO = `0x${"00".repeat(32)}`;

/** privateKey가 없으면 읽기 전용 (anchor는 network 오류로 돌려줌) */
export function createViemAnchorChain(options: { rpcUrl: string; privateKey?: string; deployment: AnchorDeployment }): AnchorChain {
  if (options.deployment.chainId !== baseSepolia.id) {
    throw new Error(`StampAnchor chainId ${options.deployment.chainId}가 Base Sepolia(${baseSepolia.id})가 아니에요.`);
  }
  const transport = http(options.rpcUrl, { timeout: 15_000 });
  const publicClient = createPublicClient({ chain: baseSepolia, transport });
  const key = options.privateKey?.trim();
  const account = key ? privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as Hex) : null;
  const walletClient = account ? createWalletClient({ chain: baseSepolia, transport, account }) : null;
  const contract = { address: options.deployment.address, abi: options.deployment.abi as Abi };

  return {
    anchorerAddress: account?.address ?? null,
    async anchor(dayId, root, leafCount) {
      if (!account || !walletClient) return { ok: false, kind: "network", message: "MINTER 키가 없어 보낼 수 없어요" };
      try {
        const { request } = await publicClient.simulateContract({ ...contract, functionName: "anchor", args: [dayId, root, leafCount], account });
        return { ok: true, txHash: await walletClient.writeContract(request) };
      } catch (error) {
        const name = revertName(error);
        if (name) return { ok: false, kind: "revert", error: name };
        return { ok: false, kind: "network", message: shortMessage(error) };
      }
    },
    async receipt(txHash, timeoutMs) {
      try {
        const r = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: timeoutMs });
        return r.status === "success" ? "success" : "reverted";
      } catch {
        return "pending";
      }
    },
    async anchoredRoot(dayId) {
      const [root, leafCount] = (await publicClient.readContract({ ...contract, functionName: "roots", args: [dayId] })) as readonly [Hex, number, number];
      return root === ZERO ? null : { root, leafCount: Number(leafCount) };
    },
    async verify(dayId, leaf, proof) {
      return (await publicClient.readContract({ ...contract, functionName: "verify", args: [dayId, leaf, proof] })) as boolean;
    },
  };
}
