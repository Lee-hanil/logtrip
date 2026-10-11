# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

LogTrip: GPS-verified, on-chain travel log (Sepolia) with a passport/stamp UI and a feed that anyone can view, where posts can only be left through check-ins that passed GPS verification. Three independent npm packages (`contracts/`, `backend/`, `frontend/`) with no root workspace; run `npm install` and commands inside each directory. Most docs, comments, and UI strings are in Korean.

## Project rules (from `.agent/rules/logtrip.md`)

- Never use NFTs / ERC-721 / SBTs. Visits are stored directly in `TravelLog.sol` as a `Visit` struct in `mapping(address => Visit[])`.
- `recordVisit()` must only record after verifying a backend-issued signature.
- Every new contract function needs Hardhat tests alongside it.
- Never read or print `.env` / `.env.local` files by any means, including terminal commands like `cat` (Read is also denied via `.claude/settings.json`). Keys never go in code; read them only through `process.env`. Deployer key and RPC URL live in the Hardhat keystore.
- Before changing the contract or the backend signing logic, tell the user first.
- Implement one feature at a time. When done, summarize what changed and how to verify it.

## Design rules

Concept: "regional color sticker book" for people in their 20s. Light, crisp, app-like; not a government document.

- **Stickers:** stamps and badges look like stickers: thick white border, slight tilt, short shadow (`.sticker` in `globals.css`, tilt via `--tilt`).
- **Tokens** (`tailwind.config.ts`): ink navy `ink #14193A` (text, primary buttons), `bg #F5F6FA`, `card #FFFFFF`, `line #E3E6EF` (thin borders), `muted #6B7088`, electric blue `point #3D5AFE`, lemon `lemon #FFE14D` (badges and highlights only).
- **Region colors:** each region has its own color, used the same way in chips, map markers, progress, and badges. The mapping lives only in `frontend/src/theme/regions.ts` (`getRegionColor(name)` returns `{fill, tint, on}`). Unknown or missing regions get `DEFAULT_REGION_COLOR`. Region order and names come from `GET /regions`; never hardcode them elsewhere.
- **Font:** Pretendard only, with weights 400/600/800 for hierarchy. No Black Han Sans, IBM Plex Mono, or Noto Sans KR. Use `tabular-nums` for numbers.
- **Radius hierarchy:** large sheet `rounded-sheet` 28px, card `rounded-card` 20px, button `rounded-btn` 16px, chip `rounded-full`. Don't give every element the same radius or the same grey shadow. Keep shadows very faint (`shadow-sheet`, `shadow-sticker`, `shadow-float`) and separate things with thin `border-line` borders instead.
- **Don't use:** page numbers like "PAGE 01", lat/lng headers, English all-caps labels, meta text joined with dots, buttons with arrows (→), or government terms like "출입국/사증/색인". Use only "여권", "도장", "뱃지".
- **App structure:** no top nav. `components/shell/`: `TopBar` (logo + wallet chip), `NetworkBanner` (small banner for the wrong network), `BottomTabBar` (지도 / 내 여권 / 혜택; docked on mobile, floating pill on desktop), `PageContainer` (centered, max 720px). The map page uses the full width; every other page wraps its content in `PageContainer`. `<main>` reserves bottom padding for the tab bar.
- **Motion:** only three deliberate motions: the bottom sheet spring (`.sheet-spring` transition, followed by `.sheet-follow` on the map controls), the stamp slam (`animate-stamp-slam`), and the passport cover opening (`animate-cover-open`). All are off under `prefers-reduced-motion`.
- **Copy:** short, friendly 해요체. Error messages don't apologize; they state the cause and how to fix it. Empty states tell the user what to do next.
- **Stickers in code:** `PassportStamp` draws the round stamp. Its ink is picked per visit from ink navy, electric blue, or the region color. `onPhoto` puts it on a white disc for use over photos, and `slamAnimation` plays the check-in slam. `StampSticker` is one passport sticker per location, with a "×N" lemon badge for repeat visits. `MasterBadge` / `NationwideBadge` are lemon stickers with a static shine. `BottomSheet` is the modal sheet, using the same spring.

## Commands

