# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

LogTrip v3: a travel sticker book where GPS + in-app-camera check-ins earn **stamps** (kept forever, stored in PostgreSQL) and **footprints** (발자국, spent on partner coupons). Coupons are ERC-1155 tokens on **Base Sepolia**, issued and burned by the operator, who pays all gas. Users log in with Kakao/Google; the server creates and holds their wallets. Stamp records are proven by a daily Merkle root on-chain.

**`docs/v3-design.md` is the source of truth for features.** If this file and the design disagree, the design wins; point out the mismatch.

**Migration status:** the code is still v2 (MetaMask, Ethereum Sepolia, every visit on-chain via `TravelLog.recordVisit`, 44 landmarks in JSON, 6-digit benefit codes). It is being replaced step by step in the order of design §11. The "Current code (v2)" section below describes what exists today; update it as each step lands.

**Decisions:**
- DB: local PostgreSQL installed with Homebrew, two databases: `logtrip_dev` and `logtrip_test`. No pg-mem. Schema and migrations with Prisma.
- v2 Sepolia visit records are not migrated to v3. v2 is preserved as git tag `v2.0` on the final v2 commit on `main` (the one with the v2 README); never tag from a v3 branch.
- Roles: `traveler`, `merchant`, `admin` (one per account); merchants apply and are approved by an admin.

Three independent npm packages (`contracts/`, `backend/`, `frontend/`) with no root workspace; run `npm install` and commands inside each directory. Most docs, comments, and UI strings are in Korean.

## 작업 규칙

- `.env` 파일은 어떤 방법으로도 읽거나 출력하지 않는다(`cat`, `grep`, `source` 후 `echo` 등 포함, Read는 `.claude/settings.json`에서도 막혀 있음). 비밀은 `process.env`로만 읽고, 새 변수는 `.env.example`에 **이름만** 추가한다. Hardhat 배포 키와 RPC URL은 Hardhat keystore에 둔다.
- dev 서버 실행, 브라우저, 스크린샷, playwright는 내가 요청할 때만 쓴다. 기본 검증은 테스트, `tsc`, build까지. **lint는 실행하지 않는다.**
- 작업 전에 계획을 보여주고 승인받은 뒤 진행한다. 한 단계씩 하고, 끝나면 바뀐 파일과 확인 방법을 짧게 알려준다.
- 컨트랙트, 키 관리(서버 지갑·암호화·역할 키), 결제·쿠폰 로직(발자국 적립/차감, 발급·바꾸기·사용·소각)을 바꿀 때는 먼저 알려준다.
- 기능 설명은 `docs/v3-design.md`가 기준이다.
- 커밋은 요청할 때만 한다.

## Security and signing principles (kept from v2)

- Never put keys in code or commits. Server-held user keys are encrypted with a master key from `process.env`; never log or return them.
- Separate on-chain roles: MINTER (issue), REDEEMER (burn on use), ADMIN. Use OpenZeppelin `AccessControl` + `Pausable`, custom errors, and no user-to-user transfers on coupons.
- No sale/trading NFTs, ERC-721, or SBTs. Coupons are allowed as ERC-1155 vouchers (`LogTripCoupon`, one token ID per campaign) with user-to-user transfers blocked. Stamps are DB records, not tokens.
- Any one-time proof (QR, challenge, signature) carries a random nonce, a short expiry, and is consumed exactly once; check in a fixed order and return a specific error code for each failure (the v2 `/benefits/verify` order is the model).
- When a value is signed or hashed on one side and checked on another (Merkle leaves, QR payloads), keep the encoding defined in one place and test both sides against it.
- Coupon claim / exchange / redeem are state machines in `coupon_ops` (design §5 "상태와 멱등성"): reserve first (footprint hold, coupon lock), then send the transaction, then confirm; retry at most 3 times, checking the previous tx receipt before resending; on final failure refund or unlock. Every request carries an `Idempotency-Key` (unique per user); state changes use conditional updates on the previous status.
- Gas is paid by the operator wallet; rate-limit every endpoint that triggers a transaction.

