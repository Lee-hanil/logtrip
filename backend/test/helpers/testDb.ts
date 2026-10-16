// logtrip_test 전용 클라이언트. npm test의 pretest가 이 DB에 마이그레이션을 적용함
import "../../src/config.js"; // backend/.env 로드
import { createDb } from "../../src/db.js";
import { upsertRegions } from "../../src/services/regions.js";

const url = process.env.DATABASE_URL_TEST || `postgresql://${process.env.USER}@localhost:5432/logtrip_test`;
// 개발 DB를 비우는 사고를 막음
if (!/\/logtrip_test(\?|$)/.test(url)) {
  throw new Error("DATABASE_URL_TEST는 logtrip_test DB를 가리켜야 해요.");
}

export const testDb = createDb(url);

/** v3 테이블을 비우고 시·도 16곳을 다시 넣음 */
export async function resetPlaces() {
  await testDb.$executeRawUnsafe("TRUNCATE places, regions, sync_runs RESTART IDENTITY CASCADE");
  await upsertRegions(testDb);
}

/** 사용자·세션·가게 신청을 비움 */
export async function resetUsers() {
  await testDb.$executeRawUnsafe("TRUNCATE users, sessions, merchants RESTART IDENTITY CASCADE");
}

let seq = 0;
/** 테스트용 장소 한 곳 */
export async function addPlace(fields: {
  name: string;
  lat: number;
  lng: number;
  regionCode?: string;
  type?: "attraction" | "festival";
  eventStart?: string;
  eventEnd?: string;
  imageUrl?: string | null;
  legacyLocationId?: number;
  hidden?: boolean;
  lclsSystm3?: string | null;
  tourapiId?: string;
  sigunguCode?: string | null;
  genre?: string | null;
}) {
  seq += 1;
  return testDb.place.create({
    data: {
      tourapiId: fields.tourapiId ?? `t${seq}`,
      contentTypeId: fields.type === "festival" ? 15 : 12,
      type: fields.type ?? "attraction",
      name: fields.name,
      lat: fields.lat,
      lng: fields.lng,
      regionCode: fields.regionCode ?? "11",
      radiusMeter: fields.type === "festival" ? 500 : 200,
      imageUrl: fields.imageUrl ?? null,
      eventStart: fields.eventStart ? new Date(`${fields.eventStart}T00:00:00Z`) : null,
      eventEnd: fields.eventEnd ? new Date(`${fields.eventEnd}T00:00:00Z`) : null,
      legacyLocationId: fields.legacyLocationId ?? null,
      lclsSystm3: fields.lclsSystm3 ?? null,
      sigunguCode: fields.sigunguCode ?? null,
      genre: fields.genre ?? null,
      hidden: fields.hidden ?? false,
      hiddenReason: fields.hidden ? "no_image" : null,
      syncedAt: new Date(),
    },
  });
}