### contracts/ (Hardhat 3 + viem, Solidity 0.8.34)
```bash
npx hardhat compile
npx hardhat test                                  # all tests (node:test + viem)
npx hardhat test nodejs test/TravelLog.ts         # single test file
npm run deploy:sepolia                            # Ignition deploy (deployment id sepolia-v2), signer from ignition/parameters.json
npm run register:sepolia                          # registerLocations from backend/data (regionId = regions.json index + 1)
npm run check:sepolia                             # read-only check: signer, owner, paused, region masks
npm run export:shared                             # write address, deployBlock, chainId, signer, ABI to ../shared/ from the Ignition deployment (DEPLOYMENT_ID, default sepolia-v2)
npx hardhat keystore set SEPOLIA_RPC_URL          # also SEPOLIA_PRIVATE_KEY
```
For test writing, `hardhat.config.ts`, or network interaction, use the `hardhat` / `hardhat-toolbox-viem` skills under `contracts/.agents/skills/` (see `contracts/CLAUDE.md`).

`test/BackendIntegration.ts` imports `../../backend/dist/app.js`, so run `npm run build` in `backend/` before running contract tests.

### backend/ (Express, ESM TypeScript, port 4000)
```bash
npm run dev            # tsx watch
npm run build          # tsc -> dist/ (dist/ is committed)
npm test               # node --test via tsx, supertest
node --import tsx --test test/api.test.ts   # single file; add --test-name-pattern="..." for one case
```

### frontend/ (Next.js 14 App Router, wagmi v2, Tailwind)
```bash
npm run dev            # http://localhost:3000 (the only CORS origin the backend allows by default)
npm run build
npm run lint
```
No frontend tests exist.

## Architecture: check-in flow

1. **Locations** live only in `backend/data/locations.json` (nationwide landmarks, `id`, `lat/lng`, `radiusMeter`, `region`). Regions (chip order, center, level) live in `backend/data/regions.json` and are served by `GET /regions`, fetched only through `frontend/src/hooks/useRegions.ts` (key `["regions"]`). On-chain `locationId` is this `id`. The frontend has no fallback copy: the only fetch of `GET {NEXT_PUBLIC_BACKEND_URL}/locations` is `frontend/src/hooks/useLocations.ts` (React Query, key `["locations"]`, shared cache, `retry: 1`), used by `/`, `/check-in/[id]`, `/passport`, and `/feed/[id]`. It passes the response through unchanged, so extra fields such as `region` (optional on `LocationItem`) reach the pages as is. On failure, pages show `components/LocationsStatus.tsx` ("명소 목록을 불러오지 못했어요" + 다시 시도), never a stale list.
   - Visits whose `locationId` is no longer in `/locations` (old test visits) are hidden everywhere and never shown as "unknown". `frontend/src/hooks/useMyVisits.ts` is the only place that turns `getVisits` into screen data. It returns `status`; on `locationsError` nothing is hidden and pages show `LocationsStatus` instead of an empty passport. It also returns `stamps` (one per location, visits newest first), `visitedIds`, `totalVisits`, and `hiddenCount`. Passport and benefits use it. The passport shows the hidden count as one grey line. Feed and check-in for an unknown id show "지금은 없는 명소예요". Benefits hide partners whose location is unknown.
   - Stamp counts, region progress, and master badges count distinct locations; repeat visits only show as "×N" and "총 방문 N번".
   - Home map (`app/page.tsx` + `components/map/`): a full-screen map (between the top bar and tab bar) with everything else floating on top. It opens on all of Korea (Kakao level 12, or 13 when narrower than 640px) with nothing selected and the sheet collapsed. Top: overall progress bar and region chips (`RegionChips`).
   - Markers: text-free sticker pins (`getPinMarker` in `utils/stampMarker.ts`, region color from `theme/regions.ts`) as `kakao.maps.Marker`s grouped by `MarkerClusterer`. The clusterer officially accepts only `Marker`, not `CustomOverlay`, and the SDK must be loaded with `libraries=clusterer` (see `layout.tsx`). Name labels are separate `CustomOverlay`s (never added to the clusterer), shown only at level ≤ `LABEL_MAX_LEVEL` (7, `utils/mapLabels.ts`). On every `idle` they are de-overlapped in screen coordinates (`pickVisibleLabels`; priority: selected > visited > rest). The clusterer's `minLevel` is `LABEL_MAX_LEVEL + 1`, so pins are never clustered while labels show.
   - Region selected: only that region's markers are on the map, unclustered and 1.25× (`REGION_PIN_SCALE`). Other markers are removed, and the switch has no transition. All of that region's labels show at any zoom; overlapping ones are pushed up or down (`placeLabels`, also avoiding pins). The fit (`fitItems` in `utils/mapFit.ts`) picks the closest level ≥ 5 at which every pin and label fits the visible rect (`getVisibleRect`: below the chips + 24px, above the current sheet height + 24px, 24px sides; desktop adds the 96px floating-tab area). It does this from one `containerPointFromCoords` reading, since each level halves the pixel scale. "전체" restores the Korea view and the clusterer.
   - Card swipe or marker tap moves to level 5 with the spot in the middle of the visible rect (`centerOnPoint`). A sheet height change never refits; it only re-centers the selected spot at the current level.
   - Bottom sheet (`SpotSheet`): three drag snaps. Collapsed shows a one-line summary, middle shows horizontal cards, expanded shows a vertical list. Tapping a card opens its detail inside the sheet, with a blue "도장 찍기" button. Cards show the chosen region's locations, or, under 전체, those inside the current map bounds (updated on `idle`, except within 1.5s of a programmatic `panTo`). Swiping cards pans the map; tapping a marker or label scrolls to its card.
   - Mock location ("데모 위치") works only when `NEXT_PUBLIC_DEMO_MODE=true` (`config/demo.ts`, shared by the map and check-in). On the map it sits behind the "데모" chip next to the my-location button. When the flag is off, both pages ignore `?mockLat=` and the stored `logtrip_mock_coords` and use real GPS only.
