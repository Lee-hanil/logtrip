// 백엔드 주소. 로그인 세션 쿠키를 쓰는 요청은 credentials: "include"로 보냄
export const BACKEND_URL = (process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000").replace(/\/$/, "");
