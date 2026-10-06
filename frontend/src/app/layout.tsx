import type { Metadata, Viewport } from "next";
import Script from "next/script";
// @ts-ignore - allow side-effect CSS import in TypeScript 5.7+
import "./globals.css";
import { Web3Provider } from "@/components/providers/Web3Provider";
import { TopBar } from "@/components/shell/TopBar";
import { NetworkBanner } from "@/components/shell/NetworkBanner";
import { BottomTabBar } from "@/components/shell/BottomTabBar";

export const metadata: Metadata = {
  title: "LogTrip | 전국 여행 여권",
  description: "GPS로 확인한 전국 명소 방문 기록과 도장",
};

// viewport-fit=cover: 하단 탭바가 safe-area-inset-bottom을 쓰기 위해 필요
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#FFFFFF",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const kakaoAppKey = process.env.NEXT_PUBLIC_KAKAO_KEY || "";

  return (
    <html lang="ko">
      <head>
        {/* 서체는 Pretendard 하나만 (400 / 600 / 800) */}
        <link
          rel="stylesheet"
          as="style"
          crossOrigin="anonymous"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
        {/* Kakao Map JavaScript SDK (autoload=false, 마커 클러스터러 포함) */}
        {kakaoAppKey && (
          <Script
            src={`//dapi.kakao.com/v2/maps/sdk.js?appkey=${kakaoAppKey}&autoload=false&libraries=clusterer`}
            strategy="beforeInteractive"
          />
        )}
      </head>
      <body className="font-sans antialiased flex flex-col min-h-screen bg-bg text-ink selection:bg-lemon selection:text-ink">
        <Web3Provider>
          <TopBar />
          <NetworkBanner />
          {/* 아래 여백: 하단 탭바(모바일) 또는 떠 있는 탭바(데스크톱)에 본문이 가리지 않도록 */}
          <main className="flex-1 flex flex-col pb-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] sm:pb-24">
            {children}
          </main>
          <BottomTabBar />
        </Web3Provider>
      </body>
    </html>
  );
}