import crypto from "node:crypto";
import { encodePacked, keccak256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

/**
 * Generates a cryptographically strong 128-bit random nonce for replay attack prevention.
 */
export function generateNonce(): bigint {
  const randomBuffer = crypto.randomBytes(16);
  return BigInt("0x" + randomBuffer.toString("hex"));
}

export interface CreateSignatureParams {
  privateKey: Hex;
  userAddress: `0x${string}`;
  locationId: number | bigint;
  nonce: bigint;
  deadline: number | bigint;
  chainId: number | bigint;
  contractAddress: `0x${string}`;
}

/**
 * Creates an EIP-191 personal signature matching TravelLog.sol:
 * keccak256(abi.encodePacked(user, locationId, nonce, deadline, chainId, contractAddress))
 */
export async function createVisitSignature(params: CreateSignatureParams): Promise<Hex> {
  const messageHash = keccak256(
    encodePacked(
      ["address", "uint256", "uint256", "uint256", "uint256", "address"],
      [
        params.userAddress,
        BigInt(params.locationId),
        BigInt(params.nonce),
        BigInt(params.deadline),
        BigInt(params.chainId),
        params.contractAddress,
      ]
    )
  );

  const account = privateKeyToAccount(params.privateKey);
  const signature = await account.signMessage({
    message: { raw: messageHash },
  });

  return signature;
}
