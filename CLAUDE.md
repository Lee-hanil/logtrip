# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

LogTrip v3: a travel sticker book where GPS + in-app-camera check-ins earn **stamps** (kept forever, stored in PostgreSQL) and **footprints** (발자국, spent on partner coupons). Coupons are ERC-1155 tokens on **Base Sepolia**, issued and burned by the operator, who pays all gas. Users log in with Kakao/Google; the server creates and holds their wallets. Stamp records are proven by a daily Merkle root on-chain.

**`docs/v3-design.md` is the source of truth for features.** If this file and the design disagree, the design wins; point out the mismatch.

**Migration status:** steps 1–6 are built (DB places, login and server wallets, DB stamps and footprints, automatic photo checks, the `LogTripCoupon` contract on Base Sepolia, merchant/campaign approval, coupon claim, swap, QR redeem, and the `StampAnchor` daily Merkle root with proof checks). Both `LogTripCoupon` and `StampAnchor` are deployed on Base Sepolia; addresses are in `shared/LogTripCoupon.json` and `shared/StampAnchor.json`. Next is step 7 (cleanup). MetaMask/wagmi and the on-chain check-in are gone. The "What is left of v2" section lists what remains; update it as each step lands.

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
- Any one-time proof (QR, challenge, signature) carries a random nonce, a short expiry, and is consumed exactly once; check in a fixed order and return a specific error code for each failure (`POST /check-ins` in step 3a is the model).
- When a value is signed or hashed on one side and checked on another (Merkle leaves, QR payloads), keep the encoding defined in one place and test both sides against it.
- Coupon claim / exchange / redeem are state machines in `coupon_ops` (design §5 "상태와 멱등성"): reserve first (footprint hold as op state, coupon lock), then send the transaction, then confirm; retry at most 3 times, checking the previous tx receipt before resending; on final failure refund or unlock. `footprint_ledger` is append-only (DB trigger rejects UPDATE/DELETE); never write code that changes or removes ledger rows. The only exception is `dev:reset-stamps` (`services/devReset.ts`), which turns on `logtrip.allow_ledger_delete` with `set_config(…, true)` inside its own transaction. Every request carries an `Idempotency-Key` (unique per user); state changes use conditional updates on the previous status.
- Gas is paid by the operator wallet; rate-limit every endpoint that triggers a transaction.

## Testing habits (kept from v2)

- Every new contract function gets Hardhat tests (node:test + viem) in the same change, including revert cases with custom errors.
- Backend routes are tested with supertest through `createApp(config, deps)`; inject external effects (chain reads/writes, IPFS, clock `now()`, TourAPI, image analysis) as `deps` instead of calling real services. Tests never download the CLIP model: `test/helpers/checkin.ts` injects a fake `photoAnalyzer` and `fetchReferenceImage`.
- No frontend tests exist; verify with `tsc` and `npm run build`.

## Design rules

Concept: "regional color sticker book" for people in their 20s. Light, crisp, app-like; not a government document.