2. **GPS verification**: frontend `check-in/[id]` sends `{userAddress, locationId, lat, lng}` to `POST /verify-visit`. Backend (`backend/src/app.ts`) computes Haversine distance, returns 403 if outside radius, otherwise returns `{nonce, deadline, signature}` (128-bit random nonce, 5-minute deadline).
3. **Signature format must match on both sides**: `backend/src/services/signer.ts` signs `keccak256(abi.encodePacked(user, locationId, nonce, deadline, chainId, contractAddress))` as an EIP-191 personal message; `TravelLog.recordVisit` rebuilds the same hash with `msg.sender`, `block.chainid`, `address(this)` and recovers via `MessageHashUtils.toEthSignedMessageHash` + `ECDSA.recover`. Changing the field list/order requires updating the signer, the contract, and the `createSignature` helper in `contracts/test/TravelLog.ts`.
4. **On-chain write**: the user's wallet calls `recordVisit(locationId, photoIPFS, memo, nonce, deadline, signature)`. Nonces are per-user (`isNonceUsed[user][nonce]`). The contract does not block repeat visits to the same location.
5. **Reads**: the passport reads `getVisits` through `useMyVisits`; the map uses `hasVisited` per location. The feed (`feed/[id]`) is public (anyone can read it, wallet or not); `hasVisited` only changes the CTA label. A feed post *is* the check-in memo: the only way to add one is a `recordVisit` that passed GPS verification and the backend signature. There is no separate feed-post storage, by decision. The feed scans `VisitRecorded` events with `getLogs` over a separate public RPC (`NEXT_PUBLIC_LOGS_RPC_URL`, default publicnode), starting from `DEPLOYMENT_BLOCK` in `frontend/src/config/contract.ts` (`deployBlock` from `shared/TravelLog.json`, or `NEXT_PUBLIC_DEPLOY_BLOCK` if set), through `useVisitLogs` in `frontend/src/utils/visitLogs.ts`, with a module-level cache per (location, user) filter. The passport's visit sheet uses the same hook with `user` to find transaction hashes, since `getVisits` has none, matching them by timestamp.

## Architecture: partner benefit verification

Visitors claim on-site perks at partner shops by proving a visit. Nothing is burned or transferred; the visit record stays as is. No contract changes are involved.

