"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { PageContainer } from "@/components/shell/PageContainer";
import { BACKEND_URL } from "@/config/backend";
import { useSession } from "@/hooks/useSession";

type Provider = "kakao" | "google";

const ERROR_TEXT: Record<string, string> = {
  cancelled: "로그인을 취소했어요. 아래 버튼을 다시 눌러 주세요.",
  expired: "로그인 시간이 지났어요. 처음부터 다시 눌러 주세요.",
  failed: "로그인을 마치지 못했어요. 잠시 후 다시 시도해 주세요.",
  unavailable: "지금은 로그인을 쓸 수 없어요. 백엔드의 DATABASE_URL과 WALLET_MASTER_KEY 설정을 확인해 주세요.",
};

async function fetchProviders(): Promise<Provider[]> {
  const res = await fetch(`${BACKEND_URL}/auth/providers`);
  if (!res.ok) throw new Error(`GET /auth/providers failed: ${res.status}`);
  return ((await res.json()) as { providers: Provider[] }).providers;
}

// 카카오 로그인 버튼: 카카오 디자인 가이드 (#FEE500 배경, 검은 말풍선, 85% 검정 글자)
function KakaoSymbol() {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5" aria-hidden="true">
      <path
        fill="#000000"
        d="M12 3.5C6.75 3.5 2.5 6.86 2.5 11c0 2.62 1.7 4.92 4.27 6.26l-.9 3.33c-.08.3.26.54.52.37l3.94-2.6c.54.07 1.1.11 1.67.11 5.25 0 9.5-3.36 9.5-7.47S17.25 3.5 12 3.5Z"
      />
    </svg>
  );
}

// 구글 로그인 버튼: 구글 브랜드 가이드 (흰 배경, 회색 테두리, 4색 G)
function GoogleSymbol() {
  return (
    <svg viewBox="0 0 48 48" className="w-5 h-5" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

function ProviderButton({ provider, enabled }: { provider: Provider; enabled: boolean }) {
  const kakao = provider === "kakao";
  const className = `flex items-center justify-center gap-2 w-full h-14 rounded-btn text-base font-semibold ${
    kakao ? "bg-[#FEE500] text-black/85" : "bg-white text-[#1F1F1F] border border-[#747775]"
  } ${enabled ? "" : "opacity-40 pointer-events-none"}`;
  const label = kakao ? "카카오 로그인" : "Google 계정으로 로그인";
  const content = (
    <>
      {kakao ? <KakaoSymbol /> : <GoogleSymbol />}
      {label}
    </>
  );
  // 백엔드가 카카오·구글로 보냈다가 쿠키를 붙여 다시 돌려보냄 (전체 페이지 이동)
  return enabled ? (
    <a href={`${BACKEND_URL}/auth/${provider}/start`} className={className}>
      {content}
    </a>
  ) : (
    <span aria-disabled="true" className={className}>
      {content}
    </span>
  );
}

function LoginContent() {
  const searchParams = useSearchParams();
  const error = searchParams.get("error");
  const { user, status } = useSession();
  const providersQuery = useQuery({ queryKey: ["auth", "providers"], queryFn: fetchProviders, retry: 1 });
  const providers = providersQuery.data ?? [];

  if (status === "user" && user) {
    return (
      <div className="rounded-sheet bg-card border border-line p-6 space-y-4 text-center">
        <p className="text-lg font-extrabold text-ink">{user.nickname}님, 이미 로그인했어요</p>
        <Link href="/" className="block w-full py-4 rounded-btn bg-ink text-white text-base font-extrabold">
          지도로 가기
        </Link>
      </div>
    );
  }

  return (
    <div className="rounded-sheet bg-card border border-line p-6 sm:p-8 space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-extrabold text-ink leading-tight">로그인하고 도장 모으기</h1>
        <p className="text-sm text-muted leading-relaxed">
          쓰던 계정으로 바로 시작해요. 지갑이나 가스비는 몰라도 돼요.
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-card bg-bg border border-line px-4 py-3 text-sm text-ink leading-relaxed">
          {ERROR_TEXT[error] ?? ERROR_TEXT.failed}
        </p>
      )}

      <div className="space-y-3">
        <ProviderButton provider="kakao" enabled={providers.includes("kakao")} />
        <ProviderButton provider="google" enabled={providers.includes("google")} />
      </div>

      {providersQuery.isError && (
        <p className="text-sm text-danger">서버에 연결하지 못했어요. 백엔드가 켜져 있는지 확인하고 새로고침해 주세요.</p>
      )}
      {providersQuery.isSuccess && providers.length < 2 && (
        <p className="text-xs text-muted leading-relaxed">
          흐린 버튼은 아직 서버에 설정되지 않은 로그인 방법이에요.
        </p>
      )}

      <p className="text-xs text-muted leading-relaxed">
        카카오로 로그인하면 닉네임만 받아요. 카카오와 구글은 서로 다른 계정으로 만들어져요.
      </p>
    </div>
  );
}

export default function LoginPage() {
  return (
    <PageContainer className="py-10">
      <div className="max-w-[440px] mx-auto">
        <Suspense fallback={null}>
          <LoginContent />
        </Suspense>
      </div>
    </PageContainer>
  );
}
