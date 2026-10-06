// CIDv0(Qm...) 또는 base32 CIDv1(bafy..., bafk...)만 실제 사진으로 취급
const CID_V0 = /^Qm[1-9A-HJ-NP-Za-km-z]{44}$/;
const CID_V1_BASE32 = /^b[a-z2-7]{50,}$/;

export function isCid(value: string): boolean {
  return CID_V0.test(value) || CID_V1_BASE32.test(value);
}

/**
 * 온체인 photoIPFS 값을 게이트웨이 이미지 URL로 변환합니다.
 * 실제 CID가 아니면(옛 "ipfs://placeholder", 빈 값 등) 또는 게이트웨이가 없으면 null.
 */
export function getPhotoUrl(photoIPFS: string | null | undefined): string | null {
  const cid = photoIPFS?.trim();
  if (!cid || !isCid(cid)) return null;

  const gateway = (process.env.NEXT_PUBLIC_PINATA_GATEWAY || "")
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  if (!gateway) return null;

  return `https://${gateway}/ipfs/${cid}`;
}