1. **Partners** live in `backend/data/partners.json` (`id` slug, `name`, `category`, linked `locationId`, `benefit`). `GET /partners` adds `locationName`.
2. `GET /benefits/challenge?address=&partnerId=` issues a one-time message (128-bit hex nonce, 5-minute expiry). Only the latest challenge per (address, partner) is kept.
3. `POST /benefits/verify {address, partnerId, signature}` checks, in order: challenge exists (404 `CHALLENGE_NOT_FOUND`), not used (409 `NONCE_USED`), not expired (410 `EXPIRED`), viem `verifyMessage` (401 `SIGNATURE_MISMATCH`). It then consumes the nonce whatever happens next, then checks the daily limit (429 `DAILY_LIMIT`) and on-chain `hasVisited` via `readContract` (403 `NOT_VISITED`, or 502 `CHAIN_UNAVAILABLE` on RPC failure). On success it returns `{approved: true, code (6 digits), expiresAt (ms, +10 min), partner}`; on failure, `{approved: false, reason, error}`.
4. **Limit:** one approval per wallet per partner per KST calendar day.
5. **State is in memory only** (`backend/src/services/benefits.ts`): challenges, used nonces, and daily redemptions **reset when the server restarts**. This is fine for the demo; use persistent storage for real use.
6. `hasVisited` reads go through `RPC_URL` (default: publicnode Sepolia). Tests inject `hasVisited` and a `now()` clock via `createApp(config, deps)` (see `backend/test/benefits.test.ts`).
7. **Frontend:** `/benefits` lists partners as coupon tickets, with the wallet's visit status from `useMyVisits`. `/benefits/[partnerId]` runs challenge → `useSignMessage` → verify, then shows the ticket screen. The approved ticket is kept in `sessionStorage` until it expires.

The backend signer address (`0xCb94…3a23`) is set at deploy via Ignition parameters and is changeable with the owner-only `setSigner`. `SIGNER_PRIVATE_KEY` in the backend env must match it.

## Shared contract metadata

`shared/TravelLog.json` (deploymentId, address, deployBlock, chainId, signer, ABI) is the single source for deployment values. `contracts/scripts/export-deployment.ts` writes it from the Ignition deployment record (no hardcoded values). It is consumed by:
- frontend: `src/config/contract.ts` reads address, deployBlock and ABI (`NEXT_PUBLIC_CONTRACT_ADDRESS` / `NEXT_PUBLIC_DEPLOY_BLOCK` override only when set, with a console warning)
- backend: `src/config.ts` reads address, chainId and signer (`CONTRACT_ADDRESS` / `CHAIN_ID` override only when set, with a startup warning); it refuses to start if neither is available

After changing the contract ABI: compile, redeploy, register, check, and run `npm run export:shared` only once the frontend matches the new ABI (see `contracts/README.md`).

## Config gotchas

- Backend env loading order: `backend/.env`, then the repo-root `.env`. Tests bypass env by passing overrides to `createApp(customConfig)`.
- Backend `RPC_URL` (Sepolia) is used only for the benefit `hasVisited` check; it falls back to `https://ethereum-sepolia-rpc.publicnode.com`.
- Backend contract address/chainId precedence: `CONTRACT_ADDRESS` / `CHAIN_ID` env (with a startup warning), then `shared/TravelLog.json`. There is no hardcoded fallback.
- Frontend uses only the injected MetaMask connector on Sepolia. The Kakao Maps SDK loads in `layout.tsx` only when `NEXT_PUBLIC_KAKAO_KEY` is set.
- Haversine is duplicated in `backend/src/utils/haversine.ts` (authoritative) and `frontend/src/utils/haversine.ts` (UI distance display only).
- Photo upload: check-in resizes the photo in the browser (long edge 1280px, JPEG 0.8), sends it to backend `POST /upload` (multer, jpeg/png/webp checked by magic bytes, 5MB → 413, own rate limit of 5 per 10 min per IP), which pins it to public IPFS via the `pinata` SDK (`PINATA_JWT`, `PINATA_GATEWAY`) and returns `{cid}`. Only the bare CID goes on-chain. Order is upload → `/verify-visit` → `recordVisit`, because the signature expires in 5 minutes. `frontend/src/utils/ipfs.ts` `getPhotoUrl` builds `https://{NEXT_PUBLIC_PINATA_GATEWAY}/ipfs/{cid}` and returns null for old `ipfs://placeholder` values. Tests inject `uploadToIpfs` via `createApp(config, deps)` (see `backend/test/upload.test.ts`).
