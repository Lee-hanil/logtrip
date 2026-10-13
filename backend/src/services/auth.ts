import crypto from "node:crypto";

import type { Db } from "../db.js";
import type { Role } from "../generated/prisma/client.js";
import type { OAuthProfile, ProviderName } from "./oauth.js";
import { createEncryptedWallet } from "./wallet.js";

export const SESSION_COOKIE = "lt_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/** "a@x.com, B@y.com" → 소문자 집합 */
export function parseAdminEmails(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  );
}

/**
 * 역할은 로그인할 때마다 다시 정함.
 * admin: 구글 로그인 + 인증된 이메일 + ADMIN_EMAILS에 있음 (카카오는 이메일이 없어 admin이 될 수 없음)
 * merchant: 가게 신청이 승인된 경우만 (이메일과 무관)
 * 나머지: traveler
 */
export function decideRole({
  provider,
  profile,
  adminEmails,
  merchantApproved,
}: {
  provider: ProviderName;
  profile: OAuthProfile;
  adminEmails: Set<string>;
  merchantApproved: boolean;
}): Role {
  if (provider === "google" && profile.emailVerified && profile.email && adminEmails.has(profile.email)) {
    return "admin";
  }
  return merchantApproved ? "merchant" : "traveler";
}

/**
 * 로그인한 사용자를 찾거나 만들고, 지갑이 없으면 이때 만듦 (한 트랜잭션).
 * 식별은 provider + providerUserId. 같은 이메일이라도 제공자가 다르면 다른 계정.
 */
export async function upsertUserOnLogin(
  db: Db,
  {
    provider,
    profile,
    adminEmails,
    masterKey,
    now,
  }: { provider: ProviderName; profile: OAuthProfile; adminEmails: Set<string>; masterKey: Buffer; now: Date }
) {
  return db.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({
      where: { provider_providerUserId: { provider, providerUserId: profile.providerUserId } },
      include: { merchant: { select: { status: true } } },
    });
    const role = decideRole({
      provider,
      profile,
      adminEmails,
      merchantApproved: existing?.merchant?.status === "approved",
    });
    const wallet = existing?.walletAddress ? null : createEncryptedWallet(masterKey);
    const fields = {
      nickname: profile.nickname,
      email: profile.email,
      emailVerified: profile.emailVerified,
      role,
      lastLoginAt: now,
      ...(wallet ? { walletAddress: wallet.address, encryptedKey: wallet.encryptedKey } : {}),
    };

    if (existing) {
      return tx.user.update({ where: { id: existing.id }, data: fields });
    }
    return tx.user.create({ data: { provider, providerUserId: profile.providerUserId, ...fields } });
  });
}

export async function createSession(db: Db, userId: number, nowMs: number): Promise<{ token: string; expiresAt: Date }> {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(nowMs + SESSION_TTL_MS);
  await db.session.create({ data: { tokenHash: hashToken(token), userId, expiresAt } });
  return { token, expiresAt };
}

export async function deleteSession(db: Db, token: string) {
  await db.session.deleteMany({ where: { tokenHash: hashToken(token) } });
}

// 응답·세션에서 쓰는 사용자 필드. encryptedKey는 여기서 아예 읽지 않음
export const SESSION_USER_SELECT = {
  id: true,
  provider: true,
  nickname: true,
  email: true,
  role: true,
  walletAddress: true,
  merchant: { select: { id: true, name: true, status: true } },
} as const;

export async function findSessionUser(db: Db, token: string, nowMs: number) {
  const session = await db.session.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { expiresAt: true, user: { select: SESSION_USER_SELECT } },
  });
  if (!session || session.expiresAt.getTime() <= nowMs) return null;
  return session.user;
}

export type SessionUser = NonNullable<Awaited<ReturnType<typeof findSessionUser>>>;

/** 클라이언트에 보내는 사용자 (허용한 필드만 골라 담음) */
export function toPublicUser(user: SessionUser) {
  return {
    id: user.id,
    provider: user.provider,
    nickname: user.nickname,
    email: user.email,
    role: user.role,
    walletAddress: user.walletAddress,
    merchant: user.merchant ? { id: user.merchant.id, name: user.merchant.name, status: user.merchant.status } : null,
  };
}
