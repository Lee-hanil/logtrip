import { Prisma } from "../generated/prisma/client.js";
import type { FootprintStatus, VerifyStatus } from "../generated/prisma/client.js";
import type { Db } from "../db.js";
import { calculateDistanceMeters } from "../utils/haversine.js";
import type { UploadToIpfsFn } from "./ipfs.js";
import { kstDate } from "./places.js";
import { DHASH_NEAR_DISTANCE, InvalidPhotoError, processPhoto, type ProcessedPhoto } from "./photo.js";
import { checkPhoto, type PhotoCheckDeps, type PhotoVerdict, type RetakeReason } from "./photoCheck.js";
import { awardBadges, type BadgeRules, type BadgeView } from "./badges.js";

// 하루(KST) 발자국 상한. 인증 시점 기준으로 지급과 지급 대기를 함께 셈
export const DAILY_FOOTPRINT_LIMIT = 6;
export const MEMO_MAX_LENGTH = 200;

// 발자국을 "받은" 것으로 보는 상태 (재방문·하루 상한 계산)
const COUNTED: FootprintStatus[] = ["granted", "pending"];

export type CheckInErrorCode =
  | "PLACE_NOT_FOUND"
  | "PLACE_HIDDEN"
  | "FESTIVAL_CLOSED"
  | "OUT_OF_RANGE"
  | "ALREADY_STAMPED_TODAY"
  | "INVALID_PHOTO"
  | "RETAKE_SUGGESTED"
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

// no_photo > photo_rejected(중복) > revisit > daily_limit > photo_rejected(유사도·화면) 순으로 하나만 남김
export type FootprintReason = "no_photo" | "photo_rejected" | "revisit" | "daily_limit";
export type VerifyReason =
  | "duplicate_exact"
  | "duplicate_near"
  | RetakeReason
  | "no_reference"
  | "analysis_failed"
  | "analysis_unavailable";

export interface CheckInInput {
  userId: number;
  placeId: number;
  lat: number;
  lng: number;
  memo: string;
  shared: boolean;
  photo: Buffer | null;
  // 재촬영 권유를 받은 뒤 "도장만 받기": 유사도가 낮아도 재촬영을 권하지 않고 도장만 기록
  stampOnly: boolean;
}

export interface CheckInDeps {
  uploadToIpfs: UploadToIpfsFn | null;
  nowMs: number;
  photoCheck: PhotoCheckDeps;
  // 사용자·장소·KST 날짜별 재촬영 권유 최대 횟수
  retakeMax: number;
  // 분석 실패(pending) 뒤 첫 자동 재검사까지
  recheckIntervalMs: number;
  // 첫 도장 환영 발자국 (0이면 안 줌)
  welcomeFootprints: number;
  badgeRules: BadgeRules;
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
  // status: granted(지급) | pending(사진 확인 중, 자동 재검사) | rejected(사진 판정 미지급) | none
  footprint: { status: FootprintStatus; granted: boolean; reason: FootprintReason | null };
  photo: { status: VerifyStatus | null; reason: VerifyReason | null; similarity: number | null; screenScore: number | null };
  // 첫 도장 환영 발자국 (이번에 받았으면 그 수, 아니면 0). 하루 상한과 상관없음
  welcome: number;
  // 이번 도장으로 새로 받은 배지
  newBadges: BadgeView[];
  today: FootprintToday;
  balance: number;
}

export interface FootprintToday {
  used: number;
  limit: number;
  remaining: number;
}

