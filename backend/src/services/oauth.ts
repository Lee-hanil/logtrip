import * as client from "openid-client";

export type ProviderName = "kakao" | "google";
export const PROVIDERS: ProviderName[] = ["kakao", "google"];

// 로그인한 사람 정보. 카카오는 비즈 앱이 아니라 이메일이 없음(null)
export interface OAuthProfile {
  providerUserId: string;
  nickname: string;
  email: string | null;
  emailVerified: boolean;
}

export interface OAuthChecks {
  state: string;
  nonce: string;
  codeVerifier: string;
}

/** 테스트에서는 가짜로 바꿔 끼움 (createApp deps.oauthProviders) */
export interface OAuthProvider {
  authorizationUrl(input: { redirectUri: string; state: string; nonce: string; codeChallenge: string }): Promise<string>;
  // callbackUrl: 제공자가 돌려보낸 전체 주소 (code, state 포함)
  exchange(input: { callbackUrl: URL; redirectUri: string; checks: OAuthChecks }): Promise<OAuthProfile>;
}

const ISSUERS: Record<ProviderName, string> = {
  kakao: "https://kauth.kakao.com",
  google: "https://accounts.google.com",
};

// 카카오: 닉네임 동의항목만. 구글: 이메일·이름
const SCOPES: Record<ProviderName, string> = {
  kakao: "openid profile_nickname",
  google: "openid email profile",
};

function toProfile(name: ProviderName, claims: client.IDToken): OAuthProfile {
  const nickname =
    (typeof claims.nickname === "string" && claims.nickname) ||
    (typeof claims.name === "string" && claims.name) ||
    "여행자";
  if (name === "kakao") {
    return { providerUserId: String(claims.sub), nickname, email: null, emailVerified: false };
  }
  const email = typeof claims.email === "string" ? claims.email.toLowerCase() : null;
  return { providerUserId: String(claims.sub), nickname, email, emailVerified: claims.email_verified === true };
}

/**
 * openid-client로 만든 실제 제공자. discovery는 처음 쓸 때 한 번만 하고,
 * 실패하면 다음 요청에서 다시 시도함.
 */
export function createOidcProvider(name: ProviderName, clientId: string, clientSecret: string): OAuthProvider {
  let configPromise: Promise<client.Configuration> | null = null;
  const getConfig = () => {
    configPromise ??= client
      .discovery(new URL(ISSUERS[name]), clientId, undefined, client.ClientSecretPost(clientSecret))
      .catch((error) => {
        configPromise = null;
        throw error;
      });
    return configPromise;
  };

  return {
    async authorizationUrl({ redirectUri, state, nonce, codeChallenge }) {
      const config = await getConfig();
      return client
        .buildAuthorizationUrl(config, {
          redirect_uri: redirectUri,
          scope: SCOPES[name],
          state,
          nonce,
          code_challenge: codeChallenge,
          code_challenge_method: "S256",
          ...(name === "google" ? { prompt: "select_account" } : {}),
        })
        .toString();
    },
    async exchange({ callbackUrl, redirectUri, checks }) {
      const config = await getConfig();
      const tokens = await client.authorizationCodeGrant(
        config,
        callbackUrl,
        {
          pkceCodeVerifier: checks.codeVerifier,
          expectedState: checks.state,
          expectedNonce: checks.nonce,
          idTokenExpected: true,
        },
        { redirect_uri: redirectUri }
      );
      const claims = tokens.claims();
      if (!claims) throw new Error("ID 토큰이 없어요.");
      return toProfile(name, claims);
    },
  };
}

export const randomPKCECodeVerifier = client.randomPKCECodeVerifier;
export const calculatePKCECodeChallenge = client.calculatePKCECodeChallenge;
export const randomState = client.randomState;
export const randomNonce = client.randomNonce;
