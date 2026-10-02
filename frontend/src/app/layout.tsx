import type { Metadata } from "next";
import Script from "next/script";
import "./globals.css";
import { Web3Provider } from "@/components/providers/Web3Provider";
import { Navbar } from "@/components/Navbar";

export const metadata: Metadata = {
  title: "LogTrip | 온체인 강릉 여행 기록 & 신뢰형 SNS",
  description: "GPS 위치 인증 기반 Ethereum Sepolia 온체인 여행 기록 및 방문자 전용 피드 서비스",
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
        {/* Kakao Map JavaScript SDK (autoload=false) */}
        {kakaoAppKey && (
          <Script
            src={`//dapi.kakao.com/v2/maps/sdk.js?appkey=${kakaoAppKey}&autoload=false`}
            strategy="beforeInteractive"
          />
        )}
      </head>
      <body className="antialiased flex flex-col min-h-screen">
        <Web3Provider>
          <Navbar />
          <main className="flex-1 flex flex-col">{children}</main>
        </Web3Provider>
      </body>
    </html>
  );
}
