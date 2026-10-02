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
        "cover-navy": "#0F1E3C",
        "foil-gold": "#C9A24B",
        paper: "#E3EAE6",
        guilloche: "#9DB8B0",
        "ink-violet": "#5B3FA8",
        "ink-red": "#C23A2B",
        "ink-teal": "#1F7A7A",
        "ink-black": "#1B1B1F",
        // 타 페이지 호환용 유지 토큰
        background: "var(--background)",
        foreground: "var(--foreground)",
        ocean: {
          50: "#f0f7ff",
          100: "#e0effe",
          200: "#bae0fd",
          500: "#0284c7",
          600: "#0369a1",
          700: "#075985",
          900: "#0c4a6e",
        },
        sand: {
          50: "#faf8f5",
          100: "#f3ede3",
          200: "#e6dac7",
          300: "#d6c3a5",
          800: "#63533b",
        },
      },
      fontFamily: {
        display: ["var(--font-display)", "sans-serif"],
        sans: [
          "Pretendard Variable",
          "Pretendard",
          "var(--font-sans-kr)",
          "-apple-system",
          "BlinkMacSystemFont",
          "sans-serif",
        ],
        mono: ["var(--font-mono)", "monospace"],
      },
    },
  },
  plugins: [],
} satisfies Config;