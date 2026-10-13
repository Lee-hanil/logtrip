import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import { privateKeyToAccount } from "viem/accounts";

import {
  WalletKeyError,
  createEncryptedWallet,
  decryptPrivateKey,
  encryptPrivateKey,
  parseMasterKey,
} from "../src/services/wallet.js";

const MASTER = crypto.randomBytes(32);
const OTHER = crypto.randomBytes(32);
// Hardhat 기본 테스트 계정 #1 (테스트용)
const PK = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as const;
const ADDR = privateKeyToAccount(PK).address;

describe("지갑 키 암호화 (AES-256-GCM)", () => {
  it("마스터 키는 base64 32바이트만", () => {
    assert.ok(parseMasterKey(MASTER.toString("base64")));
    assert.equal(parseMasterKey(undefined), null);
    assert.equal(parseMasterKey(""), null);
    assert.equal(parseMasterKey(crypto.randomBytes(16).toString("base64")), null);
    assert.equal(parseMasterKey("not base64!!"), null);
  });

  it("암호화 → 복호화 왕복, 같은 키도 매번 다른 암호문(IV)", () => {
    const a = encryptPrivateKey(PK, ADDR, MASTER);
    const b = encryptPrivateKey(PK, ADDR, MASTER);
    assert.match(a, /^v1:[^:]+:[^:]+:[^:]+$/);
    assert.notEqual(a, b);
    assert.ok(!a.includes(PK.slice(2)));
    assert.equal(decryptPrivateKey(a, ADDR, MASTER), PK);
  });

  it("다른 마스터 키, 다른 주소(AAD), 변조된 암호문은 실패하고 에러에 키가 없음", () => {
    const payload = encryptPrivateKey(PK, ADDR, MASTER);
    const parts = payload.split(":");
    const flipped = Buffer.from(parts[3], "base64");
    flipped[0] ^= 1;
    const tampered = [parts[0], parts[1], parts[2], flipped.toString("base64")].join(":");
    const otherAddr = privateKeyToAccount(crypto.randomBytes(32).toString("hex").padStart(64, "0").replace(/^/, "0x") as `0x${string}`).address;

    for (const attempt of [
      () => decryptPrivateKey(payload, ADDR, OTHER),
      () => decryptPrivateKey(payload, otherAddr, MASTER),
      () => decryptPrivateKey(tampered, ADDR, MASTER),
      () => decryptPrivateKey("v2:a:b:c", ADDR, MASTER),
    ]) {
      assert.throws(attempt, (error: unknown) => {
        assert.ok(error instanceof WalletKeyError);
        const text = `${error.message} ${error.stack ?? ""}`;
        assert.ok(!text.includes(PK.slice(2)));
        assert.ok(!text.includes(MASTER.toString("base64")));
        assert.equal(error.cause, undefined);
        return true;
      });
    }
  });

  it("새 지갑: 주소와 암호문만 돌려주고, 복호화하면 그 주소의 키", () => {
    const wallet = createEncryptedWallet(MASTER);
    assert.deepEqual(Object.keys(wallet).sort(), ["address", "encryptedKey"]);
    const key = decryptPrivateKey(wallet.encryptedKey, wallet.address, MASTER);
    assert.equal(privateKeyToAccount(key).address, wallet.address);
  });
});