- **Stickers:** stamps and badges look like stickers: thick white border, slight tilt, short shadow (`.sticker` in `globals.css`, tilt via `--tilt`).
- **Tokens** (`tailwind.config.ts`): ink navy `ink #14193A` (text, primary buttons), `bg #F5F6FA`, `card #FFFFFF`, `line #E3E6EF` (thin borders), `muted #6B7088`, electric blue `point #3D5AFE`, lemon `lemon #FFE14D` (badges, highlights, and festival pins/badges only).
- **Region colors:** each region has its own color, used the same way in 시·도 chips, passport progress, and region-master badges (not on map pins; see genre colors). The mapping lives only in `frontend/src/theme/regions.ts` (`getRegionColor(name)` returns `{fill, tint, on}`). Unknown or missing regions get `DEFAULT_REGION_COLOR`. Region order and names come from `GET /regions` (`shortName`, keyed by TourAPI 시·도 code); never hardcode them elsewhere. The 16 시·도 fills plus lemon are at least CIEDE2000 ΔE 14 apart, and ink navy reaches 4.5:1 on every fill; re-check both when changing a color. Festivals use `FESTIVAL_COLOR` (lemon) for pins and the "진행 중"/"D-n" badge (`components/map/FestivalBadge.tsx`), never a region color; pins stay text-free, so the badge goes on labels and cards.
- **Genre colors:** map pins, genre chips (the color dot is the legend), and the map sheet's cards/list/detail (`GenreTag`) use genre colors from `frontend/src/theme/genres.ts` only (`getGenreColor(genre)`, `GENRE_LABEL`, `GENRE_ORDER`). Five deep fills (heritage `#9F1239`, nature `#166534`, exhibition `#7E22CE`, experience `#B03F0A`, landmark `#0E7490`) take white text (≥ 5.3:1); festival is lemon with ink text. They are at least CIEDE2000 ΔE 15 from every region fill, lemon, ink, and point, and ΔE 21 from each other; re-check both when changing a color. Genre keys and order match the backend (`services/genres.ts` `GENRES`).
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
npx hardhat test nodejs test/LogTripCoupon.ts     # coupon tests
npm run gas:coupon        # gas table for LogTripCoupon (local, production profile)
npm run deploy:coupon     # Base Sepolia deploy via Ignition (asks keystore password, prints role addresses + ADMIN balance, needs y)
npm run export:coupon     # ignition/deployments/base-sepolia-coupon-v1 -> shared/LogTripCoupon.json
npx hardhat test nodejs test/StampAnchor.ts     # stamp anchor tests
npm run gas:anchor        # gas table for StampAnchor (local, production profile)
npm run deploy:anchor     # Base Sepolia deploy via Ignition (ADMIN deploys, ANCHOR_ROLE = MINTER address; prints addresses + balances, needs y)
npm run export:anchor     # ignition/deployments/base-sepolia-anchor-v1 -> shared/StampAnchor.json
npm run fund:base-sepolia # bridge Sepolia ETH to the three role wallets on Base Sepolia (needs y)
```
v2-only scripts (to be replaced for Base Sepolia): `deploy:sepolia`, `register:sepolia`, `check:sepolia`, `export:shared`. For test writing, `hardhat.config.ts`, or network interaction, use the `hardhat` / `hardhat-toolbox-viem` skills under `contracts/.agents/skills/` (see `contracts/CLAUDE.md`). The v2 backend integration test (`test/BackendIntegration.ts`) was deleted in step 4; v2 lives on in the `v2.0` tag.

### backend/ (Express, ESM TypeScript, Prisma 7 + PostgreSQL 16, port 4000)
```bash
npm run build          # tsc -> dist/ (dist/ is gitignored; build before `npm start`)
npm test               # pretest migrates logtrip_test, then node --test (one file at a time) via tsx, supertest
node --import tsx --test test/places.test.ts   # single file (run npm run pretest once first); --test-name-pattern="..." for one case
npm run db:migrate     # prisma migrate dev on logtrip_dev (after editing prisma/schema.prisma)
npx prisma generate    # regenerate src/generated/prisma (gitignored; postinstall does this)
npm run sync:tourapi -- --dry-run   # estimate counts + API calls first (about 48 calls, no DB writes)
npm run sync:tourapi   # TourAPI → places. --region 11, --kind attraction|culture|festival, --max-calls 900 (split across days), --refresh, --page-size, --delay, --no-link
npm run link:legacy    # re-link v2 locations.json to places (no TourAPI calls)
npm run places:featured   # re-apply the featured-place rule from stored categories after editing data/featured-*.json (no TourAPI calls)
npm run anchor:run -- --day 2026-10-14   # create that day's pending anchors row; the running server's MINTER queue sends it. --send-now sends from the script (server must be off, asks y). Today is refused in production, allowed with a warning in dev
npm run places:curate -- --dry-run   # preview curation per 시·도 (no DB writes); drop --dry-run to apply; --fill S,A,B,C previews other grades
npm run badges:backfill   # re-judge badges from existing stamps (idempotent, keeps earned badges; run after changing data/badges.json or curation)
npm run dev:reset-stamps -- --user 12   # dev only: delete a user's stamps, ledger, badges, retakes (asks y) and unpin photos; coupons/anchors kept
npm run dev:seed-demo -- --user 12      # dev only: demo stamps (강원 S·A 5 = 첫발, 서울 S·A 4 = 4/5) on past unanchored days + pending anchors; --reset removes dev_seed stamps and re-judges badges
npm run places:genres     # recompute map genres from stored categories after editing data/genres.json (no TourAPI calls)
npm run sync:sigungu      # 시·군·구 names via ldongCode2 (1 call); --no-fetch only recomputes the city grouping
npm run photo:score -- --photo ./a.jpg --place 123   # print CLIP similarity + screen score (downloads the model once; for tuning thresholds)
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
  - Targets (`SYNC_TARGETS`): 관광지 `contentTypeId=12` and 문화시설 `14`, both stored as type `attraction` and told apart by `contentTypeId`, plus festivals from `searchFestival2`, starting 90 days back. Restaurants and lodging are never collected.
  - Rules (`mapTourApiItem` returns a row or a skip reason):
    - Attractions and culture facilities need a representative image (`no_image`). Festivals are kept without one.
    - Other skip reasons are `no_coords`, `unknown_region`, `no_period`, and `invalid`.
    - `arrange` cannot filter by image in KorService2 (checked: D and R return the same count), so image filtering happens on our side.
  - Hiding: places are never deleted. An existing place that now fails the image rule gets `hidden=true`, `hidden_reason='no_image'` (`hidePlacesWithoutImage` runs at the start of every sync). It is unhidden when it qualifies again.
  - Featured places ("대표 명소", config files, not code):
    - `data/featured-categories.json` is a whitelist of 33 `lclsSystm3` codes (option B: palaces, fortresses, museums, landmarks, theme parks, national/provincial parks, beaches, islands, waterfalls, caves, and so on).
    - `data/featured-places.json` holds 206 must-include contentIds (famous temples, cathedrals, Han River parks, villages, mountains, World Heritage sites, and nationally famous places outside the whitelist such as 도담삼봉, 광한루원, 남산서울타워). Must-include places win over the category rule, the image rule, and curation (below); one contentId per place. A must-include place without a representative image is checked with the existing `no_reference` photo rule.
    - Other attractions and culture facilities are stored but hidden with `hidden_reason='not_featured'`. Places with an unknown category are never hidden. Festivals are always included.
    - `services/featured.ts`: `notFeaturedReason` is applied on every upsert, and `applyFeaturedRule` runs at the end of a full sync and from `npm run places:featured`.
    - `places.lcls_systm1..3` hold TourAPI's category codes. `cat1..3` come back empty from KorService2.
  - Curation (`not_curated`) trims the visible attractions further; see "curation" below.
  - Hidden places are left out of `/places`, `/regions` counts, and the mastery target. Check-in returns 403 `PLACE_HIDDEN`. Detail, feed, and passport still show them.
  - Runs are per (target, 시·도). `sync_runs` stores `content_type_id`, the skip counts by reason, and the hidden count. A unit finished in the last 7 days is skipped unless `--refresh` is passed. `--max-calls` stops cleanly and the next run resumes.
  - The daily limit is 1,000 calls (development account, data.go.kr page). A full nationwide run needs about 67 calls at page size 500.
  - Places are upserted by `contentid`, with images forced to https. The default radius is 200m for attractions and 500m for festivals; later syncs never overwrite radius, `isMasterSpot`, or the legacy link.
  - Every saved page advances `sync_runs.next_page`, so re-running the same command resumes.
  - 시·도 order, short names, and centers live in `backend/data/regions-v3.json`; official names come from `ldongCode2`.
  - `src/services/legacyLink.ts` links the 44 v2 locations by name within 600m (some v2 coordinates sit 400–500m from TourAPI's).
- **API** (`src/routes/places.ts`; all three return 503 without a DB):
  - `GET /places?bbox=swLat,swLng,neLat,neLng&type=&region=&limit=` returns `{places, total, truncated}` with at most 300 places. They are spread evenly over a 16×16 grid; within each cell, festivals come first, then v2-linked places, then places with a photo.
  - Visible places are all non-hidden attractions, plus non-hidden festivals that haven't ended and start within 30 days (KST).
  - `GET /places/:id` returns one place, including ended festivals.
  - `GET /regions` returns place count, ongoing/upcoming festival counts, and bounds per 시·도.
  - The v2 endpoints `GET /locations`, `/v2/regions`, and `/partners` were removed (review batch A); `GET /regions` is v3 only.
- **Map** (`app/page.tsx`): places come from `hooks/usePlaces.ts`. It refetches on each user-made `idle` (bbox rounded to about 100m, previous data kept), and markers are diffed by id.
  - Chips, labels, and the list sheet are described in "map filters" below.
  - The sheet's stamp button and "visited" state are described in step 3a.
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
  - Map and places need no login; logged-out users see "로그인하고 도장 모으기" → `/login`.
- **Contracts:** `hardhat.config.ts` has a `baseSepolia` network (chainId 84532, `chainType: "op"`). It reads `BASE_SEPOLIA_RPC_URL` and `BASE_SEPOLIA_ADMIN_KEY` from the Hardhat keystore.

## v3 so far (step 3a: stamps and footprints)

- **Rules** (`backend/src/services/checkin.ts`):
  - Every check-in that passes GPS (and the festival period) gives a stamp, kept forever, with or without a photo.
  - A footprint (+1 `earn` in `footprint_ledger`) needs a photo that passes checks. At most one footprint per place for life: a place where the user already has a granted or pending footprint is a revisit. A place stamped earlier without a photo can still earn one later.
  - Daily cap `DAILY_FOOTPRINT_LIMIT` = 6 per KST day, counted at check-in time (granted + pending).
  - Same place: one stamp per KST day (`stamps (user_id, place_id, kst_date)` unique). A second request gets 409 `ALREADY_STAMPED_TODAY`.
  - Festivals accept check-ins only while today (KST) is between `event_start` and `event_end`.
  - The balance is always `SUM(footprint_ledger.amount)`. `footprint_ledger.stamp_id` is unique, so a stamp can be credited only once.
- **Check order** in `POST /check-ins`, each failure with its own code:
  1. Place (404 `PLACE_NOT_FOUND`).
  2. Festival period (403 `FESTIVAL_CLOSED`).
  3. Haversine radius (403 `OUT_OF_RANGE`, with `distanceMeter` and `radiusMeter`).
  4. Already stamped today (409 `ALREADY_STAMPED_TODAY`).
  5. Photo format (400/413 `INVALID_PHOTO`).
  6. Duplicate check.
  7. Pinata upload (502 `UPLOAD_FAILED`, nothing saved; 503 `PHOTO_UNAVAILABLE` without `PINATA_JWT`).
  8. A transaction that first locks the user row (`SELECT … FOR UPDATE`), re-checks duplicates, then revisit, then the daily cap, then writes the stamp and ledger row. The lock is what keeps concurrent requests under the cap; a test fails without it.

  Footprint reasons are `no_photo | photo_rejected | revisit | daily_limit` (`stamps.footprint_reason`, first match wins).
- **Photos** (`services/photo.ts`):
  - Magic bytes allow only jpeg, png, and webp, up to 5MB. sharp `rotate()` then re-encodes to a JPEG of at most 1600px, which drops EXIF/GPS.
  - `image_hash` is the sha256 of the original bytes (exact duplicate). `image_dhash` is a 64-bit dHash of the re-encoded image, stored as a signed BIGINT; a near duplicate is a Hamming distance ≤ `DHASH_NEAR_DISTANCE` (5) via `bit_count(int8send(a # b))`.
  - Photos are compared against every user's photos. A duplicate still gets the stamp, with `verify_status=rejected`, a `verify_reason`, and the matched stamp in `verification`; it is not uploaded.
  - `verify_status` is null without a photo, and `verified` when the photo passes. `pending` means the analysis failed and is waiting for an automatic recheck (step 3b).
- **Rate limit and CSRF:** check-ins are limited per user (`CHECKIN_RATE_LIMIT_WINDOW_MS` / `CHECKIN_RATE_LIMIT_MAX`, default 10 per 10 minutes, 429 `RATE_LIMITED`). Because the request is multipart, `requireClientHeader` requires an `X-LogTrip-Client` header instead of JSON.
- **Other API** (`routes/stamps.ts`):
  - `GET /me/passport` returns places with visit counts and the latest photo, region mastery, totals, and `{balance, today}`.
  - `GET /me/stamps?placeId=&cursor=` and `GET /me/footprints?cursor=` are paged by id descending.
  - `PATCH /stamps/:id {shared}` accepts JSON only and the caller's own stamps only.
  - `GET /places/:id/feed?cursor=` is public and returns shared stamps only, newest first: nickname, memo, photoCid, and time, never user id or wallet.
- **Region master:** replaced by tiered badges (see "badges" below). `places.is_master_spot` is unused.
- **Frontend:**
  - `utils/api.ts` (`api()`, `ApiError`) is used for backend calls with cookies. Hooks: `hooks/usePassport.ts` (`["passport"]`, invalidated after a check-in and cleared on logout) and `hooks/usePlace.ts` (place and feed).
  - Map sheet: when logged in, "도장 찍기" → `/check-in/{placeId}`. A festival outside its period shows a disabled "D-n부터…" or "끝난 축제예요". "도장 받음" comes from the passport.
  - `/check-in/[id]` has three steps: location → `components/checkin/CameraCapture.tsx` (`getUserMedia` + canvas; there is no file input) with "사진 없이 계속" warning that no footprint follows → memo + feed toggle. The result shows the slam, "발자국 +1" or the reason (`utils/footprint.ts`), the balance, and what is left today.
  - `/passport`: summary, footprint balance and history, master badges (server-calculated), and per-region stickers with `stampedPlaces/target`. A sticker sheet lists that place's stamps with a share toggle.
  - `/feed/[id]` is keyed by place id. `/benefits` is a "쿠폰을 준비하고 있어요" placeholder until step 5.
  - The app is wrapped in `components/providers/QueryProvider.tsx`; wagmi and viem are no longer frontend dependencies.

## v3 so far (step 3b: automatic photo checks)

There is no human review queue; every decision is automatic (design §4).

- **Model** (`services/clip.ts`):
  - `@huggingface/transformers` 4.3.0 with `Xenova/clip-vit-base-patch32` (ONNX q8) gives image embeddings and a zero-shot screen score (screen prompts vs scene prompts, softmax at logit scale 100).
  - The model downloads once into `backend/.model-cache/` (gitignored). `index.ts` warms it up at start and the server starts even if that fails.
- **Verdict** (`services/photoCheck.ts` `checkPhoto`), run only on photos that pass the duplicate check:
  - The screen score at or above `PHOTO_SCREEN_SUSPECT_MIN` (0.6) → retake `screen_suspect`.
  - No usable reference → verified `no_reference`. A reference is unusable when the image is missing, is not https, or its host is outside `REFERENCE_IMAGE_HOSTS` (default `tong.visitkorea.or.kr`).
  - Cosine similarity at or above `PHOTO_SIMILARITY_MIN` (0.7) → verified; below → retake `low_similarity`.
  - Any error or `PHOTO_ANALYSIS_TIMEOUT_MS` (8000) → `unavailable`. It never throws.
  - The reference embedding is cached in `place_embeddings` by (image URL, model). Downloads refuse redirects and are capped at 5MB.
- **In check-in** (`services/checkin.ts`):
  - On a retake verdict, while a footprint is still possible and `stampOnly` is not set, the server bumps `photo_retakes` (user, place, KST date). It uses one `INSERT … ON CONFLICT … WHERE count < max`, capped by `PHOTO_RETAKE_MAX` (2). It answers 422 `RETAKE_SUGGESTED` with `{reason, retakesLeft}`, with no stamp and no upload.
  - Once retakes are used up, or with `stampOnly=true`, the stamp is recorded: verify `rejected`, footprint `rejected`, `footprint_reason=photo_rejected`, and the photo is still uploaded.
  - When analysis is unavailable: verify `pending` (`analysis_failed`), footprint `pending`, and `next_recheck_at = now + PHOTO_RECHECK_INTERVAL_MS`.
  - Revisit and daily-limit reasons win over the photo verdict, and no retake is offered then.
  - The response's `footprint.status` is `granted|pending|rejected|none`. `photo` carries `similarity` and `screenScore`.
- **Recheck** (`services/recheck.ts` `runPhotoRecheck`; scheduled only from `index.ts` every `PHOTO_RECHECK_INTERVAL_MS`):
  - It re-fetches the stored photo from the Pinata gateway and re-runs `checkPhoto`.
  - Verified → grant. Retake verdict → rejected. Still unavailable → `recheck_count+1`, or after `PHOTO_RECHECK_MAX` (5) grant with `analysis_unavailable`.
  - Settling uses conditional updates (`WHERE verify_status='pending'`, `WHERE footprint_status='pending'`) plus the unique `stamp_id` in the ledger, so concurrent or repeated runs grant once.
- **Footprint accounting:** pending counts toward the daily cap and revisit (as in 3a) but not the balance. `GET /me/footprints` and `GET /me/passport` report the pending count.
- **Admin:** `GET /admin/verifications?status=&reason=<reason>|none&cursor=` (`routes/verifications.ts`, admin only) is view-only. It has no approve or reject.
- **Frontend:**
  - Check-in shows a retake panel ("다시 찍기" / "도장만 받기"), and the result explains pending or rejected through `utils/footprint.ts` `footprintMessage`.
  - The passport sheet shows "확인 중" and "발자국 미지급" with the reason, and the footprint card shows the pending count.
  - `/admin/verifications` shows the photo vs reference, scores, result, and reason, with status and reason filters. `AccountChip` links to it for admins.

## v3 so far (step 4: LogTripCoupon contract)

- **Contract** `contracts/contracts/LogTripCoupon.sol`: ERC1155 + AccessControl + Pausable. One token ID is one campaign.
- **Roles** (all granted in the constructor `(admin, minter, redeemer, uri)`):
  - `DEFAULT_ADMIN_ROLE`: ADMIN. Handles roles, `pause`/`unpause`, `setURI`.
  - `CAMPAIGN_ROLE` and `MINTER_ROLE`: the MINTER wallet. `createCampaign`/`updateCampaign`, `issue`/`swap`.
  - `REDEEMER_ROLE`: the REDEEMER wallet. `redeem`.
- **Campaign** (3 slots): `merchantId` (bytes32), `tier` (0 LIGHT, 1 MEAL, 2 STAY, 3 SPECIAL), `active`, `maxSupply`, `issued`, `redeemed`, `swappedOut` (uint32), `startsAt`, `endsAt`, `redeemEndsAt` (uint40).
  - `remaining = maxSupply - (issued - swappedOut)`: swapped-away coupons return to stock.
  - `updateCampaign` cannot set `maxSupply` below `issued - swappedOut`, which includes redeemed coupons. Merchant and tier are immutable.
  - The footprint cost is not on-chain.
- **Periods:** `issue`/`swap` need active and `startsAt <= now < endsAt`. `redeem` works until `redeemEndsAt`, even after the issue period ends or when the campaign is inactive.
- **Idempotency:** `claimId`/`swapId`/`redeemId` share one `isOperationUsed` mapping. A reverted call does not consume its id.
- **Transfers and approvals:** user-to-user transfers revert in `_update` (`TransferNotAllowed`); approvals revert in `_setApprovalForAll` (`ApprovalNotAllowed`). The `setApprovalForAll` ABI stays standard.
- **Tests:** `test/LogTripCoupon.ts` (20 cases, including an Ignition-module deploy). Gas comes from `scripts/measure-coupon-gas.ts`.
- **Deploy:**
  - Module: `ignition/modules/LogTripCoupon.ts` (parameters `admin`, `minter`, `redeemer`, `uri`).
  - Script: `scripts/deploy-coupon.ts`, deployment ID `base-sepolia-coupon-v1`, production build profile. It derives the role addresses with `scripts/lib/roleKeys.ts` (keystore `BASE_SEPOLIA_ADMIN_KEY`; `backend/.env` `MINTER_PRIVATE_KEY`, `REDEEMER_PRIVATE_KEY`; it prints addresses only), checks that the deployer is ADMIN, asks for y, deploys, verifies the roles, and exports.
  - Export: `scripts/lib/couponDeployment.ts` writes `shared/LogTripCoupon.json` (address, abi, chainId, deployBlock, roles) and `LogTripCoupon.abi.json`.
- **Popularity data (not used yet):** the 한국관광공사 "중심 관광지 정보" API (`LocgoHubTarService1`, Tmap-based top 100 per 시·군·구) could later add popular places outside the whitelist. Our key is not registered for it (`SERVICE_KEY_IS_NOT_REGISTERED`). Apply for it on data.go.kr first, then check whether responses carry a contentId or coordinates before designing the link.
- **Notes for step 5 (backend):**
  - The DB `campaigns` row needs a numeric token ID equal to the on-chain campaign id. The backend picks it (use the DB campaign id) and passes it to `createCampaign`. `CampaignExists` on retry means the campaign was already created.
  - On a retry, `OperationAlreadyUsed(opId)` from `issue`/`swap`/`redeem` means the operation was already processed. Treat it as success: confirm from the earlier tx receipt or the `CouponIssued`/`CouponSwapped`/`CouponRedeemed` event. Never resend it under a new id.
  - Use the `coupon_ops` id (or a hash of it) as the bytes32 operation id. `merchantId` is a bytes32 derived from the DB merchant id (not personal data).
  - MINTER and REDEEMER keys live in `backend/.env` (`MINTER_PRIVATE_KEY`, `REDEEMER_PRIVATE_KEY`); read them only via `process.env` and never log them.

## v3 so far (step 5a: merchants, campaigns, coupon claim)

- **Env:** `BASE_SEPOLIA_RPC_URL` and `MINTER_PRIVATE_KEY` go in `backend/.env`, plus `shared/LogTripCoupon.json` (read by `config.couponDeployment`). Without all three, `index.ts` starts no queue: `/coupons/claim` returns 503 and the shop list still works. Optional settings:
  - `COUPON_COST_LIGHT`/`MEAL`/`STAY` (3/6/10). Existing campaigns keep the cost fixed at creation.
  - `MINTER_MIN_BALANCE_ETH` (0.002, startup warning)
  - `CLAIM_RATE_LIMIT_WINDOW_MS`/`_MAX`
- **Merchants:** `POST /admin/merchants/:id/approve|reject {note}` (admin, JSON, only from `pending`, otherwise 409). Approval sets the owner's role to `merchant` right away; admins stay admin. `merchantId` on-chain = `keccak256("logtrip:merchant:" + db id)` (`merchantIdOf`).
- **Campaigns** (`routes/campaigns.ts`):
  - Approved merchants call `POST /merchant/campaigns`. `footprintCost` is fixed at creation from the tier setting; SPECIAL sets its own cost plus `condition {type:"region_master", regionCode}`. Dates are issue start/end plus redeem end.
  - `POST /admin/campaigns/:id/approve` sets `tokenId = id` and `chainStatus=queued`. On a `failed` campaign the same call re-queues it.
  - Chain states: `queued → submitted → created | failed`. `CampaignExists` counts as created.
- **Claim state machine** (`services/coupons.ts`):
  - `POST /coupons/claim {campaignId}` needs an `Idempotency-Key`. In one transaction under the user row lock, it checks open/condition/balance, reserves `remaining - 1` (conditional), and creates the op `held` with `opId = keccak256("logtrip:op:"+uuid)`. The same (user, key) returns the same op.
  - The queue (`processCouponQueue`, run by `startMinterQueue` in `services/minterQueue.ts` together with stamp anchoring, `kick()` after claim/approve) is one MINTER transaction at a time. It simulates then sends, sets `submitted` + txHash, then reads the receipt.
  - Outcomes:
    - Success, or `OperationAlreadyUsed`, or reverted but `isOperationUsed` → `confirmClaim`: op `confirmed` + one ledger `spend −n` (`coupon_op_id` unique) + a `coupons` row + `coupon_events`, all in one transaction.
    - Final reverts (`SoldOut`, inactive, expired …) or 3 network failures → `refundClaim`: op `refunded` + `remaining + 1`, with no ledger row.
    - A stale `submitted` with no receipt and no on-chain use is resent with the same opId.
  - Every transition is a conditional update on the previous status.
  - Available balance = ledger sum − sum of `held`/`submitted` op costs (`footprintBalance`, `footprintHeld`).
  - The chain is behind the `CouponChain` interface (`services/couponChain.ts`, viem); tests use a fake.
- **API:**
  - `GET /coupons/shop`: public; with a login it adds the balance and a per-campaign `reason`.
  - `GET /coupons/ops/:id`.
  - `GET /me/coupons`: `coupons` with `expired` computed from `redeemEndsAt`, `processing`, and refunds from the last 14 days.
  - `/me/passport` and `/me/footprints` now include `held`; ledger items carry `campaignTitle`.
- **Frontend:**
  - `/coupons/shop`: claim with one idempotency key per click, reused after a network error, then poll the op.
  - `/coupons`: the coupon box; Basescan link labeled "발급 기록 보기".
  - `/merchant/campaigns`, `/admin/merchants`, `/admin/campaigns`.
  - The "쿠폰" tab replaces "혜택" (`/benefits` redirects).
  - The account menu shows 쿠폰함, 내 캠페인 (approved merchants), and 가게 승인, 캠페인 승인, 사진 인증 기록 (admins).
  - The passport shows "홀드 중".

## v3 so far (step 5b: swap, QR redeem, merchant scan)

- **Swap** (`services/coupons.ts` `requestSwap`/`confirmSwap`/`refundSwap`, the MINTER queue handles `kind in (claim, swap)`):
  - `POST /coupons/:id/swap {toCampaignId}` + `Idempotency-Key`.
  - Checks: the coupon is owned, `active`, not locked, and its own campaign is inside the issue period. The last one is a contract rule: `SWAP_PERIOD_ENDED`, shown in the UI as `swapBlockedReason`.
  - The target must be the same tier (`TIER_MISMATCH`), a different campaign (`SAME_CAMPAIGN`), open, and in stock. For SPECIAL targets the condition must be met.
  - Under the user lock it reserves `remaining − 1` on the target, creates op `swap` `held`, and locks the coupon (`coupons.lock_op_id`, conditional, `COUPON_LOCKED`).
  - Confirm: old coupon `swapped` and unlocked; a new `active` coupon (`issue_op_id` = swap op); `+1` on the original campaign (the contract's `swappedOut`). Refund: unlock, `+1` on the target. Footprints never change.
  - `GET /coupons/:id/swap-options` lists candidates.
- **QR redeem** (`services/couponRedeem.ts`):
  - `POST /coupons/:id/redeem-token` returns a 32-byte base64url token. Only its sha256 is stored in `redeem_tokens`. TTL is `REDEEM_TOKEN_TTL_MS` (60s), and earlier tokens for the coupon are revoked. The QR text is `logtrip:redeem:<token>`.
  - `GET /coupons/:id/status` is polled by the QR sheet.
- **Merchant scan** (`routes/redemptions.ts`): `POST /merchant/redeem {token}`, for approved merchants, JSON, rate-limited (`REDEEM_RATE_LIMIT_*`).
  - Check order: `TOKEN_INVALID` → `WRONG_MERCHANT` (checked first, so other shops learn nothing about the token or coupon) → `TOKEN_REVOKED` → `TOKEN_USED` → `TOKEN_EXPIRED` → `COUPON_NOT_ACTIVE` → `REDEEM_PERIOD_ENDED`.
  - One transaction does a conditional token use, a conditional coupon `redeemed` (`status=active AND lock_op_id IS NULL`), and creates op `redeem` `held` (`idempotency_key = redeem:<couponId>`). If either update hits 0 rows, everything rolls back, so the token stays unused.
  - The merchant gets "사용 완료" immediately; responses never include customer info.
  - `GET /merchant/redemptions` shows the shop's history with chain state `recording`/`recorded`/`needs_check`.
- **REDEEMER queue** (`processRedeemQueue`/`startRedeemQueue`, a separate `RedeemerChain` client with `REDEEMER_PRIVATE_KEY`, so nonces are separate from MINTER): it calls `redeem(user, tokenId, opId)`.
  - Success, `OperationAlreadyUsed`, or a reverted tx with `isOperationUsed` → `confirmed` + `coupon_events`.
  - Final reverts → `failed` immediately. Network errors back off up to `REDEEM_MAX_ATTEMPTS` (10), then `failed`.
  - The coupon is never set back to `active`. Admins see `GET /admin/redemptions` (`/admin/redemptions` page) and retry with `POST /admin/redemptions/:opId/retry`.
  - Startup logs the REDEEMER balance (`REDEEMER_MIN_BALANCE_ETH`).
- **Frontend:**
  - Coupon box: "쓰기" (`components/coupons/QrSheet.tsx`: `qrcode`, countdown, "새로 받기", then "사용 완료") and "바꾸기" (`SwapSheet.tsx`).
  - `/merchant/scan`: `QrScanner.tsx` uses `BarcodeDetector`, or `jsqr` on a canvas, plus manual entry.
  - `/merchant/redemptions` and `/admin/redemptions`.
  - The account menu gets "QR 스캔" and "사용 내역" (merchants) and "소각 확인" (admins).
- **Tests:** `test/couponUse.test.ts` (swap, QR, scan, redeem queue, permissions). Shared fakes are in `test/helpers/coupons.ts` (`fakeChain`, `fakeRedeemer`, `ownCoupon`).

## v3 so far (map filters: genres and 시·군·구)

- **Genres** (`backend/data/genres.json`, `services/genres.ts`): `heritage | nature | exhibition | experience | landmark | festival`, stored in `places.genre`.
  - Festivals (`type=festival`) are always `festival`. Otherwise: contentId exceptions (`places`, 5 entries) → longest `lclsSystm3` prefix in `rules` → `fallback` (`experience`). The loader rejects mapping an attraction to `festival`, unknown genres, and duplicate prefixes.
  - `genreOf` runs on every upsert; `applyGenreRule` runs at the end of a full sync and from `npm run places:genres`. Hidden places get a genre too.
- **시·군·구** (`sigungus` table, `services/sigungu.ts`): names from `ldongCode2` with `lDongListYn=Y` (one call; falls back to one call per 시·도). `sync:tourapi` also fetches them at the start.
  - `parent_code` groups 일반구 under their city (a name that starts with another name in the same 시·도 plus a space: 수원시 장안구 → 수원시). Map chips and the `sigungu` filter work on the city code, which includes its 구.
  - `data/sigungu-labels.json` renames chips without touching the stored name (전남광주's 광주 구 → "광주 동구" …).
- **API** (`routes/places.ts` `parsePlaceFilter`):
  - `GET /places` also takes `genre=a,b` and `sigungu=` (needs `region`; 400 otherwise). Items carry `genre`, `sigunguCode`, `sigunguName` (city level). The 300 cap, grid sampling, and visibility rules are unchanged.
  - `GET /places/counts?genre=&region=&sigungu=` is nationwide (no bbox): `total`; `genres` (all six, with region/sigungu filters only); `regions` (16, with the genre filter only); `sigungus` (only with `region`: city-level code, name, count with the genre filter, and bounds, null when 0).
- **Frontend:**
  - Filters live in the URL (`?genre=heritage,nature&region=41&sigungu=110`, `hooks/useMapFilters.ts`, `router.replace`); the page wraps the map in `Suspense` for `useSearchParams`. On load with a region, the map fits it once.
  - `components/map/FilterChips.tsx` has three horizontally scrolling rows: genre chips (multi-select, count), 시·도 chips (region color, tap again to clear), and 시·군·구 chips (only with a region and more than one 시·군·구; tap again to go back to the 시·도). "축제만 보기" is gone; use the 축제 genre chip. Counts come from `hooks/usePlaceCounts.ts`.
  - Pins (`utils/stampMarker.ts`) are filled with the genre color: a white dashed ring when not visited, a check when visited, and a sparkle on festivals.
  - Markers always go through `MarkerClusterer`. Labels show only at `LABEL_MAX_LEVEL` (7) or closer, de-overlapped with `pickVisibleLabels`; farther out only the selected pin's label shows. Tapping a pin opens its detail in the sheet.
  - The expanded sheet lists the current filter and view: thumbnail, name, `GenreTag`, and "시·도 시·군·구". Tapping a row moves the map there and opens the detail.

## v3 so far (curation: about 1,800 representative places)

- **Goal:** fewer, better map places. `data/curation.json`: `target` 2000 is a cap, not a quota (never filled with C); `minPerRegion` 30 (all places if a 시·도 has fewer); `maxSigunguShare` 0.25; `fillGrades` `["S","A","B"]`; `defaultGrade` `C` for places missing from the grade file (new syncs). Festivals are never curated.
- **Grades** (`data/place-grades.json`, one entry per visible attraction plus must-include places: `{contentId, name, region, grade, reason}`): S nationally famous / A that 시·도's best / B worth a trip / C neighborhood level. Grades are knowledge-based judgments with short reasons; unknown places were graded conservatively. Edit `grade` and re-run `npm run places:curate`.
- **Selection** (`services/curation.ts`, pure `allocateQuotas` + `planCuration`, then `applyCuration`):
  - Candidates: attractions that are visible or `not_curated`, plus every must-include place regardless of its hide reason. Places hidden as `not_featured`/`no_image` (non must-include) are not candidates.
  - Quotas: each 시·도 first gets min(30, candidates) (or its must-include count if larger); the rest is split by candidate count, capped by what the 시·도 can fill with must-include + fillGrades places, with overflow passed to 시·도 that still have room.
  - Per 시·도: must-include → S → A → B; within a grade, genres take turns (fewest picked first), then places with a photo, then id. One 시·군·구 (city level) may hold at most 25% of the quota; if that blocks the quota (제주 has 2 cities, 세종 1), the cap is relaxed and the count is reported. C is used only to reach the 30 minimum (대전, 세종).
  - Apply: dropped candidates get `hidden=true, hidden_reason='not_curated'` (never deleted; stamps stay); selected places that were `not_curated`, or must-include places hidden as `not_featured`/`no_image`, become visible.
  - Upserts keep `not_curated` (`placeSync.upsertPlaces`), and a complete `sync:tourapi` run re-applies curation after the featured and genre rules, so new places are decided there.
- **Current result (dev DB, 2026-10-14):** 1,807 attractions visible (206 must-include, 2,423 `not_curated`) plus all festivals. Per 시·도 numbers come from `npm run places:curate -- --dry-run`.
- **Tests:** `test/curation.test.ts` (quotas, order and C use, genre mixing, 시·군·구 cap and relaxation, must-include override, hidden places out of the map/counts/mastery, stamps kept, upsert keeps `not_curated`).

## v3 so far (step 6: StampAnchor, daily stamp Merkle root)

- **Contract** `contracts/contracts/StampAnchor.sol`: AccessControl only (no Pausable). Constructor `(admin, anchorer)`: `DEFAULT_ADMIN_ROLE` = ADMIN, `ANCHOR_ROLE` = the existing MINTER wallet (no new key).
  - `anchor(uint32 dayId, bytes32 root, uint32 leafCount)`: dayId is the KST date `YYYYMMDD`. Custom errors `AlreadyAnchored(dayId)`, `EmptyRoot`, `EmptyDay` (leafCount 0), `InvalidDayId`, `InvalidAddress`. Event `Anchored(dayId, root, leafCount, timestamp)`. `roots(dayId)` returns `(root, leafCount, anchoredAt)`.
  - `verify(dayId, leaf, proof)` view: OZ `MerkleProof.verifyCalldata`, false for days not anchored.
  - Tests `test/StampAnchor.ts` (9, including the Ignition module and proofs made by JS `StandardMerkleTree`). Gas (local, production profile): deploy 614,500; `anchor` about 71,900 regardless of leaf count; `verify` view about 25k + 1.2k per proof element.
  - Deploy: `ignition/modules/StampAnchor.ts`, `scripts/deploy-anchor.ts` (deployment ID `base-sepolia-anchor-v1`), `scripts/lib/anchorDeployment.ts` → `shared/StampAnchor.json` + `StampAnchor.abi.json`.
- **Leaf** (`backend/src/services/stampLeaf.ts` is the single definition; the contract test uses the same rule): `StandardMerkleTree` (`@openzeppelin/merkle-tree` 1.0.8) with types `["uint256 stampId", "uint256 placeId", "address wallet", "uint64 stampedAt", "bytes32 photoCidHash"]`.
  - `wallet` is the user's server wallet (lowercase, zero address if none), `stampedAt` is `stamps.created_at` in seconds, `photoCidHash` = `keccak256(utf8(IPFS CID))` (anyone can recompute it from the IPFS photo), zero if no photo.
  - Only values that never change: no verify status, footprint, memo, or share flag; no nickname, name, or coordinates.
  - Input is sorted by stampId and the library sorts leaves by hash, so the same day always gives the same root. A day is `stamps.kst_date`.
- **Anchoring** (`services/anchor.ts`, `services/anchorChain.ts`):
  - `anchors` table: `date`, `day_id`, `merkle_root`, `leaf_count`, `tree` (the `StandardMerkleTree.dump()`), `status` (`pending | submitted | confirmed | failed`), `tx_hash`, `attempts`, `last_error`, `submitted_at`, `confirmed_at`.
  - `startMinterQueue` (`services/minterQueue.ts`) runs `processCouponQueue` and then `processAnchorQueue` in one lock, so the shared MINTER key never sends two transactions at once.
  - Each pass creates `pending` rows for every day with stamps and no row, up to `latestDueDay` (yesterday once KST 00:00 + `ANCHOR_DELAY_MS`, default 10 minutes, has passed), oldest first. Days without stamps are skipped. That also catches up missed days after downtime.
  - `pending` → simulate and send → `submitted` + txHash → receipt → `confirmed`.
  - `AlreadyAnchored`: read `roots(dayId)`; the same root → `confirmed`, a different root → `failed` (`root_mismatch: …`) for the operator.
  - Other reverts → `failed` right away; network errors → `failed` after `ANCHOR_MAX_ATTEMPTS` (3).
  - A `submitted` row with no receipt after 5 minutes (or reverted) checks `roots`: anchored → `confirmed`, otherwise back to `pending` and resent. All transitions are conditional on the previous status, and the queue runs once at startup (reconcile).
  - `index.ts` turns anchoring on only with `shared/StampAnchor.json` + `BASE_SEPOLIA_RPC_URL` + `MINTER_PRIVATE_KEY`; with the RPC alone, verification still works (read-only chain).
- **API** (`routes/anchors.ts`):
  - `GET /me/stamps/:id/proof` (own stamps only, otherwise 404): status `not_yet | pending | submitted | confirmed | failed | not_included`, date/dayId, root, Basescan link, leaf fields, leaf hash, and proof. `not_included` is a stamp made after its day was anchored early (dev only).
  - `POST /me/stamps/:id/verify` (JSON, rate-limited per user by `ANCHOR_VERIFY_RATE_LIMIT_*`): calls the contract `verify` and returns `{verified, onchainRoot}`. Errors: 409 `NOT_ANCHORED`, 503 `ANCHOR_UNAVAILABLE`, 502 `CHAIN_UNAVAILABLE`.
  - `GET /admin/anchors?cursor=<dayId>` (admin): newest day first.
- **Frontend:** the passport place sheet shows a "블록체인 증명" section per stamp (`components/passport/StampProof.tsx`, loaded on open): the waiting message, or the date, root, "고정 기록 보기" (Basescan), and "검증하기" → "온체인 검증 통과 ✓", plus "자세히 보기" with leaf values, leaf hash, proof, and root. `/admin/anchors` lists days with status, stamp count, root, and transaction link; the account menu has "도장 고정 기록" for admins.
- **Tests:** `backend/test/anchor.test.ts` (fake chain): same data → same root, order-independent root, leaf hash equals the contract encoding, JS proofs reduce to the root by the contract rule, leaves unchanged when verify status/footprint/memo/share change, no nickname/coordinates in leaves, 00:10 cutoff, empty days skipped, idempotency, catch-up order, `AlreadyAnchored` same/different root, network retries, reconcile of a lost submission, proof/verify API permissions, `not_included`, and the admin list.

## v3 so far (review batch A, 2026-10-16: badges, shop location, welcome footprints)

- **Badges** (`backend/data/badges.json`, `services/badges.ts`; rules table in design §3 "배지"): 시·도 tiers 첫발/탐험가/마스터 (master also needs 1/3 S·A from `place-grades.json`), 시·군·구 마스터 (city level, cities with ≥ 5 visible attractions), 전국 일주. Names live in the config file.
  - Denominator and progress count only visible attractions (`regionStats`, `sigunguStats`); festival stamps are a bonus count; hidden-place stamps don't count and `PassportPlace.hidden` marks them.
  - `awardBadges` runs only inside the check-in transaction (after the stamp and ledger writes) and returns `newBadges`; `GET /me/passport` only reads (`getBadgeProgress`). `npm run badges:backfill` (`backfillBadges`, idempotent, per-user lock) re-judges existing stamps; run it after changing rules or curation.
  - `user_badges` (`kind region|sigungu|nationwide`, `region_code`/`sigungu_code` `''` when not used, tier `starter|explorer|master|complete`, `rule_version`) is never deleted.
  - Coupon SPECIAL `region_master` = a stored region master badge (`masteredRegionCodes`). `REGION_MASTER_COUNT` is gone.
  - Tests inject small rules via `deps.badgeRules` (`test/helpers/badges.ts`); `test/badges.test.ts`.
- **Welcome footprints:** `WELCOME_FOOTPRINTS` (default 2, 0 = off) on a user's first stamp, inside the check-in transaction: ledger `kind=welcome`, `grant_key="welcome:<userId>"` (unique). Not part of the daily cap; the response has `welcome`. Test helpers default it to 0.
- **Shop location:** `merchants.lat/lng` from the Kakao Local address API at apply time (`services/geocode.ts`, `KAKAO_REST_API_KEY`, injected as `deps.geocode`; `b_code` prefix → region code). On failure only the address text is stored. Shop, coupon box, swap options, and the QR sheet show address, phone (`tel:`), and a Kakao Map link (`utils/merchant.ts` `kakaoMapUrl`, `components/coupons/MerchantInfo.tsx`).
- **Copy:** user screens and API errors no longer mention backend/env names (`DATABASE_URL` etc.); those stay in the startup log.
- **Logout:** `queryClient.clear()` then refetch only the session. **First visit:** `components/map/WelcomeSheet.tsx` (logged out, once, `localStorage` `logtrip_intro_seen` in try/catch).

## What is left of v2

- **Data:** the v2 endpoints `GET /locations`, `/v2/regions`, and `/partners` are removed. `backend/data/locations.json`, `regions.json`, and `partners.json` (and `src/data.ts` `loadData`) remain only for scripts: `npm run link:legacy` and `sync:tourapi` (`places.legacy_location_id`), `verify:locations`, `test/data.test.ts`, and the contracts v2 register script. To be removed in step 7.
- **Removed in 3a:**
  - Backend: `/verify-visit`, `/upload`, `/benefits/*`, `services/signer.ts`, `chain.ts`, `benefits.ts`, and the shared/TravelLog.json read in `config.ts`.
  - Frontend: wagmi, viem, the contract config, MetaMask buttons, `useMyVisits`, `visitLogs`, `useLocations`, and `useLegacyRegions`.
- **Map mechanics kept from v2:** `MarkerClusterer` (SDK loaded with `libraries=clusterer`, `minLevel` = `LABEL_MAX_LEVEL + 1`), label overlays de-overlapped per `idle` (`utils/mapLabels.ts`, `LABEL_MAX_LEVEL` 7), fits (`utils/mapFit.ts`), and the three-snap `SpotSheet`. Demo location only with `NEXT_PUBLIC_DEMO_MODE=true` (`config/demo.ts`; the saved coordinates now carry `placeId`).
- **Shared metadata:** `shared/TravelLog.json` is now read only by contracts scripts. Use the same single-source pattern (address, deploy block, chain id, ABI in `shared/`) for `LogTripCoupon` / `StampAnchor` (both deployed: `shared/LogTripCoupon.json`, `shared/StampAnchor.json`).
- **Env loading:** the backend reads `backend/.env`, then the repo-root `.env`. Tests bypass env with `createApp(customConfig)`.
