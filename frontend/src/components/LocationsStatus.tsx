"use client";

/**
 * 명소 목록 로딩 / 에러 안내. 에러일 때는 다시 시도 버튼을 보여줍니다.
 */
export function LocationsStatus({
  isError,
  isRetrying = false,
  onRetry,
  className = "",
}: {
  isError: boolean;
  isRetrying?: boolean;
  onRetry: () => void;
  className?: string;
}) {
  if (!isError) {
    return (
      <div className={`flex items-center justify-center ${className}`}>
        <p className="font-mono text-xs text-ink-black">명소 목록을 불러오는 중이에요.</p>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className={`flex flex-col items-center justify-center gap-3 text-center ${className}`}
    >
      <p className="text-sm text-ink-red max-w-[40ch]">
        명소 목록을 불러오지 못했어요. 백엔드 서버 상태를 확인하고 다시 시도하세요.
      </p>
      <button
        type="button"
        onClick={onRetry}
        disabled={isRetrying}
        className="px-4 py-2 bg-cover-navy text-paper text-xs font-semibold rounded-[2px] disabled:opacity-50"
      >
        {isRetrying ? "불러오는 중" : "다시 시도"}
      </button>
    </div>
  );
}
