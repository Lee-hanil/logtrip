"use client";

import { useConnect } from "wagmi";

type Variant = "chip" | "compact" | "large" | "full";

// 자리마다 버튼 크기만 다르고 동작과 에러 안내는 같습니다
const BUTTON_CLASS: Record<Variant, string> = {
  chip: "h-8 px-3.5 rounded-full bg-ink text-white text-xs font-semibold",
  compact: "h-10 px-4 rounded-btn bg-ink text-white text-sm font-extrabold",
  large: "h-12 px-6 rounded-btn bg-ink text-white text-sm font-extrabold",
  full: "w-full py-4 rounded-btn bg-ink text-white text-base font-extrabold",
};

const WRAPPER_CLASS: Record<Variant, string> = {
  chip: "relative",
  compact: "shrink-0 flex flex-col items-end gap-1.5",
  large: "flex flex-col items-center gap-2",
  full: "w-full space-y-2",
};

const ERROR_CLASS: Record<Variant, string> = {
  chip: "absolute right-0 top-full mt-2 w-[260px] rounded-btn bg-card border border-line shadow-float p-3 text-xs text-danger leading-relaxed",
  compact: "max-w-[240px] text-xs text-danger text-right leading-relaxed",
  large: "max-w-[320px] text-sm text-danger leading-relaxed",
  full: "text-sm text-danger leading-relaxed",
};

interface ErrorLike {
  name?: string;
  code?: number;
  message?: string;
  shortMessage?: string;
  cause?: unknown;
}

/**
 * useConnect 에러를 원인과 해결 방법이 담긴 한국어 문구로 바꿉니다.
 * wagmi는 지갑 에러를 cause로 감싸므로 cause 체인을 따라가며 확인합니다.
 */
export function describeConnectError(error: unknown): string {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
    const e = current as ErrorLike;
    const text = `${e.name ?? ""} ${e.shortMessage ?? ""} ${e.message ?? ""}`.toLowerCase();

    if (e.name === "ProviderNotFoundError" || text.includes("provider not found")) {
      return "MetaMask를 찾을 수 없어요. 확장 프로그램을 설치하고 새로고침하세요.";
    }
    if (e.code === 4001 || e.name === "UserRejectedRequestError" || text.includes("user rejected")) {
      return "지갑 연결을 거절했어요. 다시 눌러 MetaMask 창에서 연결을 승인하세요.";
    }
    if (e.code === -32002 || text.includes("already pending")) {
      return "MetaMask에 처리 중인 요청이 있어요. 확장 프로그램 창을 열어 잠금을 풀고 요청을 마무리하세요.";
    }
    if (e.name === "ConnectorAlreadyConnectedError") {
      return "이미 연결된 지갑이 있어요. 새로고침하면 연결 상태가 반영돼요.";
    }
    current = e.cause;
  }
  return "지갑을 연결하지 못했어요. MetaMask 잠금을 풀었는지 확인하고 다시 누르세요.";
}

/**
 * 지갑 연결 버튼 (상단 바, 체크인, 여권, 혜택 화면 공용). 실패하면 원인과 해결 방법을 버튼 아래에 보여줍니다.
 */
export function ConnectWalletButton({ variant }: { variant: Variant }) {
  const { connectors, connect, isPending, error, reset } = useConnect();

  return (
    <div className={WRAPPER_CLASS[variant]}>
      <button
        type="button"
        onClick={() => connect({ connector: connectors[0] })}
        disabled={isPending || connectors.length === 0}
        className={`${BUTTON_CLASS[variant]} disabled:opacity-50`}
      >
        {isPending ? "연결 중" : "지갑 연결"}
      </button>
      {error && !isPending && (
        <div role="alert" className={ERROR_CLASS[variant]}>
          <p>{describeConnectError(error)}</p>
          {/* 상단 칩의 안내는 지도를 가리므로 닫을 수 있게 함 */}
          {variant === "chip" && (
            <button type="button" onClick={() => reset()} className="mt-2 font-semibold text-ink underline underline-offset-4">
              닫기
            </button>
          )}
        </div>
      )}
    </div>
  );
}
