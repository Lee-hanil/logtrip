// 체크인·사진 판정 테스트 공용 도구 (실제 CLIP 모델과 Pinata 대신 가짜를 주입)
import request from "supertest";
import sharp from "sharp";

import { createApp } from "../../src/app.js";
import type { config } from "../../src/config.js";
import type { Role } from "../../src/generated/prisma/client.js";
import { createSession } from "../../src/services/auth.js";
import type { UploadToIpfsFn } from "../../src/services/ipfs.js";
import type { PhotoAnalyzer } from "../../src/services/photoCheck.js";
import { testDb } from "./testDb.js";
import { TEST_BADGE_RULES } from "./badges.js";
import type { BadgeRules } from "../../src/services/badges.js";

export const DAY_MS = 24 * 60 * 60 * 1000;
// KST 2026-10-13 12:00
export const NOON_KST = Date.parse("2026-10-13T03:00:00Z");

// 서울 시청 근처 (서로 1km 이상 떨어진 장소들을 만들 때 기준)
export const BASE = { lat: 37.5665, lng: 126.978 };
export const at = (i: number) => ({ lat: BASE.lat + i * 0.01, lng: BASE.lng });

// 허용 호스트의 기준 사진 URL (가짜 다운로드가 REFERENCE_IMAGE를 돌려줌)
export const REFERENCE_URL = "https://tong.visitkorea.or.kr/cms/resource/ref.jpg";
export const REFERENCE_IMAGE = Buffer.from("reference-image");

// 8×8 무작위 회색 칸을 256px로 키운 PNG. seed가 같으면 같은 그림
export async function blockImage(seed: number): Promise<Buffer> {
  let x = seed * 2654435761 + 1;
  const rand = () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
  const raw = Buffer.alloc(8 * 8 * 3);
  for (let i = 0; i < 64; i++) raw.fill(Math.floor(rand() * 256), i * 3, i * 3 + 3);
  return sharp(raw, { raw: { width: 8, height: 8, channels: 3 } })
    .resize(256, 256, { kernel: "nearest" })
    .png()
    .toBuffer();
}

/** 가짜 CLIP: 체크인 사진과 기준 사진의 코사인 유사도가 state.similarity가 되게 임베딩을 만듦 */
export interface AnalyzerState {
  similarity: number;
  screen: number;
  fail: boolean;
  delayMs: number;
  embedCalls: number;
}

export function fakeAnalyzer(state: AnalyzerState): PhotoAnalyzer {
  return {
    modelId: "fake-clip",
    async embedImage(image) {
      state.embedCalls += 1;
      if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
      if (state.fail) throw new Error("model load failed");
      if (image.equals(REFERENCE_IMAGE)) return [1, 0];
      const s = state.similarity;
      return [s, Math.sqrt(Math.max(0, 1 - s * s))];
    },
    async screenScore() {
      return state.screen;
    },
  };
}

export function setup(
  options: {
    rateLimit?: number;
    // 첫 도장 환영 발자국 (기본 0: 다른 테스트의 잔액 계산을 단순하게)
    welcome?: number;
    badgeRules?: BadgeRules;
    upload?: UploadToIpfsFn;
    config?: Partial<typeof config>;
  } = {}
) {
  const clock = { now: NOON_KST };
  const uploads: Buffer[] = [];
  const referenceFetches: string[] = [];
  const analyzer: AnalyzerState = { similarity: 0.9, screen: 0.05, fail: false, delayMs: 0, embedCalls: 0 };
  let cidSeq = 0;
  const uploadToIpfs: UploadToIpfsFn =
    options.upload ??
    (async ({ buffer }) => {
      uploads.push(buffer);
      cidSeq += 1;
      return { cid: `bafytest${cidSeq}` };
    });
  const photoCheckOptions = {
    similarityMin: 0.7,
    screenSuspectMin: 0.6,
    timeoutMs: 2000,
    referenceHosts: ["tong.visitkorea.or.kr"],
  };
  const fetchReferenceImage = async (url: string) => {
    referenceFetches.push(url);
    return REFERENCE_IMAGE;
  };
  const photoAnalyzer = fakeAnalyzer(analyzer);
  const app = createApp(
    {
      checkInRateLimit: { windowMs: 60_000, limit: options.rateLimit ?? 1000 },
      welcomeFootprints: options.welcome ?? 0,
      photoCheck: photoCheckOptions,
      photoRetakeMax: 2,
      photoRecheckIntervalMs: 60_000,
      ...options.config,
    },
    {
      db: testDb,
      now: () => clock.now,
      uploadToIpfs,
      photoAnalyzer,
      fetchReferenceImage,
      badgeRules: options.badgeRules ?? TEST_BADGE_RULES,
      geocode: null,
    }
  );
  const photoCheck = {
    analyzer: photoAnalyzer,
    fetchImage: fetchReferenceImage,
    options: { ...photoCheckOptions, ...options.config?.photoCheck },
  };
  return { app, clock, uploads, analyzer, referenceFetches, photoCheck };
}

let userSeq = 0;
export async function makeUser(nickname = "여행자", role: Role = "traveler") {
  userSeq += 1;
  const user = await testDb.user.create({
    data: {
      provider: role === "admin" ? "google" : "kakao",
      providerUserId: `u${userSeq}`,
      nickname,
      role,
      walletAddress: `0x${userSeq.toString(16).padStart(40, "0")}`,
      encryptedKey: "v1:secret",
    },
  });
  const { token } = await createSession(testDb, user.id, NOON_KST);
  return { id: user.id, cookie: `lt_session=${token}` };
}

export interface CheckInFields {
  placeId: number;
  lat: number;
  lng: number;
  memo?: string;
  shared?: boolean;
  stampOnly?: boolean;
  photo?: Buffer;
}

export function checkIn(app: ReturnType<typeof setup>["app"], cookie: string, fields: CheckInFields) {
  let req = request(app)
    .post("/check-ins")
    .set("Cookie", cookie)
    .set("X-LogTrip-Client", "web")
    .field("placeId", String(fields.placeId))
    .field("lat", String(fields.lat))
    .field("lng", String(fields.lng))
    .field("memo", fields.memo ?? "")
    .field("shared", String(fields.shared ?? false));
  if (fields.stampOnly) req = req.field("stampOnly", "true");
  if (fields.photo) req = req.attach("photo", fields.photo, { filename: "shot.png", contentType: "image/png" });
  return req;
}
