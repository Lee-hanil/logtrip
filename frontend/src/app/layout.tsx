import type { Metadata } from "next";
import { Black_Han_Sans, IBM_Plex_Mono } from "next/font/google";
import Script from "next/script";
// @ts-ignore - allow side-effect CSS import in TypeScript 5.7+
import "./globals.css";
import { Web3Provider } from "@/components/providers/Web3Provider";
import { Navbar } from "@/components/Navbar";

const blackHanSans = Black_Han_Sans({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
});

const ibmPlexMono = IBM_Plex_Mono({
  weight: ["400", "500", "600"],
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "LogTrip | 전국 여행 여권",
  description: "GPS로 확인한 전국 명소 방문 기록과 도장",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const kakaoAppKey = process.env.NEXT_PUBLIC_KAKAO_KEY || "";

  return (
    <html
      lang="ko"
      className={`${blackHanSans.variable} ${ibmPlexMono.variable}`}
    >
      <head>
        {/* Pretendard 본문 폰트 */}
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
      <body className="font-sans antialiased flex flex-col min-h-screen bg-paper text-ink-black selection:bg-cover-navy selection:text-paper">
        <Web3Provider>
          <Navbar />
          <main className="flex-1 flex flex-col">{children}</main>
        </Web3Provider>
      </body>
    </html>
  );
}