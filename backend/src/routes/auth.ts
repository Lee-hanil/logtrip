import { Router, type CookieOptions, type NextFunction, type Request, type Response } from "express";

import type { Db } from "../db.js";
import { getUser, requireJson } from "../middleware/auth.js";
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  createSession,
  deleteSession,
  toPublicUser,
  upsertUserOnLogin,
} from "../services/auth.js";
import {
  PROVIDERS,
  calculatePKCECodeChallenge,
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
  type OAuthChecks,
  type OAuthProvider,
  type ProviderName,
} from "../services/oauth.js";

const OAUTH_COOKIE_TTL_MS = 10 * 60 * 1000;
const oauthCookieName = (provider: ProviderName) => `lt_oauth_${provider}`;

export interface AuthRouterOptions {
  db: Db | null;
  now: () => number;
  providers: Partial<Record<ProviderName, OAuthProvider>>;
  backendUrl: string;
  frontendUrl: string;
  adminEmails: Set<string>;
  // WALLET_MASTER_KEY를 해석한 값. 없으면 로그인 불가(첫 로그인에 지갑을 못 만듦)
  masterKey: Buffer | null;
}

function isProvider(value: string): value is ProviderName {
  return (PROVIDERS as string[]).includes(value);
}

export function createAuthRouter({ db, now, providers, backendUrl, frontendUrl, adminEmails, masterKey }: AuthRouterOptions) {
  const router = Router();
  const secure = backendUrl.startsWith("https://");
  const baseCookie: CookieOptions = { httpOnly: true, sameSite: "lax", secure, path: "/" };
  const redirectUri = (provider: ProviderName) => `${backendUrl}/auth/${provider}/callback`;
  const toLogin = (res: Response, error: string) => res.redirect(`${frontendUrl}/login?error=${error}`);

  // GET /auth/providers → 지금 쓸 수 있는 로그인 방법 (키가 없는 제공자는 빠짐)
  router.get("/auth/providers", (_req: Request, res: Response) => {
    const ready = Boolean(db && masterKey);
    res.json({ providers: ready ? PROVIDERS.filter((name) => providers[name]) : [] });
  });

  // GET /auth/:provider/start → 카카오·구글 로그인 화면으로
  router.get("/auth/:provider/start", (req: Request, res: Response, next: NextFunction) => {
    const name = req.params.provider;
    if (!isProvider(name) || !providers[name]) {
      res.status(404).json({ error: "지원하지 않는 로그인 방법이에요." });
      return;
    }
    if (!db || !masterKey) {
      // 원인은 서버 로그로만 (키 값은 출력하지 않음)
      console.error(`[auth] 로그인 불가: ${!db ? "DATABASE_URL" : "WALLET_MASTER_KEY(base64 32바이트)"}가 설정되지 않았어요.`);
      toLogin(res, "unavailable");
      return;
    }
    const checks: OAuthChecks = { state: randomState(), nonce: randomNonce(), codeVerifier: randomPKCECodeVerifier() };
    calculatePKCECodeChallenge(checks.codeVerifier)
      .then((codeChallenge) =>
        providers[name]!.authorizationUrl({ redirectUri: redirectUri(name), state: checks.state, nonce: checks.nonce, codeChallenge })
      )
      .then((url) => {
        res.cookie(oauthCookieName(name), JSON.stringify(checks), {
          ...baseCookie,
          path: "/auth",
          maxAge: OAUTH_COOKIE_TTL_MS,
        });
        res.redirect(url);
      })
      .catch(next);
  });

  // GET /auth/:provider/callback → 사용자·지갑 준비, 세션 쿠키, 프론트로
  router.get("/auth/:provider/callback", async (req: Request, res: Response) => {
    const name = req.params.provider;
    if (!isProvider(name) || !providers[name] || !db || !masterKey) {
      toLogin(res, "unavailable");
      return;
    }
    const cookieName = oauthCookieName(name);
    const raw = req.cookies?.[cookieName];
    res.clearCookie(cookieName, { ...baseCookie, path: "/auth" });

    if (typeof req.query.error === "string") {
      // 사용자가 동의 화면에서 취소
      toLogin(res, "cancelled");
      return;
    }
    let checks: OAuthChecks;
    try {
      checks = JSON.parse(String(raw));
      if (!checks.state || !checks.nonce || !checks.codeVerifier) throw new Error();
    } catch {
      toLogin(res, "expired");
      return;
    }
    if (req.query.state !== checks.state) {
      toLogin(res, "expired");
      return;
    }

    try {
      const callbackUrl = new URL(req.originalUrl, backendUrl);
      const profile = await providers[name]!.exchange({ callbackUrl, redirectUri: redirectUri(name), checks });
      const user = await upsertUserOnLogin(db, { provider: name, profile, adminEmails, masterKey, now: new Date(now()) });
      const session = await createSession(db, user.id, now());
      res.cookie(SESSION_COOKIE, session.token, { ...baseCookie, maxAge: SESSION_TTL_MS });
      res.redirect(`${frontendUrl}/`);
    } catch (error) {
      // 메시지만 남김 (토큰·키가 담긴 객체를 통째로 찍지 않음)
      console.error(`[auth] ${name} 로그인 실패: ${error instanceof Error ? error.message : "unknown"}`);
      toLogin(res, "failed");
    }
  });

  // GET /auth/me → 로그인했으면 허용한 필드만, 아니면 user: null
  router.get("/auth/me", (_req: Request, res: Response) => {
    const user = getUser(res);
    res.json({ user: user ? toPublicUser(user) : null });
  });

  // POST /auth/logout → 세션 삭제 + 쿠키 제거
  router.post("/auth/logout", requireJson, (req: Request, res: Response, next: NextFunction) => {
    const token = req.cookies?.[SESSION_COOKIE];
    res.clearCookie(SESSION_COOKIE, baseCookie);
    if (!db || typeof token !== "string") {
      res.json({ ok: true });
      return;
    }
    deleteSession(db, token)
      .then(() => res.json({ ok: true }))
      .catch(next);
  });

  return router;
}