## Testing habits (kept from v2)

- Every new contract function gets Hardhat tests (node:test + viem) in the same change, including revert cases with custom errors.
- Backend routes are tested with supertest through `createApp(config, deps)`; inject external effects (chain reads/writes, IPFS, clock `now()`, TourAPI, image analysis) as `deps` instead of calling real services.
- No frontend tests exist; verify with `tsc` and `npm run build`.

## Design rules

Concept: "regional color sticker book" for people in their 20s. Light, crisp, app-like; not a government document.

- **Stickers:** stamps and badges look like stickers: thick white border, slight tilt, short shadow (`.sticker` in `globals.css`, tilt via `--tilt`).
- **Tokens** (`tailwind.config.ts`): ink navy `ink #14193A` (text, primary buttons), `bg #F5F6FA`, `card #FFFFFF`, `line #E3E6EF` (thin borders), `muted #6B7088`, electric blue `point #3D5AFE`, lemon `lemon #FFE14D` (badges, highlights, and festival pins/badges only).
- **Region colors:** each region has its own color, used the same way in chips, map markers, progress, and badges. The mapping lives only in `frontend/src/theme/regions.ts` (`getRegionColor(name)` returns `{fill, tint, on}`). Unknown or missing regions get `DEFAULT_REGION_COLOR`. Region order and names come from `GET /regions` (`shortName`, keyed by TourAPI 시·도 code); never hardcode them elsewhere. The 16 시·도 fills plus lemon are at least CIEDE2000 ΔE 14 apart, and ink navy reaches 4.5:1 on every fill; re-check both when changing a color. v2-only region names stay in `LEGACY_REGION_COLORS` until step 7. Festivals use `FESTIVAL_COLOR` (lemon) for pins and the "진행 중"/"D-n" badge (`components/map/FestivalBadge.tsx`), never a region color; pins stay text-free, so the badge goes on labels and cards.
- **Font:** Pretendard only, with weights 400/600/800 for hierarchy. No Black Han Sans, IBM Plex Mono, or Noto Sans KR. Use `tabular-nums` for numbers.
- **Radius hierarchy:** large sheet `rounded-sheet` 28px, card `rounded-card` 20px, button `rounded-btn` 16px, chip `rounded-full`. Don't give every element the same radius or the same grey shadow. Keep shadows very faint (`shadow-sheet`, `shadow-sticker`, `shadow-float`) and separate things with thin `border-line` borders instead.
- **Don't use:** page numbers like "PAGE 01", lat/lng headers, English all-caps labels, meta text joined with dots, buttons with arrows (→), or government terms like "출입국/사증/색인". Use only "여권", "도장", "뱃지", "발자국", "쿠폰".
- **App structure:** no top nav. `components/shell/`: `TopBar` (logo + account chip), `BottomTabBar` (docked on mobile, floating pill on desktop), `PageContainer` (centered, max 720px). The map page uses the full width; every other page wraps its content in `PageContainer`. `<main>` reserves bottom padding for the tab bar.
- **Motion:** only three deliberate motions: the bottom sheet spring (`.sheet-spring`, followed by `.sheet-follow` on the map controls), the stamp slam (`animate-stamp-slam`), and the passport cover opening (`animate-cover-open`). All are off under `prefers-reduced-motion`.
- **Copy:** short, friendly 해요체. Error messages don't apologize; they state the cause and how to fix it. Empty states tell the user what to do next. Users never see words like wallet, gas, or transaction except on the shop's "사용 완료" screen.
- **Stickers in code:** `PassportStamp` draws the round stamp (ink per visit from ink navy, electric blue, or the region color; `onPhoto` puts it on a white disc; `slamAnimation` plays the check-in slam). `StampSticker` is one passport sticker per place, with a "×N" lemon badge for repeat visits. `MasterBadge` / `NationwideBadge` are lemon stickers with a static shine. `BottomSheet` is the modal sheet, using the same spring.

