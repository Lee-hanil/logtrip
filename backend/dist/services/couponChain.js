import { BaseError, ContractFunctionRevertedError, createPublicClient, createWalletClient, http, keccak256, toBytes, } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
export const TIER_INDEX = { LIGHT: 0, MEAL: 1, STAY: 2, SPECIAL: 3 };
/** 가게 식별자 bytes32: DB 가게 id에서 결정적으로 (개인정보 없음) */
export function merchantIdOf(merchantDbId) {
    return keccak256(toBytes(`logtrip:merchant:${merchantDbId}`));
}
/** 쿠폰 작업 id bytes32 (claimId·swapId·redeemId) */
export function operationIdOf(uuid) {
    return keccak256(toBytes(`logtrip:op:${uuid}`));
}
export function basescanTxUrl(txHash) {
    return `https://sepolia.basescan.org/tx/${txHash}`;
}
// 에러 체인에서 컨트랙트 커스텀 에러 이름 (없으면 null)
function revertName(error) {
    if (!(error instanceof BaseError))
        return null;
    const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (!(reverted instanceof ContractFunctionRevertedError))
        return null;
    return reverted.data?.errorName ?? reverted.reason ?? "Reverted";
}
// 키나 URL이 섞이지 않게 짧은 메시지만
function shortMessage(error) {
    const message = error instanceof BaseError ? error.shortMessage : error instanceof Error ? error.message : String(error);
    return message.split("\n")[0].slice(0, 200);
}
function createViemBase(options) {
    const key = options.privateKey.trim();
    const account = privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`));
    if (options.deployment.chainId !== baseSepolia.id) {
        throw new Error(`LogTripCoupon chainId ${options.deployment.chainId}가 Base Sepolia(${baseSepolia.id})가 아니에요.`);
    }
    const transport = http(options.rpcUrl, { timeout: 15_000 });
    const publicClient = createPublicClient({ chain: baseSepolia, transport });
    const walletClient = createWalletClient({ chain: baseSepolia, transport, account });
    const contract = { address: options.deployment.address, abi: options.deployment.abi };
    async function send(functionName, args) {
        try {
            const { request } = await publicClient.simulateContract({ ...contract, functionName, args, account });
            const txHash = await walletClient.writeContract(request);
            return { ok: true, txHash };
        }
        catch (error) {
            const name = revertName(error);
            if (name)
                return { ok: false, kind: "revert", error: name };
            return { ok: false, kind: "network", message: shortMessage(error) };
        }
    }
    async function receipt(txHash, timeoutMs) {
        try {
            const r = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: timeoutMs });
            return r.status === "success" ? "success" : "reverted";
        }
        catch {
            return "pending";
        }
    }
    async function isOperationUsed(opId) {
        return (await publicClient.readContract({ ...contract, functionName: "isOperationUsed", args: [opId] }));
    }
    return { account, publicClient, contract, send, receipt, isOperationUsed };
}
export function createViemCouponChain(options) {
    const base = createViemBase({ rpcUrl: options.rpcUrl, privateKey: options.minterPrivateKey, deployment: options.deployment });
    return {
        minterAddress: base.account.address,
        createCampaign: (a) => base.send("createCampaign", [a.tokenId, a.merchantId, a.tier, a.maxSupply, a.startsAt, a.endsAt, a.redeemEndsAt]),
        issue: (to, tokenId, opId) => base.send("issue", [to, tokenId, opId]),
        swap: (user, fromTokenId, toTokenId, opId) => base.send("swap", [user, fromTokenId, toTokenId, opId]),
        receipt: base.receipt,
        isOperationUsed: base.isOperationUsed,
        async campaignExists(tokenId) {
            const campaign = (await base.publicClient.readContract({ ...base.contract, functionName: "campaigns", args: [tokenId] }));
            // 없는 캠페인은 startsAt(7번째 값)이 0
            return Number(campaign[7]) !== 0;
        },
        minterBalance: () => base.publicClient.getBalance({ address: base.account.address }),
    };
}
export function createViemRedeemerChain(options) {
    const base = createViemBase({ rpcUrl: options.rpcUrl, privateKey: options.redeemerPrivateKey, deployment: options.deployment });
    return {
        redeemerAddress: base.account.address,
        redeem: (user, tokenId, opId) => base.send("redeem", [user, tokenId, opId]),
        receipt: base.receipt,
        isOperationUsed: base.isOperationUsed,
        redeemerBalance: () => base.publicClient.getBalance({ address: base.account.address }),
    };
}
