"use client";

import { useEffect, useState } from "react";
import { LocateFixed } from "lucide-react";

/**
 * 지도 우측 하단 컨트롤: 데모 칩(데모 모드에서만, 눌러야 열림)과 내 위치 버튼.
 * 위치는 부모가 시트 높이(--sheet-h)에 맞춰 잡습니다.
 */
export function MapControls({
  demoMode,
  isMockEnabled,
  onToggleMock,
  onLocate,
  locateMessage,
  onDismissLocateMessage,
}: {
  demoMode: boolean;
  isMockEnabled: boolean;
  onToggleMock: () => void;
  onLocate: () => void;
  locateMessage: string | null;
  onDismissLocateMessage: () => void;
}) {
  const [demoOpen, setDemoOpen] = useState(false);

  // 위치 안내 말풍선은 잠깐 보여주고 닫음
  useEffect(() => {
    if (!locateMessage) return;
    const timer = setTimeout(onDismissLocateMessage, 4000);
    return () => clearTimeout(timer);
  }, [locateMessage, onDismissLocateMessage]);

  return (
    <div className="flex flex-col items-end gap-2">
      {locateMessage && (
        <p role="status" className="max-w-[260px] rounded-btn bg-ink text-white text-xs leading-relaxed px-3 py-2">
          {locateMessage}
        </p>
      )}

      {demoMode && demoOpen && (
        <div className="w-[240px] rounded-card bg-card border border-line shadow-float p-4 space-y-3">
          <div className="space-y-1">
            <p className="text-sm font-extrabold text-ink">데모 위치</p>
            <p className="text-xs text-muted leading-relaxed">
              고른 명소에 와 있는 것처럼 위치를 바꿔요. 도장 찍기를 시험할 때 써요.
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleMock}
            aria-pressed={isMockEnabled}
            className={`w-full h-10 rounded-btn text-sm font-extrabold ${
              isMockEnabled ? "bg-bg border border-line text-ink" : "bg-ink text-white"
            }`}
          >
            {isMockEnabled ? "데모 위치 끄기" : "데모 위치 켜기"}
          </button>
        </div>
      )}

      <div className="flex items-center gap-2">
        {demoMode && (
          <button
            type="button"
            onClick={() => setDemoOpen((open) => !open)}
            aria-expanded={demoOpen}
            className={`h-9 px-3 rounded-full border text-xs font-semibold flex items-center gap-1.5 shadow-float ${
              isMockEnabled ? "bg-lemon border-lemon text-ink" : "bg-card border-line text-muted"
            }`}
          >
            {isMockEnabled && <span className="w-1.5 h-1.5 rounded-full bg-ink" aria-hidden="true" />}
            {isMockEnabled ? "데모 위치 사용 중" : "데모"}
          </button>
        )}

        <button
          type="button"
          onClick={onLocate}
          aria-label="내 위치로 이동"
          className="w-11 h-11 rounded-full bg-card border border-line shadow-float flex items-center justify-center text-ink"
        >
          <LocateFixed className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
