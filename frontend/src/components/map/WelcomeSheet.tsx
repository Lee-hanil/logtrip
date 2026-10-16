"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Footprints, Stamp, Ticket } from "lucide-react";
import { BottomSheet } from "@/components/BottomSheet";
import { useSession } from "@/hooks/useSession";

const SEEN_KEY = "logtrip_intro_seen";

// 저장소를 못 쓰는 환경(사생활 보호 모드 등)에서는 이번 방문 동안만 닫힘
function readSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function writeSeen() {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    // ignore
  }
}

const STEPS = [
  { icon: Stamp, title: "도장", body: "가 본 곳에서 도장을 찍어 여권에 모아요." },
  { icon: Footprints, title: "발자국", body: "그 자리에서 사진을 찍으면 발자국이 하나씩 쌓여요." },
  { icon: Ticket, title: "쿠폰", body: "모은 발자국으로 근처 가게 쿠폰을 받아요." },
];

/** 첫 방문 안내: 로그인 전 지도 첫 화면에서 한 번만 (도장 → 발자국 → 쿠폰) */
export function WelcomeSheet() {
  const { status } = useSession();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (status === "guest" && !readSeen()) setOpen(true);
    if (status === "user") setOpen(false);
  }, [status]);

  const close = useCallback(() => {
    writeSeen();
    setOpen(false);
  }, []);

  return (
    <BottomSheet open={open} onClose={close} title={<p className="text-xl font-extrabold text-ink leading-tight">여행을 스티커북에 모아요</p>}>
      <div className="space-y-6">
        <ol className="space-y-4">
          {STEPS.map(({ icon: Icon, title, body }, i) => (
            <li key={title} className="flex items-center gap-4">
              <span
                className={`sticker shrink-0 w-12 h-12 rounded-full flex items-center justify-center ${i === 1 ? "bg-lemon text-ink" : "bg-ink text-white"}`}
                style={{ "--tilt": `${i % 2 === 0 ? -4 : 3}deg` } as React.CSSProperties}
                aria-hidden="true"
              >
                <Icon className="w-5 h-5" />
              </span>
              <p className="text-sm text-ink leading-relaxed">
                <span className="block text-base font-extrabold">{title}</span>
                {body}
              </p>
            </li>
          ))}
        </ol>
        <div className="space-y-2.5">
          <Link href="/login" onClick={writeSeen} className="block w-full py-4 rounded-btn bg-point text-white text-center text-base font-extrabold">
            로그인하고 시작
          </Link>
          <button type="button" onClick={close} className="block w-full py-3.5 rounded-btn border border-line text-sm font-semibold text-ink">
            먼저 둘러볼게요
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}