## Commands

### contracts/ (Hardhat 3 + viem, Solidity 0.8.34)
```bash
npx hardhat compile
npx hardhat test                                  # all tests (node:test + viem)
npx hardhat test nodejs test/TravelLog.ts         # single test file
npx hardhat keystore set SEPOLIA_RPC_URL          # also SEPOLIA_PRIVATE_KEY
```
v2-only scripts (to be replaced for Base Sepolia): `deploy:sepolia`, `register:sepolia`, `check:sepolia`, `export:shared`. For test writing, `hardhat.config.ts`, or network interaction, use the `hardhat` / `hardhat-toolbox-viem` skills under `contracts/.agents/skills/` (see `contracts/CLAUDE.md`). `test/BackendIntegration.ts` imports `../../backend/dist/app.js`, so run `npm run build` in `backend/` first.

### backend/ (Express, ESM TypeScript, Prisma 7 + PostgreSQL 16, port 4000)
```bash
npm run build          # tsc -> dist/ (dist/ is committed, including dist/generated)
npm test               # pretest migrates logtrip_test, then node --test (one file at a time) via tsx, supertest
node --import tsx --test test/places.test.ts   # single file (run npm run pretest once first); --test-name-pattern="..." for one case
npm run db:migrate     # prisma migrate dev on logtrip_dev (after editing prisma/schema.prisma)
npx prisma generate    # regenerate src/generated/prisma (gitignored; postinstall does this)
npm run sync:tourapi   # TourAPI → places. --region 11 (one 시·도), --kind attraction|festival, --page-size, --delay, --no-link
npm run link:legacy    # re-link v2 locations.json to places (no TourAPI calls)
```
Postgres CLI tools are at `/opt/homebrew/opt/postgresql@16/bin` if not on PATH.

### frontend/ (Next.js 14 App Router, Tailwind)
```bash
npx tsc --noEmit
npx next build --no-lint   # plain `npm run build` also runs ESLint, which we don't run
```

## v3 so far (step 1: places, regions, map)

