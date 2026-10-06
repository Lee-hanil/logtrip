"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useAccount, useConnect, useSignMessage } from "wagmi";
import {
  type BenefitApproved,
  type BenefitChallenge,
  type BenefitRejected,
  type BenefitRejectReason,
  type Partner,
} from "@/types";
import { PassportStamp } from "@/components/PassportStamp";
import { LocationsStatus } from "@/components/LocationsStatus";
import { RegionTag } from "@/components/RegionTag";
import { useLocations } from "@/hooks/useLocations";
import { useMyVisits } from "@/hooks/useMyVisits";
import { getRegionColor } from "@/theme/regions";
import { BACKEND_URL, fetchPartners } from "@/utils/benefits";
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

  // 연결 명소가 /locations에 없으면 받을 수 없는 혜택으로 보여줌
  const {
    getLocation,
    isLoading: loadingLocations,
    isError: locationsError,
    isRetrying: retryingLocations,
    retry: retryLocations,
  } = useLocations();
  const my = useMyVisits();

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

  // 티켓 도장 날짜: 이 명소의 가장 최근 방문
  const visitTimestamp = partner ? my.stampByLocation.get(partner.locationId)?.latest.timestamp : undefined;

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
            ? "지갑에서 서명을 취소했어요. 혜택 받기를 다시 누르고 서명해 주세요."
            : "지갑 서명을 받지 못했어요. 지갑 연결을 확인하고 다시 눌러 주세요."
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
      setClientError("서버에 연결하지 못했어요. 백엔드 서버가 켜져 있는지 확인하고 다시 눌러 주세요.");
    } finally {
      setStep("idle");
    }
  };

  const notice = (title: string, body: string) => (
    <PageContainer>
      <div className="rounded-card bg-card border border-line p-8 text-center space-y-4">
        <p className="text-base font-extrabold text-ink">{title}</p>
        <p className="text-sm text-muted leading-relaxed">{body}</p>
        <Link href="/benefits" className="inline-flex h-12 px-6 items-center rounded-btn bg-ink text-white text-sm font-extrabold">
          혜택 목록으로
        </Link>
      </div>
    </PageContainer>
  );

  if (locationsError) {
    return (
      <LocationsStatus isError isRetrying={retryingLocations} onRetry={retryLocations} className="flex-1 p-8" />
    );
  }

  if (partnerState === "loading" || loadingLocations) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <p className="text-sm font-semibold text-muted">혜택 정보를 불러오는 중이에요</p>
      </div>
    );
  }

  if (partnerState === "error") {
    return notice("혜택 정보를 불러오지 못했어요", "백엔드 서버가 켜져 있는지 확인하고 다시 열어 주세요.");
  }

  if (partnerState !== "ready" || !partner) {
    return notice("찾을 수 없는 혜택이에요", "혜택 목록에서 다시 골라 주세요.");
  }

  const location = getLocation(partner.locationId);
  if (!location) {
    return notice("지금은 받을 수 없는 혜택이에요", "연결된 명소가 지금 목록에 없어요. 다른 혜택을 골라 주세요.");
  }

  const color = getRegionColor(location.region);
  const isBusy = step !== "idle";
  const busyLabel =
    step === "challenge" ? "인증 메시지를 받는 중이에요" : step === "signing" ? "지갑에서 서명해 주세요" : "방문 기록을 확인하는 중이에요";

  return (
    <PageContainer>
      <div className="space-y-4">
        <Link href="/benefits" className="inline-block text-sm font-semibold text-muted">
          혜택 목록으로
        </Link>

        {/* 쿠폰 티켓: 위 지역 컬러 띠 / 업체와 혜택 / 점선 절취선 / 받기 또는 승인 코드 */}
        <div className="rounded-card bg-card border border-line overflow-hidden">
          <span className="block h-2.5" style={{ backgroundColor: color.fill }} aria-hidden="true" />

          <div className="p-5 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
              <span className="font-semibold">{partner.category}</span>
              <RegionTag region={location.region} />
              {approved && (
                <span
                  className={`ml-auto h-6 px-2 rounded-full text-[11px] font-extrabold flex items-center ${
                    approved.expiresAt > nowMs ? "bg-lemon text-ink" : "bg-bg text-muted"
                  }`}
                >
                  {approved.expiresAt > nowMs ? "승인됐어요" : "만료됐어요"}
                </span>
              )}
            </div>
            <h1 className="text-2xl font-extrabold text-ink leading-tight">{partner.name}</h1>
            <p className="text-lg font-semibold text-ink">{partner.benefit}</p>
            {!approved && (
              <p className="text-sm text-muted leading-relaxed">
                {location.name} 도장이 있으면 받을 수 있어요. 지갑 서명은 본인 확인용이라 수수료가 들지 않아요.
              </p>
            )}
          </div>

          <div className="relative border-t-2 border-dashed border-line" aria-hidden="true">
            <span className="absolute -left-[10px] -top-[10px] w-[18px] h-[18px] rounded-full bg-bg border border-line" />
            <span className="absolute -right-[10px] -top-[10px] w-[18px] h-[18px] rounded-full bg-bg border border-line" />
          </div>

          <div className="p-5">
            {approved ? (
              <ApprovedTicket
                ticket={approved}
                nowMs={nowMs}
                locationName={location.name}
                region={location.region}
                stampTimestamp={visitTimestamp ?? Math.floor((approved.expiresAt - 10 * 60 * 1000) / 1000)}
              />
            ) : (
              <div className="space-y-4">
                {rejected && (
                  <div role="alert" className="rounded-btn bg-bg p-4 space-y-2.5">
                    <p className="text-base font-extrabold text-danger">{REJECT_TITLES[rejected.reason]}</p>
                    <p className="text-sm text-ink">{rejected.error}</p>
                    {rejected.reason === "NOT_VISITED" ? (
                      <Link
                        href={`/check-in/${rejected.locationId ?? partner.locationId}`}
                        className="inline-flex h-10 px-4 items-center rounded-btn bg-ink text-white text-sm font-extrabold"
                      >
                        {location.name} 도장 찍기
                      </Link>
                    ) : rejected.reason === "DAILY_LIMIT" ? (
                      <Link href="/benefits" className="inline-block text-sm font-semibold text-ink underline underline-offset-4">
                        다른 혜택 보기
                      </Link>
                    ) : null}
                  </div>
                )}

                {clientError && <p role="alert" className="text-sm text-danger">{clientError}</p>}

                {!isConnected ? (
                  <button
                    type="button"
                    onClick={() => connect({ connector: connectors[0] })}
                    disabled={isConnecting || connectors.length === 0}
                    className="w-full py-4 rounded-btn bg-ink text-white text-base font-extrabold disabled:opacity-50"
                  >
                    {isConnecting ? "연결 중" : "지갑 연결"}
                  </button>
                ) : (
                  rejected?.reason !== "DAILY_LIMIT" && (
                    <button
                      type="button"
                      onClick={handleClaim}
                      disabled={isBusy}
                      className="w-full py-4 rounded-btn bg-point text-white text-base font-extrabold disabled:opacity-60"
                    >
                      {isBusy ? busyLabel : rejected || clientError ? "다시 받기" : "혜택 받기"}
                    </button>
                  )
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </PageContainer>
  );
}

/**
 * 가게 직원에게 보여주는 승인 부분: 6자리 코드, 남은 시간, 명소 도장
 */
function ApprovedTicket({
  ticket,
  nowMs,
  locationName,
  region,
  stampTimestamp,
}: {
  ticket: BenefitApproved;
  nowMs: number;
  locationName: string;
  region?: string;
  stampTimestamp: number | bigint;
}) {
  const remainingMs = ticket.expiresAt - nowMs;
  const isExpired = remainingMs <= 0;

  return (
    <div className="space-y-4">
      <div>
        <span className="block text-xs font-semibold text-muted">직원 확인 코드</span>
        <p
          className={`text-5xl sm:text-6xl font-extrabold tracking-[0.12em] tabular-nums ${
            isExpired ? "text-muted line-through" : "text-ink"
          }`}
        >
          {ticket.code}
        </p>
      </div>

      <div className="flex items-end justify-between gap-3">
        <div>
          <span className="block text-xs font-semibold text-muted">남은 시간</span>
          <p className={`text-2xl font-extrabold tabular-nums ${isExpired ? "text-danger" : "text-ink"}`} aria-live="polite">
            {formatCountdown(remainingMs)}
          </p>
        </div>
        <PassportStamp
          locationId={ticket.partner.locationId}
          locationName={locationName}
          region={region}
          timestamp={stampTimestamp}
          size={96}
        />
      </div>

      <p className="text-sm text-muted border-t border-line pt-3">
        {isExpired
          ? "코드 유효 시간이 지났어요. 같은 가게 혜택은 하루에 한 번 받을 수 있어요."
          : "이 화면을 직원에게 보여 주세요. 도장은 그대로 남아요."}
      </p>
    </div>
  );
}
