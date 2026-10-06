import type { Config } from "tailwindcss";

export default {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        ink: "#14193A", // 글자, 주요 버튼
        bg: "#F5F6FA", // 페이지 배경
        card: "#FFFFFF",
        line: "#E3E6EF", // 얇은 구분 테두리
        muted: "#6B7088", // 보조 글자
        point: "#3D5AFE", // 일렉트릭 블루 포인트
        lemon: "#FFE14D", // 뱃지·하이라이트 전용
        danger: "#E5484D",

        // 이전 여권 디자인 토큰. 페이지 개편(2·3단계) 전까지 새 값으로 연결해 두고, 개편하며 제거합니다.
        "cover-navy": "#14193A",
        "foil-gold": "#FFE14D",
        paper: "#F5F6FA",
        guilloche: "#E3E6EF",
        "ink-violet": "#8C6BFF",
        "ink-red": "#E5484D",
        "ink-teal": "#14B8A6",
        "ink-black": "#14193A",
      },
      fontFamily: {
        sans: [
          "Pretendard Variable",
          "Pretendard",
          "-apple-system",
          "BlinkMacSystemFont",
          "sans-serif",
        ],
      },
      fontWeight: {
        // 위계는 400 / 600 / 800 세 단계만
        normal: "400",
        medium: "600", // 이전 페이지 호환: 500 -> 600
        semibold: "600",
        bold: "800", // 이전 페이지 호환: 700 -> 800
        extrabold: "800",
      },
      borderRadius: {
        sheet: "28px",
        card: "20px",
        btn: "16px",
      },
      boxShadow: {
        // 같은 회색 그림자를 돌려쓰지 않도록 용도별로 나눔. 구분은 주로 border-line으로.
        sheet: "0 -4px 24px rgba(20, 25, 58, 0.06)",
        sticker: "0 2px 0 rgba(20, 25, 58, 0.12), 0 4px 10px rgba(20, 25, 58, 0.06)",
        float: "0 6px 20px rgba(20, 25, 58, 0.08)",
      },
      maxWidth: {
        page: "720px",
      },
    },
  },
  plugins: [],
} satisfies Config;
