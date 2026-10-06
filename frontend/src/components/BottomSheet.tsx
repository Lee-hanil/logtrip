"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";

/**
 * 화면 아래에서 올라오는 모달 시트 (스프링: .sheet-spring, prefers-reduced-motion이면 바로 나타남).
 * 배경을 누르거나 Esc로 닫힙니다. 넓은 화면에서는 가운데 최대 720px.
 */
export function BottomSheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  children: React.ReactNode;
}) {
  // 열린 다음 프레임에 제자리로 옮겨 스프링 전환이 일어나게 함
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!open) {
      setShown(false);
      return;
    }
    const frame = requestAnimationFrame(() => setShown(true));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <button type="button" aria-label="닫기" onClick={onClose} className="absolute inset-0 bg-ink/30 cursor-default" />
      <section
        role="dialog"
        aria-modal="true"
        className="sheet-spring relative w-full sm:max-w-page max-h-[85dvh] flex flex-col bg-card rounded-t-sheet border-t border-line shadow-sheet pb-[env(safe-area-inset-bottom)]"
        style={{ transform: shown ? "translateY(0)" : "translateY(100%)" }}
      >
        <div className="shrink-0 px-5 pt-2.5 pb-3">
          <div className="mx-auto h-1 w-10 rounded-full bg-line" aria-hidden="true" />
          <div className="mt-3 flex items-start justify-between gap-3">
            <div className="min-w-0">{title}</div>
            <button
              type="button"
              onClick={onClose}
              aria-label="닫기"
              className="shrink-0 w-9 h-9 rounded-full border border-line flex items-center justify-center text-muted"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-6">{children}</div>
      </section>
    </div>
  );
}
