import { Prisma } from "../generated/prisma/client.js";
import type { FootprintStatus, VerifyStatus } from "../generated/prisma/client.js";
import type { Db } from "../db.js";
import { calculateDistanceMeters } from "../utils/haversine.js";
import type { UploadToIpfsFn } from "./ipfs.js";
import { kstDate } from "./places.js";
import { DHASH_NEAR_DISTANCE, InvalidPhotoError, processPhoto, type ProcessedPhoto } from "./photo.js";

// 하루(KST) 발자국 상한. 인증 시점 기준으로 지급과 지급 대기를 함께 셈
export const DAILY_FOOTPRINT_LIMIT = 6;
export const MEMO_MAX_LENGTH = 200;

// 발자국을 "받은" 것으로 보는 상태 (재방문·하루 상한 계산)
const COUNTED: FootprintStatus[] = ["granted", "pending"];

export type CheckInErrorCode =
  | "PLACE_NOT_FOUND"
  | "FESTIVAL_CLOSED"
  | "OUT_OF_RANGE"
  | "ALREADY_STAMPED_TODAY"
  | "INVALID_PHOTO"
  | "PHOTO_UNAVAILABLE"
  | "UPLOAD_FAILED";

export class CheckInError extends Error {
  constructor(
    readonly status: number,
    readonly code: CheckInErrorCode,
    message: string,
    readonly extra: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "CheckInError";
  }
}

// no_photo > photo_rejected > revisit > daily_limit 순으로 하나만 남김
export type FootprintReason = "no_photo" | "photo_rejected" | "revisit" | "daily_limit";
export type VerifyReason = "duplicate_exact" | "duplicate_near";

export interface CheckInInput {
  userId: number;
  placeId: number;
  lat: number;
  lng: number;
  memo: string;
  shared: boolean;
  photo: Buffer | null;
}

export interface CheckInResult {
  stamp: {
    id: number;
    placeId: number;
    placeName: string;
    regionCode: string;
    createdAt: string;
    distanceMeter: number;
    photoCid: string | null;
    shared: boolean;
    memo: string;
  };
  footprint: { granted: boolean; reason: FootprintReason | null };
  photo: { status: VerifyStatus | null; reason: VerifyReason | null };
  today: FootprintToday;
  balance: number;
}

export interface FootprintToday {
  used: number;
  limit: number;
  remaining: number;
}

interface DuplicateHit {
  reason: VerifyReason;
  stampId: number;
  ownPhoto: boolean;
  distance: number;
}

type Tx = Prisma.TransactionClient;

/** 모든 사용자의 사진과 비교. sha256 완전 일치를 먼저, 없으면 dHash 해밍 거리 */
async function findDuplicate(db: Db | Tx, userId: number, photo: ProcessedPhoto): Promise<DuplicateHit | null> {
  const exact = await db.stamp.findFirst({
    where: { imageHash: photo.sha256 },
    select: { id: true, userId: true },
    orderBy: { id: "asc" },
  });
  if (exact) return { reason: "duplicate_exact", stampId: exact.id, ownPhoto: exact.userId === userId, distance: 0 };

  const near = await db.$queryRaw<{ id: number; user_id: number; distance: number }[]>`
    SELECT id, user_id, bit_count(int8send(image_dhash # ${photo.dhash}))::int AS distance
    FROM stamps
    WHERE image_dhash IS NOT NULL
      AND bit_count(int8send(image_dhash # ${photo.dhash})) <= ${DHASH_NEAR_DISTANCE}
    ORDER BY distance, id
    LIMIT 1`;
  if (near[0]) {
    return { reason: "duplicate_near", stampId: near[0].id, ownPhoto: near[0].user_id === userId, distance: near[0].distance };
  }
  return null;
}

function kstDateValue(nowMs: number): Date {
  return new Date(`${kstDate(nowMs)}T00:00:00Z`);
}

export async function footprintBalance(db: Db | Tx, userId: number): Promise<number> {
  const sum = await db.footprintLedger.aggregate({ where: { userId }, _sum: { amount: true } });
  return sum._sum.amount ?? 0;
}

export async function footprintToday(db: Db | Tx, userId: number, nowMs: number): Promise<FootprintToday> {
  const used = await db.stamp.count({
    where: { userId, kstDate: kstDateValue(nowMs), footprintStatus: { in: COUNTED } },
  });
  return { used, limit: DAILY_FOOTPRINT_LIMIT, remaining: Math.max(0, DAILY_FOOTPRINT_LIMIT - used) };
}

function alreadyToday(): CheckInError {
  return new CheckInError(409, "ALREADY_STAMPED_TODAY", "오늘은 이 장소에서 이미 도장을 받았어요. 내일 다시 찍을 수 있어요.");
}

/**
 * 체크인. 검사 순서: 장소 → 축제 기간 → GPS 반경 → 오늘 이미 받음 → 사진 형식 → 사진 중복 → IPFS 업로드
 * → (사용자 락 트랜잭션) 재방문 → 하루 상한 → 도장·원장 기록.
 * 도장은 사진이 없거나 중복이어도 남고, 발자국은 사진이 통과해야 1개.
 */
