import { PinataSDK } from "pinata";

export type PhotoMime = "image/jpeg" | "image/png" | "image/webp";

export const ALLOWED_PHOTO_MIMES: readonly PhotoMime[] = ["image/jpeg", "image/png", "image/webp"];
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

// 테스트에서 실제 Pinata 대신 주입하는 업로드 함수
export type UploadToIpfsFn = (input: {
  buffer: Buffer;
  mimeType: PhotoMime;
  fileName: string;
}) => Promise<{ cid: string }>;

/**
 * 파일 앞부분(매직 바이트)으로 실제 이미지 형식을 판별합니다.
 * 클라이언트가 보낸 Content-Type은 신뢰하지 않습니다.
 */
export function detectPhotoMime(buffer: Buffer): PhotoMime | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "image/png";
  }
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

/**
 * Pinata SDK로 public IPFS에 업로드합니다. JWT는 SDK 내부에서만 사용합니다.
 */
export function createPinataUploader(options: { pinataJwt: string; pinataGateway: string }): UploadToIpfsFn {
  const pinata = new PinataSDK({
    pinataJwt: options.pinataJwt,
    pinataGateway: options.pinataGateway,
  });

  return async ({ buffer, mimeType, fileName }) => {
    const file = new File([new Uint8Array(buffer)], fileName, { type: mimeType });
    const upload = await pinata.upload.public.file(file);
    return { cid: upload.cid };
  };
}
