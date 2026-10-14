import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { keccak256, toBytes, type Hex } from "viem";

import type { Db } from "../db.js";

/**
 * 도장 머클 잎의 단일 정의. 컨트랙트 StampAnchor.verify와 contracts/test/StampAnchor.ts가 같은 규칙을 씀.
 * 잎 = StandardMerkleTree 이중 해시 keccak256(bytes.concat(keccak256(abi.encode(...))))
 *
 * 바뀌지 않는 값만 넣음: 인증 상태·발자국·메모·공유 여부는 넣지 않음. 이름·닉네임·좌표 같은 개인정보도 넣지 않음.
 * - stampId, placeId: DB id
 * - wallet: 사용자 서버 지갑 주소 (소문자, 없으면 0 주소)
 * - stampedAt: stamps.created_at (초)
 * - photoCidHash: keccak256(utf8(IPFS CID)). IPFS에서 받은 사진으로 누구나 다시 계산할 수 있음. 사진이 없으면 0
 */
export const LEAF_TYPES = ["uint256", "uint256", "address", "uint64", "bytes32"] as const;
export const LEAF_FIELDS = ["stampId", "placeId", "wallet", "stampedAt", "photoCidHash"] as const;

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const ZERO_BYTES32: Hex = `0x${"00".repeat(32)}`;

// 트리에 넣는 값 (JSON으로 저장되도록 정수는 10진수 문자열)
export type LeafValue = [stampId: string, placeId: string, wallet: string, stampedAt: string, photoCidHash: Hex];

export interface LeafSource {
  id: number;
  placeId: number;
  walletAddress: string | null;
  createdAt: Date;
  photoCid: string | null;
}

export function photoCidHash(cid: string | null): Hex {
  return cid ? keccak256(toBytes(cid)) : ZERO_BYTES32;
}

export function leafValueOf(stamp: LeafSource): LeafValue {
  return [
    String(stamp.id),
    String(stamp.placeId),
    (stamp.walletAddress ?? ZERO_ADDRESS).toLowerCase(),
    String(Math.floor(stamp.createdAt.getTime() / 1000)),
    photoCidHash(stamp.photoCid),
  ];
}

/** 잎들로 트리. stampId 순으로 넣고, 라이브러리가 잎 해시로 다시 정렬하므로 입력 순서와 상관없이 같은 루트 */
export function buildTree(values: LeafValue[]): StandardMerkleTree<LeafValue> {
  const sorted = [...values].sort((a, b) => Number(BigInt(a[0]) - BigInt(b[0])));
  return StandardMerkleTree.of(sorted, [...LEAF_TYPES]);
}

export function loadTree(dump: unknown): StandardMerkleTree<LeafValue> {
  return StandardMerkleTree.load(dump as Parameters<typeof StandardMerkleTree.load<LeafValue>>[0]);
}

/** "2026-10-14" → 20261014 */
export function dayIdOf(kstDate: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(kstDate)) throw new Error(`날짜 형식이 아니에요: ${kstDate}`);
  return Number(kstDate.replaceAll("-", ""));
}

/** 20261014 → "2026-10-14" */
export function kstDateOfDayId(dayId: number): string {
  const s = String(dayId);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

/** 그날(KST) 도장 전부의 잎 (stampId 순). 도장이 없으면 빈 배열 */
export async function loadDayLeaves(db: Db, kstDate: string): Promise<LeafValue[]> {
  const stamps = await db.stamp.findMany({
    where: { kstDate: new Date(`${kstDate}T00:00:00Z`) },
    orderBy: { id: "asc" },
    select: { id: true, placeId: true, createdAt: true, photoCid: true, user: { select: { walletAddress: true } } },
  });
  return stamps.map((s) => leafValueOf({ ...s, walletAddress: s.user.walletAddress }));
}
