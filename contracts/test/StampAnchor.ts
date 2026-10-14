import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { network } from "hardhat";
import { keccak256, toHex, type Hex } from "viem";

import StampAnchorModule from "../ignition/modules/StampAnchor.js";

// 백엔드 services/stampLeaf.ts와 같은 잎 규칙 (StandardMerkleTree 이중 해시)
const LEAF_TYPES = ["uint256", "uint256", "address", "uint64", "bytes32"];
const ZERO32: Hex = `0x${"00".repeat(32)}`;

type Leaf = [bigint, bigint, `0x${string}`, bigint, Hex];

function leaf(stampId: number, placeId: number, wallet: `0x${string}`, stampedAt: number, photoCid: string | null): Leaf {
  return [BigInt(stampId), BigInt(placeId), wallet, BigInt(stampedAt), photoCid ? keccak256(toHex(photoCid)) : ZERO32];
}

describe("StampAnchor", async function () {
  const { viem, networkHelpers, ignition } = await network.create();
  const [admin, anchorer, user1, user2, stranger] = await viem.getWalletClients();

  const ANCHOR_ROLE = keccak256(toHex("ANCHOR_ROLE"));
  const DEFAULT_ADMIN_ROLE: Hex = ZERO32;
  const DAY = 20261014;
  const NEXT_DAY = 20261015;

  const LEAVES: Leaf[] = [
    leaf(1, 10, user1.account.address, 1_760_400_000, "bafkreiaaa"),
    leaf(2, 11, user1.account.address, 1_760_400_100, null),
    leaf(3, 10, user2.account.address, 1_760_400_200, "bafkreibbb"),
    leaf(4, 12, user2.account.address, 1_760_400_300, "bafkreiccc"),
    leaf(5, 13, user1.account.address, 1_760_400_400, null),
  ];
  const tree = StandardMerkleTree.of(LEAVES, LEAF_TYPES);
  const root = tree.root as Hex;
  const proofOf = (i: number) => tree.getProof(i) as Hex[];
  const leafHash = (i: number) => tree.leafHash(LEAVES[i]) as Hex;

  async function deployFixture() {
    const anchor = await viem.deployContract("StampAnchor", [admin.account.address, anchorer.account.address]);
    const asAnchorer = await viem.getContractAt("StampAnchor", anchor.address, { client: { wallet: anchorer } });
    return { anchor, asAnchorer };
  }

  async function anchoredFixture() {
    const f = await deployFixture();
    await f.asAnchorer.write.anchor([DAY, root, LEAVES.length]);
    return f;
  }

  // ───────────────────────── 역할 ─────────────────────────

  it("생성자가 ADMIN과 ANCHOR_ROLE을 부여하고, 0 주소는 거부", async function () {
    const { anchor } = await networkHelpers.loadFixture(deployFixture);
    assert.equal(await anchor.read.hasRole([DEFAULT_ADMIN_ROLE, admin.account.address]), true);
    assert.equal(await anchor.read.hasRole([ANCHOR_ROLE, anchorer.account.address]), true);
    assert.equal(await anchor.read.hasRole([ANCHOR_ROLE, admin.account.address]), false);

    await viem.assertions.revertWithCustomError(
      viem.deployContract("StampAnchor", [admin.account.address, "0x0000000000000000000000000000000000000000"]),
      anchor,
      "InvalidAddress"
    );
  });

  it("Ignition 모듈 배포: parameters의 주소에 역할이 부여됨 (배포 스크립트와 같은 경로)", async function () {
    const { stampAnchor } = await ignition.deploy(StampAnchorModule, {
      parameters: { StampAnchorModule: { admin: admin.account.address, anchorer: anchorer.account.address } },
    });
    assert.equal(await stampAnchor.read.hasRole([DEFAULT_ADMIN_ROLE, admin.account.address]), true);
    assert.equal(await stampAnchor.read.hasRole([ANCHOR_ROLE, anchorer.account.address]), true);
  });

  it("ANCHOR_ROLE이 없으면 고정할 수 없음 (ADMIN도), ADMIN은 역할을 줄 수 있음", async function () {
    const { anchor } = await networkHelpers.loadFixture(deployFixture);
    for (const wallet of [stranger, admin]) {
      const asOther = await viem.getContractAt("StampAnchor", anchor.address, { client: { wallet } });
      await viem.assertions.revertWithCustomErrorWithArgs(
        asOther.write.anchor([DAY, root, 5]),
        anchor,
        "AccessControlUnauthorizedAccount",
        [(a: string) => a.toLowerCase() === wallet.account.address.toLowerCase(), ANCHOR_ROLE]
      );
    }
    await anchor.write.grantRole([ANCHOR_ROLE, stranger.account.address]);
    const asStranger = await viem.getContractAt("StampAnchor", anchor.address, { client: { wallet: stranger } });
    await asStranger.write.anchor([DAY, root, 5]);
  });

  // ───────────────────────── 고정 ─────────────────────────

  it("고정하면 Anchored 이벤트와 roots 기록 (블록 시각)", async function () {
    const { anchor, asAnchorer } = await networkHelpers.loadFixture(deployFixture);
    await viem.assertions.emitWithArgs(asAnchorer.write.anchor([DAY, root, 5]), anchor, "Anchored", [
      DAY,
      root,
      5,
      (t: number | bigint) => Number(t) > 0,
    ]);
    const [savedRoot, leafCount, anchoredAt] = await anchor.read.roots([DAY]);
    assert.equal(savedRoot, root);
    assert.equal(leafCount, 5);
    assert.equal(Number(anchoredAt), await networkHelpers.time.latest());
  });

  it("같은 날은 한 번만 (AlreadyAnchored), 다른 날은 따로", async function () {
    const { anchor, asAnchorer } = await networkHelpers.loadFixture(anchoredFixture);
    await viem.assertions.revertWithCustomErrorWithArgs(
      asAnchorer.write.anchor([DAY, keccak256(toHex("other")), 1]),
      anchor,
      "AlreadyAnchored",
      [DAY]
    );
    await asAnchorer.write.anchor([NEXT_DAY, keccak256(toHex("next")), 1]);
    assert.equal((await anchor.read.roots([DAY]))[0], root, "처음 고정한 루트는 그대로");
  });

  it("0 루트(EmptyRoot), 잎 0개(EmptyDay), YYYYMMDD가 아닌 날(InvalidDayId)은 거부", async function () {
    const { anchor, asAnchorer } = await networkHelpers.loadFixture(deployFixture);
    await viem.assertions.revertWithCustomError(asAnchorer.write.anchor([DAY, ZERO32, 5]), anchor, "EmptyRoot");
    await viem.assertions.revertWithCustomError(asAnchorer.write.anchor([DAY, root, 0]), anchor, "EmptyDay");
    for (const bad of [0, 2026101, 20261301, 20261000, 20261032, 19991231]) {
      await viem.assertions.revertWithCustomErrorWithArgs(asAnchorer.write.anchor([bad, root, 5]), anchor, "InvalidDayId", [bad]);
    }
  });

  // ───────────────────────── 검증 ─────────────────────────

  it("verify: JS StandardMerkleTree로 만든 잎·증명이 모든 잎에서 통과", async function () {
    const { anchor } = await networkHelpers.loadFixture(anchoredFixture);
    for (let i = 0; i < LEAVES.length; i++) {
      assert.equal(await anchor.read.verify([DAY, leafHash(i), proofOf(i)]), true, `잎 ${i}`);
    }
  });

  it("verify 거짓: 다른 잎, 다른 날, 고정 안 된 날, 변조된 증명, 남의 증명", async function () {
    const { anchor, asAnchorer } = await networkHelpers.loadFixture(anchoredFixture);
    await asAnchorer.write.anchor([NEXT_DAY, keccak256(toHex("next")), 1]);

    // 같은 도장인데 사진만 다른 잎 (사진 바꿔치기)
    const forged = leaf(1, 10, user1.account.address, 1_760_400_000, "bafkreiFAKE");
    const forgedHash = StandardMerkleTree.of([forged], LEAF_TYPES).leafHash(forged) as Hex;
    assert.equal(await anchor.read.verify([DAY, forgedHash, proofOf(0)]), false, "다른 잎");

    assert.equal(await anchor.read.verify([NEXT_DAY, leafHash(0), proofOf(0)]), false, "다른 날");
    assert.equal(await anchor.read.verify([20261016, leafHash(0), proofOf(0)]), false, "고정 안 된 날");

    const tampered = [...proofOf(0)];
    tampered[0] = keccak256(toHex("tampered"));
    assert.equal(await anchor.read.verify([DAY, leafHash(0), tampered]), false, "변조된 증명");
    assert.equal(await anchor.read.verify([DAY, leafHash(0), proofOf(1)]), false, "다른 잎의 증명");
    assert.equal(await anchor.read.verify([DAY, leafHash(0), []]), false, "빈 증명");
  });

  it("잎 1개인 날: 증명이 비어 있어도 잎 = 루트로 통과", async function () {
    const { anchor, asAnchorer } = await networkHelpers.loadFixture(deployFixture);
    const single = StandardMerkleTree.of([LEAVES[0]], LEAF_TYPES);
    await asAnchorer.write.anchor([DAY, single.root as Hex, 1]);
    assert.equal(await anchor.read.verify([DAY, single.leafHash(LEAVES[0]) as Hex, []]), true);
  });
});
