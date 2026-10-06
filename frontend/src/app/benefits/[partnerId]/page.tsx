"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useAccount, useConnect, useReadContract, useSignMessage } from "wagmi";
import {
  type BenefitApproved,
  type BenefitChallenge,
  type BenefitRejected,
  type BenefitRejectReason,
  type Partner,
  type Visit,
} from "@/types";
import { TRAVEL_LOG_ADDRESS, TRAVEL_LOG_ABI } from "@/config/contract";
import { PassportStamp } from "@/components/PassportStamp";
import { RegionTag } from "@/components/RegionTag";
import { useLocations } from "@/hooks/useLocations";
import { BACKEND_URL, fetchPartners, latestVisitByLocation } from "@/utils/benefits";
import { getLocationName } from "@/utils/locationName";
import { PageContainer } from "@/components/shell/PageContainer";

const REJECT_TITLES: Record<BenefitRejectReason, string> = {
  NOT_VISITED: "방문 기록 없음",
  SIGNATURE_MISMATCH: "서명 불일치",
  EXPIRED: "인증 시간 만료",
  NONCE_USED: "이미 사용한 인증",
  CHALLENGE_NOT_FOUND: "인증 메시지 없음",
  DAILY_LIMIT: "오늘 이미 받음",
  CHAIN_UNAVAILABLE: "방문 기록 조회 실패",
};

// 하루 1회 제한이 있으므로 승인 코드는 만료 전까지 새로고침해도 유지
const ticketStorageKey = (partnerId: string, address: string) =>
  `logtrip:benefit:${partnerId}:${address.toLowerCase()}`;

function loadTicket(partnerId: string, address: string): BenefitApproved | null {
  try {
    const raw = sessionStorage.getItem(ticketStorageKey(partnerId, address));
    if (!raw) return null;
    const ticket = JSON.parse(raw) as BenefitApproved;
    return ticket.expiresAt > Date.now() ? ticket : null;
  } catch {
    return null;
  }
}

function saveTicket(partnerId: string, address: string, ticket: BenefitApproved) {
  try {
    sessionStorage.setItem(ticketStorageKey(partnerId, address), JSON.stringify(ticket));
  } catch {
    // 저장 실패 시 화면 표시만 유지
  }
}