export async function checkIn(
  db: Db,
  deps: { uploadToIpfs: UploadToIpfsFn | null; nowMs: number },
  input: CheckInInput
): Promise<CheckInResult> {
  const { nowMs } = deps;
  const today = kstDate(nowMs);

  const place = await db.place.findUnique({
    where: { id: input.placeId },
    select: { id: true, name: true, type: true, lat: true, lng: true, radiusMeter: true, regionCode: true, eventStart: true, eventEnd: true },
  });
  if (!place) throw new CheckInError(404, "PLACE_NOT_FOUND", "지금은 없는 장소예요. 지도에서 다시 골라 주세요.");

  if (place.type === "festival") {
    const start = place.eventStart?.toISOString().slice(0, 10);
    const end = place.eventEnd?.toISOString().slice(0, 10);
    if (!start || !end || today < start || today > end) {
      throw new CheckInError(403, "FESTIVAL_CLOSED", "축제 기간에만 도장을 받을 수 있어요.", {
        eventStart: start ?? null,
        eventEnd: end ?? null,
      });
    }
  }

  const distanceMeter = Math.round(calculateDistanceMeters(input.lat, input.lng, place.lat, place.lng));
  if (distanceMeter > place.radiusMeter) {
    throw new CheckInError(403, "OUT_OF_RANGE", `장소에서 ${place.radiusMeter}m 안으로 들어와야 도장을 받을 수 있어요.`, {
      distanceMeter,
      radiusMeter: place.radiusMeter,
    });
  }

  const dateValue = kstDateValue(nowMs);
  const stampedToday = await db.stamp.findFirst({
    where: { userId: input.userId, placeId: place.id, kstDate: dateValue },
    select: { id: true },
  });
  if (stampedToday) throw alreadyToday();

  let photo: ProcessedPhoto | null = null;
  let duplicate: DuplicateHit | null = null;
  let photoCid: string | null = null;
  if (input.photo) {
    try {
      photo = await processPhoto(input.photo);
    } catch (err) {
      if (err instanceof InvalidPhotoError) {
        throw new CheckInError(400, "INVALID_PHOTO", "사진을 읽지 못했어요. 다시 찍어 주세요.");
      }
      throw err;
    }
    duplicate = await findDuplicate(db, input.userId, photo);
    // 검사를 통과한 사진만 올림
    if (!duplicate) {
      if (!deps.uploadToIpfs) {
        throw new CheckInError(503, "PHOTO_UNAVAILABLE", "지금은 사진을 저장할 수 없어요. 사진 없이 도장만 받거나 잠시 후 다시 시도해 주세요.");
      }
      try {
        const uploaded = await deps.uploadToIpfs({
          buffer: photo.jpeg,
          mimeType: "image/jpeg",
          fileName: `logtrip-${nowMs}.jpg`,
        });
        photoCid = uploaded.cid;
      } catch (err: any) {
        // 에러 객체에는 요청 헤더(JWT)가 담길 수 있어 이름과 상태 코드만 남김
        console.error("[check-in upload error]:", err?.name ?? "Error", err?.statusCode ?? "");
        throw new CheckInError(502, "UPLOAD_FAILED", "사진을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.");
      }
    }
  }

  try {
    return await db.$transaction(async (tx) => {
      // 사용자 단위 락: 같은 사용자의 체크인은 여기서 한 줄로 서서 하루 상한을 넘지 않음
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`;

      // 업로드하는 동안 같은 사용자가 같은 사진을 먼저 올렸을 수 있어 락 안에서 다시 확인
      if (photo && !duplicate) {
        duplicate = await findDuplicate(tx, input.userId, photo);
        if (duplicate) photoCid = null;
      }

      let reason: FootprintReason | null = null;
      if (!photo) {
        reason = "no_photo";
      } else if (duplicate) {
        reason = "photo_rejected";
      } else {
        const earned = await tx.stamp.findFirst({
          where: { userId: input.userId, placeId: place.id, footprintStatus: { in: COUNTED } },
          select: { id: true },
        });
        if (earned) {
          reason = "revisit";
        } else if ((await footprintToday(tx, input.userId, nowMs)).remaining === 0) {
          reason = "daily_limit";
        }
      }
      const granted = reason === null;

      const verifyStatus: VerifyStatus | null = photo ? (duplicate ? "rejected" : "verified") : null;
      const stamp = await tx.stamp.create({
        data: {
          userId: input.userId,
          placeId: place.id,
          createdAt: new Date(nowMs),
          kstDate: dateValue,
          distanceMeter,
          photoCid,
          imageHash: photo?.sha256 ?? null,
          imageDhash: photo?.dhash ?? null,
          verifyStatus,
          verifyReason: duplicate?.reason ?? null,
          verification: {
            gps: { distanceMeter, radiusMeter: place.radiusMeter },
            ...(duplicate
              ? { duplicate: { stampId: duplicate.stampId, ownPhoto: duplicate.ownPhoto, distance: duplicate.distance } }
              : {}),
          },
          footprintStatus: granted ? "granted" : "none",
          footprintReason: reason,
          memo: input.memo,
          shared: input.shared,
        },
        select: { id: true, createdAt: true },
      });
      if (granted) {
        await tx.footprintLedger.create({
          data: { userId: input.userId, kind: "earn", amount: 1, stampId: stamp.id, createdAt: new Date(nowMs) },
        });
      }

      return {
        stamp: {
          id: stamp.id,
          placeId: place.id,
          placeName: place.name,
          regionCode: place.regionCode,
          createdAt: stamp.createdAt.toISOString(),
          distanceMeter,
          photoCid,
          shared: input.shared,
          memo: input.memo,
        },
        footprint: { granted, reason },
        photo: { status: verifyStatus, reason: duplicate?.reason ?? null },
        today: await footprintToday(tx, input.userId, nowMs),
        balance: await footprintBalance(tx, input.userId),
      };
    });
  } catch (err) {
    // 같은 장소 동시 요청: (user, place, kst_date) unique 위반
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw alreadyToday();
    throw err;
  }
}
