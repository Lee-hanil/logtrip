"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ROLE_LABEL, useLogout, useSession } from "@/hooks/useSession";
import { type SessionUser } from "@/types";

// 역할 배지: 여행자는 표시하지 않고, 가게·운영자만 작은 pill
function RoleBadge({ role }: { role: SessionUser["role"] }) {
  if (role === "traveler") return null;
  return (
    <span
      className={`px-1.5 rounded-full text-[10px] leading-4 font-extrabold ${
        role === "admin" ? "bg-ink text-white" : "bg-lemon text-ink"
      }`}
    >
      {ROLE_LABEL[role]}
    </span>
  );
}

// 역할별 메뉴: 모두 쿠폰함, 승인된 가게는 내 캠페인, 운영자는 승인 화면과 사진 인증 기록
function menuLinks(user: SessionUser): { href: string; label: string }[] {
  const links = [{ href: "/coupons", label: "쿠폰함" }];
  if (user.merchant?.status === "approved") {
    links.push(
      { href: "/merchant/campaigns", label: "내 캠페인" },
      { href: "/merchant/scan", label: "QR 스캔" },
      { href: "/merchant/redemptions", label: "사용 내역" }
    );
  }
  if (user.role === "admin") {
    links.push(
      { href: "/admin/merchants", label: "가게 승인" },
      { href: "/admin/campaigns", label: "캠페인 승인" },
      { href: "/admin/redemptions", label: "소각 확인" },
      { href: "/admin/anchors", label: "도장 고정 기록" },
      { href: "/admin/verifications", label: "사진 인증 기록" }
    );
  }
  return links;
}

/**
 * 계정 칩: 눌러도 바로 로그아웃하지 않고 메뉴를 열어 "내 정보"·"로그아웃"(운영자는 "사진 인증 기록"도)을 고르게 합니다.
 */
function AccountMenu({ user }: { user: SessionUser }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const logout = useLogout();
  const router = useRouter();

  // 바깥을 누르거나 Esc를 누르면 닫힘
  useEffect(() => {
    if (!open) return;
    const handlePointer = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-1.5 h-8 pl-3 pr-3 rounded-full border border-line bg-card text-xs font-semibold text-ink max-w-[200px]"
      >
        <span className="truncate">{user.nickname}</span>
        <RoleBadge role={user.role} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-2 w-[200px] rounded-card bg-card border border-line shadow-float p-2"
        >
          <p className="px-3 pt-2 pb-1 text-sm font-extrabold text-ink truncate">{user.nickname}</p>
          <p className="px-3 pb-2 text-xs text-muted">{ROLE_LABEL[user.role]}</p>
          <Link
            href="/me"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center h-10 px-3 rounded-btn text-sm font-semibold text-ink hover:bg-bg"
          >
            내 정보
          </Link>
          {menuLinks(user).map((link) => (
            <Link
              key={link.href}
              href={link.href}
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center h-10 px-3 rounded-btn text-sm font-semibold text-ink hover:bg-bg"
            >
              {link.label}
            </Link>
          ))}
          <button
            type="button"
            role="menuitem"
            disabled={logout.isPending}
            onClick={() => {
              logout.mutate(undefined, {
                onSettled: () => {
                  setOpen(false);
                  router.push("/");
                },
              });
            }}
            className="w-full flex items-center h-10 px-3 rounded-btn text-sm font-semibold text-danger hover:bg-bg disabled:opacity-50"
          >
            {logout.isPending ? "로그아웃하는 중" : "로그아웃"}
          </button>
        </div>
      )}
    </div>
  );
}

/** 로그인 전에는 "로그인" 칩, 확인 중에는 자리만 잡아 둠 */
export function AccountChip() {
  const { user, status } = useSession();
  if (status === "loading") return <span className="h-8 w-16 rounded-full bg-line/60" aria-hidden="true" />;
  if (user) return <AccountMenu user={user} />;
  return (
    <Link
      href="/login"
      className="flex items-center h-8 px-3.5 rounded-full bg-ink text-white text-xs font-extrabold"
    >
      로그인
    </Link>
  );
}
