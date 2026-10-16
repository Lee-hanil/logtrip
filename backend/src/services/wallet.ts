import crypto from "node:crypto";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";

// 사용자 지갑 개인키 암호화 (AES-256-GCM).
// 마스터 키는 WALLET_MASTER_KEY(base64 32바이트). 키·평문·암호문은 로그, 응답, 에러 메시지에 절대 넣지 않음.
//
// 저장 형식: "v1:<iv base64>:<tag base64>:<ciphertext base64>"
// AAD = 소문자 지갑 주소. 암호문을 다른 사용자 행에 옮겨 붙이면 복호화가 실패함.

const VERSION = "v1";
const IV_BYTES = 12;

export class WalletKeyError extends Error {}

/** base64 32바이트면 Buffer, 아니면 null (값은 어디에도 출력하지 않음) */
export function parseMasterKey(raw: string | undefined): Buffer | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) return null;
  const key = Buffer.from(trimmed, "base64");
  return key.length === 32 ? key : null;
}

function aad(address: string): Buffer {
  return Buffer.from(address.toLowerCase(), "utf-8");
}

export function encryptPrivateKey(privateKey: Hex, address: string, masterKey: Buffer): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", masterKey, iv);
  cipher.setAAD(aad(address));
  const ciphertext = Buffer.concat([cipher.update(privateKey.slice(2), "hex"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64"), tag.toString("base64"), ciphertext.toString("base64")].join(":");
}

export function decryptPrivateKey(payload: string, address: string, masterKey: Buffer): Hex {
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new WalletKeyError("지갑 키 형식을 알 수 없어요.");
  }
  try {
    const [, iv, tag, ciphertext] = parts.map((p, i) => (i === 0 ? Buffer.alloc(0) : Buffer.from(p, "base64")));
    const decipher = crypto.createDecipheriv("aes-256-gcm", masterKey, iv);
    decipher.setAAD(aad(address));
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const privateKey = `0x${plain.toString("hex")}` as Hex;
    plain.fill(0);
    // 주소까지 맞는지 확인 (마스터 키가 바뀐 경우 등)
    if (privateKeyToAccount(privateKey).address.toLowerCase() !== address.toLowerCase()) {
      throw new Error("address mismatch");
    }
    return privateKey;
  } catch {
    // 원인 에러에 키 조각이 섞이지 않도록 새 에러로 바꿔 던짐
    throw new WalletKeyError("지갑 키를 복호화하지 못했어요. WALLET_MASTER_KEY가 바뀌지 않았는지 확인하세요.");
  }
}

/** 새 지갑: 주소와 암호화한 개인키만 돌려줌 (평문 키는 이 함수 밖으로 나가지 않음) */
export function createEncryptedWallet(masterKey: Buffer): { address: string; encryptedKey: string } {
  const privateKey = generatePrivateKey();
  const { address } = privateKeyToAccount(privateKey);
  return { address, encryptedKey: encryptPrivateKey(privateKey, address, masterKey) };
}
