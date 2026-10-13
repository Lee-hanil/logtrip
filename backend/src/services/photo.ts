import { createHash } from "node:crypto";
import sharp from "sharp";

import { detectPhotoMime } from "./ipfs.js";

// 재인코딩 크기와 품질. sharp는 메타데이터를 따로 지정하지 않으면 모두 버림(EXIF·GPS 제거)
const MAX_EDGE = 1600;
const JPEG_QUALITY = 82;

// dHash 해밍 거리가 이 값 이하면 근접 중복 (64비트 중). 재압축·리사이즈는 보통 0~3
export const DHASH_NEAR_DISTANCE = 5;

export class InvalidPhotoError extends Error {
  constructor() {
    super("invalid photo");
    this.name = "InvalidPhotoError";
  }
}

export interface ProcessedPhoto {
  // EXIF를 지운 JPEG (IPFS에 올리는 것)
  jpeg: Buffer;
  // 원본 바이트 sha256 hex (완전 중복)
  sha256: string;
  // 재인코딩한 사진의 64비트 dHash (근접 중복). Postgres BIGINT에 맞춘 부호 있는 값
  dhash: bigint;
}

/**
 * 64비트 dHash: 9×8 흑백으로 줄인 뒤 줄마다 왼쪽 픽셀이 오른쪽보다 밝으면 1.
 */
export async function computeDhash(image: Buffer): Promise<bigint> {
  const pixels = await sharp(image)
    .grayscale()
    .resize(9, 8, { fit: "fill" })
    .raw()
    .toBuffer();
  let hash = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      hash = (hash << 1n) | (pixels[y * 9 + x] > pixels[y * 9 + x + 1] ? 1n : 0n);
    }
  }
  return BigInt.asIntN(64, hash);
}

export function hammingDistance(a: bigint, b: bigint): number {
  let x = BigInt.asUintN(64, a ^ b);
  let count = 0;
  while (x !== 0n) {
    x &= x - 1n;
    count++;
  }
  return count;
}

/**
 * 사진 형식(매직 바이트) 확인 → 방향 보정 후 JPEG로 재인코딩(EXIF·위치 제거) → 해시 계산.
 * jpeg·png·webp가 아니거나 디코딩이 안 되면 InvalidPhotoError.
 */
export async function processPhoto(original: Buffer): Promise<ProcessedPhoto> {
  if (!detectPhotoMime(original)) throw new InvalidPhotoError();
  let jpeg: Buffer;
  try {
    jpeg = await sharp(original, { failOn: "error" })
      .rotate()
      .resize(MAX_EDGE, MAX_EDGE, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer();
  } catch {
    throw new InvalidPhotoError();
  }
  return {
    jpeg,
    sha256: createHash("sha256").update(original).digest("hex"),
    dhash: await computeDhash(jpeg),
  };
}
