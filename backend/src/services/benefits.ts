import crypto from "node:crypto";
import { type PartnerItem } from "../types.js";

export const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 서명용 메시지 유효시간 5분
export const CODE_TTL_MS = 10 * 60 * 1000; // 승인 코드 유효시간 10분
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

interface Challenge {
  nonce: string;
  message: string;
  expiresAt: number;
  used: boolean;
}

/**
 * 한국 시간 기준 날짜 문자열 (YYYY-MM-DD). 하루 1회 제한의 기준.
 */
export function kstDateKey(nowMs: number): string {
  return new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export function buildChallengeMessage(params: {
  partner: PartnerItem;
  address: string;
  nonce: string;
  expiresAt: number;
}): string {
  return [
    "LogTrip 제휴 혜택 인증",
    `업체: ${params.partner.name}`,
    `지갑: ${params.address}`,
    `Nonce: ${params.nonce}`,
    `만료: ${new Date(params.expiresAt).toISOString()}`,
  ].join("\n");
}

export function generateBenefitCode(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

/**
 * 혜택 검증용 메모리 저장소. 시연용이라 서버 재시작 시 초기화된다.
 * - challenges: (지갑, 업체)별 가장 최근에 발급한 서명용 메시지
 * - redemptions: (지갑, 업체)별 마지막 승인 날짜(KST)
 */
export function createBenefitStore() {
  const challenges = new Map<string, Challenge>();
  const redemptions = new Map<string, string>();

  const keyOf = (address: string, partnerId: string) =>
    `${address.toLowerCase()}:${partnerId}`;

  return {
    issueChallenge(partner: PartnerItem, address: string, nowMs: number): Challenge {
      const nonce = crypto.randomBytes(16).toString("hex");
      const expiresAt = nowMs + CHALLENGE_TTL_MS;
      const message = buildChallengeMessage({ partner, address, nonce, expiresAt });
      const challenge: Challenge = { nonce, message, expiresAt, used: false };
      challenges.set(keyOf(address, partner.id), challenge);
      return challenge;
    },

    getChallenge(address: string, partnerId: string): Challenge | undefined {
      return challenges.get(keyOf(address, partnerId));
    },

    hasRedeemedToday(address: string, partnerId: string, nowMs: number): boolean {
      return redemptions.get(keyOf(address, partnerId)) === kstDateKey(nowMs);
    },

    markRedeemed(address: string, partnerId: string, nowMs: number): void {
      redemptions.set(keyOf(address, partnerId), kstDateKey(nowMs));
    },
  };
}