function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const mm = String(Math.floor(total / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function isUserRejection(error: unknown): boolean {
  const message = String((error as any)?.shortMessage || (error as any)?.message || "").toLowerCase();
  return (
    (error as any)?.code === 4001 ||
    message.includes("user rejected") ||
    message.includes("user denied")
  );
}

export default function BenefitDetailPage() {
  const params = useParams();
  const partnerId = String(params?.partnerId ?? "");

  const { address, isConnected } = useAccount();
  const { connectors, connect, isPending: isConnecting } = useConnect();
  const { signMessageAsync } = useSignMessage();

  const [partner, setPartner] = useState<Partner | null>(null);
  const [partnerState, setPartnerState] = useState<"loading" | "ready" | "missing" | "error">(
    "loading"
  );

  const [step, setStep] = useState<"idle" | "challenge" | "signing" | "verifying">("idle");
  const [approved, setApproved] = useState<BenefitApproved | null>(null);
  const [rejected, setRejected] = useState<BenefitRejected | null>(null);
  const [clientError, setClientError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // 연결 명소의 지역 표시용 (실패해도 혜택 인증은 그대로 진행)
  const { getLocation } = useLocations();

  useEffect(() => {
    fetchPartners()
      .then((list) => {
        const found = list.find((p) => p.id === partnerId) ?? null;
        setPartner(found);
        setPartnerState(found ? "ready" : "missing");
      })
      .catch(() => setPartnerState("error"));
  }, [partnerId]);

  // 지갑이 바뀌면 그 지갑의 유효한 승인 티켓만 복원
  useEffect(() => {
    setRejected(null);
    setClientError(null);
    setApproved(address ? loadTicket(partnerId, address) : null);
  }, [partnerId, address]);

  // 승인 코드 남은 유효시간 카운트다운
  useEffect(() => {
    if (!approved) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [approved]);

  const { data: rawVisits } = useReadContract({
    address: TRAVEL_LOG_ADDRESS,
    abi: TRAVEL_LOG_ABI,
    functionName: "getVisits",
    args: address ? [address] : undefined,
    query: {
      enabled: Boolean(isConnected && address),
    },
  });

  const visitTimestamp = useMemo(
    () =>
      partner
        ? latestVisitByLocation(rawVisits as Visit[] | undefined).get(partner.locationId)
        : undefined,
    [rawVisits, partner]
  );

  const handleClaim = async () => {
    if (!address || !partner) return;
    setRejected(null);
    setClientError(null);

    try {
      setStep("challenge");
      const challengeRes = await fetch(
        `${BACKEND_URL}/benefits/challenge?address=${address}&partnerId=${encodeURIComponent(partner.id)}`
      );
      if (!challengeRes.ok) {
        const body = await challengeRes.json().catch(() => ({}));
        throw new Error(body.error || `challenge ${challengeRes.status}`);
      }
      const challenge = (await challengeRes.json()) as BenefitChallenge;

      setStep("signing");
      let signature: `0x${string}`;
      try {
        signature = await signMessageAsync({ message: challenge.message });
      } catch (err) {
        setClientError(
          isUserRejection(err)
            ? "지갑에서 서명을 취소했어요. '혜택 받기'를 다시 누르고 서명하세요."
            : "지갑 서명을 받지 못했어요. 지갑 연결을 확인하고 다시 누르세요."
        );
        return;
      }

      setStep("verifying");
      const verifyRes = await fetch(`${BACKEND_URL}/benefits/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, partnerId: partner.id, signature }),
      });
      const body = await verifyRes.json().catch(() => ({}));

      if (body.approved === true) {
        const ticket = body as BenefitApproved;
        saveTicket(partner.id, address, ticket);
        setNowMs(Date.now());
        setApproved(ticket);
      } else if (body.reason) {
        setRejected(body as BenefitRejected);
      } else {
        setClientError(body.error || `혜택 확인에 실패했어요. (${verifyRes.status})`);
      }
    } catch {
      setClientError("서버에 연결하지 못했어요. 백엔드 서버가 켜져 있는지 확인하고 다시 누르세요.");
    } finally {
      setStep("idle");
    }
  };

  if (partnerState === "loading") {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <p className="font-mono text-xs text-ink-black">제휴업체 정보를 불러오는 중입니다...</p>
      </div>
    );
  }

  if (partnerState !== "ready" || !partner) {
    return (
      <div className="max-w-[390px] mx-auto w-full px-4 py-12 text-center space-y-4">
        <p className="text-sm text-ink-black">
          {partnerState === "missing"
            ? "해당 제휴업체를 찾을 수 없어요."
            : "제휴업체 정보를 불러오지 못했어요. 백엔드 서버가 켜져 있는지 확인하세요."}
        </p>
        <Link
          href="/benefits"
          className="inline-block px-4 py-2 bg-cover-navy text-paper text-xs font-semibold rounded-[2px]"
        >
          제휴업체 목록으로
        </Link>
      </div>
    );
  }

  const locationName = getLocationName(partner.locationName, partner.locationId);
  const region = getLocation(partner.locationId)?.region;
  const isBusy = step !== "idle";
  const busyLabel =
    step === "challenge" ? "인증 메시지 받는 중" : step === "signing" ? "지갑에서 서명하세요" : "방문 기록 확인 중";

  return (
    <PageContainer>
      <div className="max-w-[480px] mx-auto border-2 border-cover-navy bg-paper passport-guilloche-sheet">
        <header className="p-5 border-b-2 border-cover-navy bg-paper/90 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <Link href="/benefits" className="text-ink-black/70 underline underline-offset-4">
              제휴업체 목록
            </Link>
            <span className="flex items-center gap-1.5 font-mono text-xs text-ink-black/70">
              {partner.category} · {locationName}
              <RegionTag region={region} />
            </span>
          </div>
          <h1 className="font-display text-3xl tracking-tight text-ink-black">{partner.name}</h1>
        </header>

        {approved ? (
          <ApprovedTicket
            ticket={approved}
            nowMs={nowMs}
            locationName={locationName}
            stampTimestamp={visitTimestamp ?? Math.floor((approved.expiresAt - 10 * 60 * 1000) / 1000)}
          />
        ) : (
          <div className="p-5 space-y-5">
            <div className="border border-guilloche bg-paper p-4 space-y-1">
              <span className="block text-[11px] text-ink-black/60">혜택</span>
              <p className="text-base font-semibold text-ink-black">{partner.benefit}</p>
              <p className="text-xs text-ink-black/70 pt-1">
                {locationName} 방문 도장이 있으면 받을 수 있어요. 지갑 서명은 본인 확인용이라
                수수료가 들지 않아요.
              </p>
            </div>

            {rejected && (
              <div className="border-2 border-ink-red bg-paper p-4 space-y-3">
                <p className="font-display text-lg text-ink-red">{REJECT_TITLES[rejected.reason]}</p>
                <p className="text-sm text-ink-black">{rejected.error}</p>
                {rejected.reason === "NOT_VISITED" ? (
                  <Link
                    href={`/check-in/${rejected.locationId ?? partner.locationId}`}
                    className="inline-block px-4 py-2 bg-cover-navy text-paper text-xs font-semibold rounded-[2px]"
                  >
                    {locationName} 체크인하기
                  </Link>
                ) : rejected.reason === "DAILY_LIMIT" ? (
                  <Link
                    href="/benefits"
                    className="inline-block text-xs font-semibold text-cover-navy underline underline-offset-4"
                  >
                    다른 제휴업체 보기
                  </Link>
                ) : null}
              </div>
            )}

            {clientError && <p className="text-sm text-ink-red">{clientError}</p>}

            {!isConnected ? (
              <button
                type="button"
                onClick={() => connect({ connector: connectors[0] })}
                disabled={isConnecting}
                className="w-full py-3 bg-cover-navy text-paper text-sm font-bold rounded-[2px] disabled:opacity-50"
              >
                {isConnecting ? "연결 중" : "지갑 연결하기"}
              </button>
            ) : (
              rejected?.reason !== "DAILY_LIMIT" && (
                <button
                  type="button"
                  onClick={handleClaim}
                  disabled={isBusy}
                  className="w-full py-3 bg-cover-navy text-paper text-sm font-bold rounded-[2px] disabled:opacity-60"
                >
                  {isBusy ? busyLabel : rejected || clientError ? "다시 받기" : "혜택 받기"}
                </button>
              )
            )}
          </div>
        )}
      </div>
    </PageContainer>
  );
}

/**
 * 업체 직원에게 보여주는 승인 화면: 여권 내지에 끼운 절취선 티켓
 */
function ApprovedTicket({
  ticket,
  nowMs,
  locationName,
  stampTimestamp,
}: {
  ticket: BenefitApproved;
  nowMs: number;
  locationName: string;
  stampTimestamp: number | bigint;
}) {
  const remainingMs = ticket.expiresAt - nowMs;
  const isExpired = remainingMs <= 0;

  return (
    <div className="p-4 sm:p-6">
      <div className="relative bg-paper border-2 border-cover-navy shadow-[4px_4px_0_0_#0F1E3C]">
        {/* 윗부분: 업체명과 혜택 */}
        <div className="p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] tracking-widest text-cover-navy">
              BENEFIT TICKET
            </span>
            <span
              className={`font-mono text-[11px] font-semibold ${
                isExpired ? "text-ink-red" : "text-ink-teal"
              }`}
            >
              {isExpired ? "만료됨" : "승인됨"}
            </span>
          </div>
          <h2 className="font-display text-2xl tracking-tight text-ink-black">
            {ticket.partner.name}
          </h2>
          <p className="text-base font-semibold text-ink-black">{ticket.partner.benefit}</p>
        </div>

        {/* 절취선: 점선 + 양옆 반원 펀치 */}
        <div className="relative h-0 border-t-2 border-dashed border-cover-navy/60">
          <span className="absolute -left-[13px] -top-[12px] w-[22px] h-[22px] rounded-full bg-paper border-2 border-cover-navy [clip-path:inset(0_0_0_50%)]" />
          <span className="absolute -right-[13px] -top-[12px] w-[22px] h-[22px] rounded-full bg-paper border-2 border-cover-navy [clip-path:inset(0_50%_0_0)]" />
        </div>

        {/* 아랫부분: 직원 확인용 코드, 카운트다운, 명소 도장 */}
        <div className="relative p-5 space-y-4">
          <div>
            <span className="block text-[11px] text-ink-black/60">직원 확인 코드</span>
            <p
              className={`font-mono text-5xl sm:text-6xl font-semibold tracking-[0.18em] ${
                isExpired ? "text-ink-black/30 line-through" : "text-ink-black"
              }`}
            >
              {ticket.code}
            </p>
          </div>

          <div className="flex items-end justify-between gap-3">
            <div>
              <span className="block text-[11px] text-ink-black/60">남은 유효시간</span>
              <p
                className={`font-mono text-2xl font-semibold ${
                  isExpired ? "text-ink-red" : "text-ink-teal"
                }`}
                aria-live="polite"
              >
                {formatCountdown(remainingMs)}
              </p>
            </div>
            <div className="-mr-2 -mb-2 pointer-events-none">
              <PassportStamp
                locationId={ticket.partner.locationId}
                locationName={locationName}
                timestamp={stampTimestamp}
              />
            </div>
          </div>

          <p className="text-xs text-ink-black/80 border-t border-guilloche pt-3">
            {isExpired
              ? "코드 유효시간이 지났어요. 혜택은 같은 업체에서 하루 한 번 받을 수 있어요."
              : "방문 기록은 그대로 남아요. 이 화면을 직원에게 보여주세요."}
          </p>
        </div>
      </div>
    </div>
  );
}