interface DuplicateHit {
  reason: "duplicate_exact" | "duplicate_near";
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

/** 쿠폰 받기 중(held·submitted)이라 잡혀 있는 발자국. 원장에는 쓰지 않음 */
export async function footprintHeld(db: Db | Tx, userId: number): Promise<number> {
  const sum = await db.couponOp.aggregate({
    where: { userId, status: { in: ["held", "submitted"] } },
    _sum: { footprintCost: true },
  });
  return sum._sum.footprintCost ?? 0;
}

/** 사용 가능 잔액 = 원장 합계(적립 − 확정 사용) − 홀드 */
export async function footprintBalance(db: Db | Tx, userId: number): Promise<number> {
  const sum = await db.footprintLedger.aggregate({ where: { userId }, _sum: { amount: true } });
  return (sum._sum.amount ?? 0) - (await footprintHeld(db, userId));
}

export async function footprintToday(db: Db | Tx, userId: number, nowMs: number): Promise<FootprintToday> {
  const used = await db.stamp.count({
    where: { userId, kstDate: kstDateValue(nowMs), footprintStatus: { in: COUNTED } },
  });
  return { used, limit: DAILY_FOOTPRINT_LIMIT, remaining: Math.max(0, DAILY_FOOTPRINT_LIMIT - used) };
}

/** 재방문 → 하루 상한 순으로 발자국을 못 받는 이유 (받을 수 있으면 null) */
async function footprintBlocker(db: Db | Tx, userId: number, placeId: number, nowMs: number): Promise<"revisit" | "daily_limit" | null> {
  const earned = await db.stamp.findFirst({
    where: { userId, placeId, footprintStatus: { in: COUNTED } },
    select: { id: true },
  });
  if (earned) return "revisit";
  if ((await footprintToday(db, userId, nowMs)).remaining === 0) return "daily_limit";
  return null;
}

/**
 * 재촬영 권유 횟수를 하나 올림. 한도 안이면 남은 재촬영 수, 이미 한도면 null.
 * INSERT … ON CONFLICT 한 문장이라 동시 요청에도 한도를 넘지 않음
 */
async function takeRetake(db: Db, userId: number, placeId: number, date: Date, max: number): Promise<number | null> {
  if (max <= 0) return null;
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO photo_retakes (user_id, place_id, kst_date, count)
    VALUES (${userId}, ${placeId}, ${date}::date, 1)
    ON CONFLICT (user_id, place_id, kst_date)
    DO UPDATE SET count = photo_retakes.count + 1 WHERE photo_retakes.count < ${max}
    RETURNING count`;
  return rows[0] ? max - rows[0].count + 1 : null;
}

const RETAKE_MESSAGE: Record<RetakeReason, string> = {
  low_similarity: "사진에서 장소가 잘 보이지 않아요. 장소가 잘 보이게 다시 찍어볼래요?",
  screen_suspect: "화면을 찍은 사진 같아요. 그 자리에서 장소를 직접 다시 찍어볼래요?",
};

function alreadyToday(): CheckInError {
  return new CheckInError(409, "ALREADY_STAMPED_TODAY", "오늘은 이 장소에서 이미 도장을 받았어요. 내일 다시 찍을 수 있어요.");
}

/**
 * 체크인. 검사 순서: 장소 → 숨긴 장소 → 축제 기간 → GPS 반경 → 오늘 이미 받음 → 사진 형식 → 사진 중복 → 사진 판정(유사도·화면)
 * → (재촬영 권유면 422로 끝) → IPFS 업로드 → (사용자 락 트랜잭션) 재방문 → 하루 상한 → 도장·원장 기록 → 첫 도장 환영 발자국 → 배지 판정.
 * 도장은 사진이 없거나 중복이어도 남고, 발자국은 사진이 통과해야 1개 (분석 실패면 보류 후 자동 재검사).
 */
export async function checkIn(db: Db, deps: CheckInDeps, input: CheckInInput): Promise<CheckInResult> {
  const { nowMs } = deps;
  const today = kstDate(nowMs);

  const place = await db.place.findUnique({
    where: { id: input.placeId },
    select: {
      id: true,
      name: true,
      type: true,
      lat: true,
      lng: true,
      radiusMeter: true,
      regionCode: true,
      eventStart: true,
      eventEnd: true,
      imageUrl: true,
      hidden: true,
    },
  });
  if (!place) throw new CheckInError(404, "PLACE_NOT_FOUND", "지금은 없는 장소예요. 지도에서 다시 골라 주세요.");
  // 수집 기준에서 빠진 장소: 이미 받은 도장은 남지만 새 도장은 받을 수 없음
  if (place.hidden) throw new CheckInError(403, "PLACE_HIDDEN", "지금은 도장을 받을 수 없는 장소예요. 지도에서 다른 장소를 골라 주세요.");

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
  let verdict: PhotoVerdict | null = null;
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
    if (!duplicate) {
      verdict = await checkPhoto(db, deps.photoCheck, place, photo.jpeg);
      // 발자국을 받을 수 있을 때만 재촬영을 권함 (재방문·상한이면 다시 찍어도 소용없음)
      if (verdict.result === "retake" && !input.stampOnly && !(await footprintBlocker(db, input.userId, place.id, nowMs))) {
        const retakesLeft = await takeRetake(db, input.userId, place.id, dateValue, deps.retakeMax);
        if (retakesLeft !== null) {
          throw new CheckInError(422, "RETAKE_SUGGESTED", RETAKE_MESSAGE[verdict.reason], {
            reason: verdict.reason,
            retakesLeft,
            similarity: verdict.similarity,
            screenScore: verdict.screenScore,
          });
        }
      }
      // 중복이 아닌 사진은 올림 (유사도가 낮아 도장만 받는 사진도 여권에 남김)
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
        if (duplicate) {
          photoCid = null;
          verdict = null;
        }
      }

      let verifyStatus: VerifyStatus | null = null;
      let verifyReason: VerifyReason | null = null;
      if (duplicate) {
        verifyStatus = "rejected";
        verifyReason = duplicate.reason;
      } else if (verdict) {
        verifyStatus = verdict.result === "verified" ? "verified" : verdict.result === "retake" ? "rejected" : "pending";
        verifyReason = verdict.reason;
      }

      let reason: FootprintReason | null = null;
      let footprintStatus: FootprintStatus = "none";
      if (!photo) {
        reason = "no_photo";
      } else if (duplicate) {
        reason = "photo_rejected";
      } else {
        reason = await footprintBlocker(tx, input.userId, place.id, nowMs);
        if (!reason) {
          if (verifyStatus === "verified") footprintStatus = "granted";
          else if (verifyStatus === "pending") footprintStatus = "pending";
          else {
            footprintStatus = "rejected";
            reason = "photo_rejected";
          }
        }
      }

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
          verifyReason,
          similarity: verdict?.similarity ?? null,
          screenScore: verdict?.screenScore ?? null,
          nextRecheckAt: verifyStatus === "pending" ? new Date(nowMs + deps.recheckIntervalMs) : null,
          verification: {
            gps: { distanceMeter, radiusMeter: place.radiusMeter },
            ...(duplicate
              ? { duplicate: { stampId: duplicate.stampId, ownPhoto: duplicate.ownPhoto, distance: duplicate.distance } }
              : {}),
            ...(input.stampOnly ? { stampOnly: true } : {}),
          },
          footprintStatus,
          footprintReason: reason,
          memo: input.memo,
          shared: input.shared,
        },
        select: { id: true, createdAt: true },
      });
      if (footprintStatus === "granted") {
        await tx.footprintLedger.create({
          data: { userId: input.userId, kind: "earn", amount: 1, stampId: stamp.id, createdAt: new Date(nowMs) },
        });
      }

      // 첫 도장 환영 발자국: 사진·하루 상한과 상관없이 한 번. grant_key unique라 두 번 쌓이지 않음
      let welcome = 0;
      if (deps.welcomeFootprints > 0 && (await tx.stamp.count({ where: { userId: input.userId } })) === 1) {
        const added = await tx.footprintLedger.createMany({
          data: [{ userId: input.userId, kind: "welcome", amount: deps.welcomeFootprints, grantKey: `welcome:${input.userId}`, createdAt: new Date(nowMs) }],
          skipDuplicates: true,
        });
        if (added.count > 0) welcome = deps.welcomeFootprints;
      }

      const newBadges = await awardBadges(tx, input.userId, nowMs, deps.badgeRules);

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
        footprint: { status: footprintStatus, granted: footprintStatus === "granted", reason },
        photo: {
          status: verifyStatus,
          reason: verifyReason,
          similarity: verdict?.similarity ?? null,
          screenScore: verdict?.screenScore ?? null,
        },
        welcome,
        newBadges,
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