- **DB:** Prisma schema `backend/prisma/schema.prisma` has every design §9 table plus `sync_runs` (resumable collection) and `places.legacy_location_id` (v2 link, removed in step 7). Config is `backend/prisma.config.ts`: `DATABASE_URL` → `logtrip_dev`; `PRISMA_TARGET=test` → `DATABASE_URL_TEST` (default `postgresql://$USER@localhost:5432/logtrip_test`). The client is `src/db.ts` (`createDb(url)`, `@prisma/adapter-pg`). Tests inject it via `createApp(config, { db, now })`, and `test/helpers/testDb.ts` refuses any DB not named `logtrip_test`.
- **TourAPI** (`src/services/tourapi.ts`): `https://apis.data.go.kr/B551011/KorService2/{areaBasedList2|searchFestival2|ldongCode2}`. Use the *decoding* key; `URLSearchParams` encodes it. Region is `lDongRegnCd` (the `areacode` field is mostly empty). There are 16 시·도; 광주 and 전남 are merged as `12`, and 세종 is `36110`. Gateway errors come back as XML even with `_type=json`: code 22 means the quota is exceeded (stop and resume tomorrow), codes 20/30–32 mean a key problem.
- **Collection** (`src/services/placeSync.ts`):
  - Attractions come from `contentTypeId=12`. Festivals come from `searchFestival2`, starting 90 days back.
  - Places are upserted by `contentid`, with images forced to https. The default radius is 200m for attractions and 500m for festivals; later syncs never overwrite radius, `isMasterSpot`, or the legacy link.
  - Every saved page advances `sync_runs.next_page`, so re-running the same command resumes.
  - 시·도 order, short names, and centers live in `backend/data/regions-v3.json`; official names come from `ldongCode2`.
  - `src/services/legacyLink.ts` links the 44 v2 locations by name within 600m (some v2 coordinates sit 400–500m from TourAPI's).
- **API** (`src/routes/places.ts`; all three return 503 without a DB):
  - `GET /places?bbox=swLat,swLng,neLat,neLng&type=&region=&limit=` returns `{places, total, truncated}` with at most 300 places. They are spread evenly over a 16×16 grid; within each cell, festivals come first, then v2-linked places, then places with a photo.
  - Visible places are all attractions, plus festivals that haven't ended and start within 30 days (KST).
  - `GET /places/:id` returns one place, including ended festivals.
  - `GET /regions` returns place count, ongoing/upcoming festival counts, and bounds per 시·도.
  - The v2 regions endpoint moved to `GET /v2/regions`.
- **Map** (`app/page.tsx`): places come from `hooks/usePlaces.ts`. It refetches on each user-made `idle` (bbox rounded to about 100m, previous data kept), and markers are diffed by id.
  - Region chips (`RegionChips`) use 시·도 codes, plus a "축제만 보기" toggle; a chip fits the region's `bounds`.
  - With a region selected, labels are de-overlapped with `pickVisibleLabels` at any zoom. There are too many places to show them all, so `placeLabels` is no longer used here.
  - Only v2-linked places get "도장 찍기" (→ `/check-in/{v2 id}`, demo coordinates taken from the v2 location) and on-chain visited state. All others show "준비 중".
  - The overall progress bar is gone until step 3a.

## v3 so far (step 2: login, roles, server wallets)

- **OAuth** (`backend/src/services/oauth.ts`, `routes/auth.ts`):
  - Kakao and Google both go through `openid-client` OIDC, using PKCE S256, state, and nonce; Kakao uses `client_secret_post`.
  - `GET /auth/:provider/start` keeps state, nonce, and verifier in a 10-minute httpOnly cookie on `/auth`. `GET /auth/:provider/callback` then upserts the user, creates the wallet on first login, sets the session, and redirects to `FRONTEND_URL/`. Failures go to `/login?error=cancelled|expired|failed|unavailable`.
  - `GET /auth/providers` lists only the configured providers. `GET /auth/me` returns `{user|null}`. `POST /auth/logout` accepts JSON only.
  - Kakao is not a biz app, so it gives nickname + `sub` only (scope `openid profile_nickname`, email null). Users are identified by `provider + providerUserId`; the same person on Kakao and Google gets two accounts.
- **Sessions** (`services/auth.ts`): a 32-byte random token goes in the `lt_session` cookie (httpOnly, SameSite=Lax, Secure when `BACKEND_URL` is https, 30 days). The `sessions` table stores only its SHA-256 hash. `loadSession` puts the user in `res.locals.user` (`getUser(res)`), selecting only `SESSION_USER_SELECT`, which never includes `encryptedKey`. Responses go through `toPublicUser`.
- **Roles** are recomputed on every login (`decideRole`):
  - admin = Google + `email_verified` + email in `ADMIN_EMAILS`. Kakao users can never be admin.
  - merchant = an approved `merchants` row; it is granted only by approval, never by email.
  - Everyone else is traveler.
  - Middleware: `requireAuth` → 401, `requireRole(...)` → 401/403, `requireJson` → 415 (CSRF guard for cookie auth; state-changing routes must use it).
- **Merchants** (`routes/merchants.ts`):
  - `POST /merchants/apply` takes name, address, category (`cafe|restaurant|stay|activity|etc`), and phone, and saves the application as pending. It returns 409 while one is pending or approved; a rejected applicant can re-apply.
  - `GET /merchants/me` returns the caller's application. `GET /admin/merchants?status=` is admin only; the approve/reject UI comes in step 5.
- **Server wallets** (`services/wallet.ts`): created on first login (viem `generatePrivateKey`). The private key is encrypted with AES-256-GCM under `WALLET_MASTER_KEY` (base64 32 bytes, made with `openssl rand -base64 32`), stored as `v1:iv:tag:ct` with the lowercase address as AAD. Decrypt errors are replaced with a key-free `WalletKeyError`. Never log or return keys, ciphertext, or the master key; tests assert this. Without a valid master key, login is disabled (`/login?error=unavailable`), and the startup check warns without printing the value.
- **Frontend:**
  - `hooks/useSession.ts` (`["me"]`, `credentials: "include"`) is the only source of login state; `config/backend.ts` holds `BACKEND_URL`.
  - `TopBar` shows `AccountChip` (nickname, role pill for merchant/admin, a menu with 내 정보 and 로그아웃) instead of the wallet chip.
  - Pages: `/login` (Kakao and Google buttons follow each brand's guide), `/me` (wallet address only as small grey text), and `/merchant/apply`.
  - The map sheet's stamp button shows "새 체크인 준비 중" (disabled) when logged in, and "로그인하고 도장 모으기" → `/login` otherwise. Map and places need no login.
  - v2 pages keep their own MetaMask buttons; `Web3Provider` and `NetworkBanner` stay until step 3a.
- **Contracts:** `hardhat.config.ts` has a `baseSepolia` network (chainId 84532, `chainType: "op"`). It reads `BASE_SEPOLIA_RPC_URL` and `BASE_SEPOLIA_ADMIN_KEY` from the Hardhat keystore.

## Current code (v2, being replaced)

What still exists and how it maps to v3 (see design §1 table):

- **Data:** `backend/data/locations.json` (44 landmarks), `regions.json` (11 custom regions), `partners.json`. Served by `GET /locations`, `/v2/regions`, `/partners`. Frontend fetches them only through `hooks/useLocations.ts` and `hooks/useLegacyRegions.ts` (passport, check-in, benefits, `useRegionProgress`); on failure pages show `components/LocationsStatus.tsx`, never a stale list.
- **Check-in:** `check-in/[id]` resizes a photo (1280px, JPEG 0.8) → `POST /upload` (multer, magic-byte check, 5MB, Pinata IPFS, returns bare CID) → `POST /verify-visit` (Haversine in `backend/src/utils/haversine.ts`, authoritative) → backend signature (`services/signer.ts`, EIP-191 over `user, locationId, nonce, deadline, chainId, contract`) → user's MetaMask calls `TravelLog.recordVisit`. v3 keeps the GPS and upload parts and drops the signature + user transaction.
- **Reads:** `hooks/useMyVisits.ts` turns `getVisits` into stamps (one per location, repeat visits as ×N, distinct-location counts); visits whose location is gone are hidden. The feed (`feed/[id]`) scans `VisitRecorded` logs via `utils/visitLogs.ts`. Both become DB reads in v3.
- **Map mechanics kept from v2:** `MarkerClusterer` (SDK loaded with `libraries=clusterer`, `minLevel` = `LABEL_MAX_LEVEL + 1`), label overlays de-overlapped per `idle` (`utils/mapLabels.ts`, `LABEL_MAX_LEVEL` 7), fits (`utils/mapFit.ts`), the three-snap `SpotSheet`. Demo location only with `NEXT_PUBLIC_DEMO_MODE=true` (`config/demo.ts`).
- **Benefits:** challenge → `useSignMessage` → `/benefits/verify` → 6-digit code, state in memory (`services/benefits.ts`). Replaced by footprint-based ERC-1155 coupons and one-minute QR redemption.
- **Shared metadata:** `shared/TravelLog.json` (address, deployBlock, chainId, signer, ABI) is read by `frontend/src/config/contract.ts` and `backend/src/config.ts`; the same single-source pattern should be used for `LogTripCoupon` / `StampAnchor`.
- **Env loading:** backend reads `backend/.env`, then the repo-root `.env`; tests bypass env with `createApp(customConfig)`.
