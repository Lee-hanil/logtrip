"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, Map as MapIcon, Ticket } from "lucide-react";

const TABS = [
  { href: "/", label: "지도", icon: MapIcon, isActive: (p: string) => p === "/" || p.startsWith("/check-in") },
  { href: "/passport", label: "내 여권", icon: BookOpen, isActive: (p: string) => p.startsWith("/passport") },
  { href: "/coupons/shop", label: "쿠폰", icon: Ticket, isActive: (p: string) => p.startsWith("/coupons") || p.startsWith("/benefits") },
] as const;

/**
 * 하단 탭바. 모바일은 화면 아래에 붙고, 넓은 화면에서는 가운데 떠 있는 pill이 됩니다.
 */
export function BottomTabBar() {
  const pathname = usePathname() ?? "/";

  return (
    <nav
      aria-label="주요 메뉴"
      className="fixed inset-x-0 bottom-0 z-40 pb-[env(safe-area-inset-bottom)] bg-card border-t border-line sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:bottom-4 sm:pb-0 sm:rounded-full sm:border sm:shadow-float"
    >
      <ul className="h-[var(--tabbar-h)] flex items-stretch sm:h-14 sm:px-2">
        {TABS.map(({ href, label, icon: Icon, isActive }) => {
          const active = isActive(pathname);
          return (
            <li key={href} className="flex-1 sm:flex-none">
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={`h-full flex flex-col items-center justify-center gap-1 text-[11px] sm:flex-row sm:gap-1.5 sm:px-5 sm:text-sm ${
                  active ? "text-ink font-extrabold" : "text-muted font-semibold"
                }`}
              >
                <span
                  className={`flex items-center justify-center rounded-full w-11 h-7 sm:w-auto sm:h-auto ${
                    active ? "bg-point/10 text-point sm:bg-transparent" : ""
                  }`}
                >
                  <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 2} aria-hidden="true" />
                </span>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
