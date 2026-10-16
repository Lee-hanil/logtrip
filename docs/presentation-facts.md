# LogTrip 발표용 팩트 시트

기준일 2026-10-16. 코드, git 기록, `shared/*.json`, 로컬 dev DB(`logtrip_dev`), 그리고 이날 직접 실행한 테스트와 가스 측정 결과만 적었습니다.

- git 커밋은 45개이고 마지막 커밋은 `e81b95a`(2026-10-14)입니다.
- 이 문서의 코드 수치(테스트 개수, API, 스키마, 설정값, 코드 규모)는 **커밋 전 작업 트리** 기준입니다. 여기에는 2026-10-16의 점검 반영 묶음 A(배지, 가게 위치, 환영 발자국 등)와 개발용 스크립트가 들어 있습니다.

---

## 1. 개발 일정 (git log)

| 단계 | 기간 | 커밋 | 요약 |
| --- | --- | ---: | --- |
| v1 | 2026-10-01 ~ 10-11 | 24 | Ethereum Sepolia `TravelLog`, 서명 검증 체크인, MetaMask, Pinata 사진, 전국 명소 44곳 JSON, 스티커북 디자인 |
| v2 | 2026-10-11 ~ 10-13 | 8 | `TravelLog` v2(공유 여부, 온체인 지역 마스터, 커스텀 에러, Pausable) 배포와 앱 전환, 발표 자료, v2 README(태그 `v2.0`) |
| v3 | 2026-10-13 ~ 10-14 | 13 | DB 도장·발자국, 카카오·구글 로그인과 서버 지갑, 사진 자동 판정, ERC-1155 쿠폰, 대표 명소 선별, StampAnchor |
| v3 점검 반영 | 2026-10-16 | 커밋 전 | 단계형 배지, 쿠폰에 가게 위치, 환영 발자국, 개발용 정리·시연 스크립트 |

v1이라는 이름은 커밋 메시지에는 없고 README의 "v1 배포 기록"에서 왔습니다. v2의 시작은 커밋 `a6ac876 feat(contracts): v2 …`입니다.

### 날짜별 주요 커밋

| 날짜 | 단계 | 주요 커밋 |
| --- | --- | --- |
| 10-01 | v1 | 프로젝트·Hardhat 초기화, `TravelLog.sol` 서명 검증 `recordVisit` |
| 10-02 | v1 | Sepolia 배포, GPS 검증 백엔드, 지도와 지갑 연결, 체크인 서명 흐름, Pinata 사진 업로드 |
| 10-06 | v1 | 제휴 혜택 확인, 전국 명소·지역 데이터, 클러스터 지도, 지역 여권·마스터, 스티커북 디자인 시스템, 전체 화면 지도와 바텀 시트 |
| 10-11 | v1 → v2 | 시작 점검, RPC 대체, 사진 선택 사항 / `TravelLog` v2, 단일 설정 소스, v2 배포·명소 등록, 앱 v2 전환 |
| 10-12 | v2 | 발표 자료(pptx)와 생성기 |
| 10-13 | v2 → v3 | v2 최종 README(`v2.0`) / v3 설계, 1단계 DB·TourAPI·지도, 로그인·역할·서버 지갑, 서버 도장·발자국, 사진 자동 판정, `LogTripCoupon` Base Sepolia 배포, 전국 수집과 대표 명소 기준, 쿠폰 5a(받기)·5b(바꾸기·QR 사용) |
| 10-14 | v3 | 장르 필터·시·군·구 칩, 대표 명소 1,807곳 선별, 6단계 `StampAnchor` 배포와 증명 확인 |

---

## 2. 기술 스택 (설치된 버전)

### frontend (Next.js)
| 패키지 | 버전 | 용도 |
| --- | --- | --- |
| next | 14.2.35 | App Router 웹 앱 |
| react / react-dom | 18.3.1 | UI |
| @tanstack/react-query | 5.104.0 | 서버 상태(세션, 여권, 쿠폰) 캐시 |
| tailwindcss | 3.4.19 | 디자인 토큰과 스타일 |
| lucide-react | 0.468.0 | 아이콘 |
| qrcode | 1.5.4 | 쿠폰 사용 QR 생성 |
| jsqr | 1.4.0 | 가게 화면 QR 스캔(BarcodeDetector가 없을 때) |
| clsx / tailwind-merge | 2.1.1 / 2.6.1 | 클래스 조합 |
| typescript | 5.9.3 | 타입 |
| 카카오맵 JS SDK | (npm 아님) | `layout.tsx`에서 `libraries=clusterer`로 로드 |

### backend (Express + PostgreSQL)
| 패키지 | 버전 | 용도 |
| --- | --- | --- |
| express | 4.22.3 | API 서버(포트 4000) |
| @prisma/client · prisma · @prisma/adapter-pg | 7.10.0 | ORM, 마이그레이션, pg 어댑터 |
| PostgreSQL | 16.15 (Homebrew) | DB (`logtrip_dev`, `logtrip_test`) |
| openid-client | 6.8.8 | 카카오·구글 OIDC 로그인(PKCE) |
| viem | 2.57.2 | Base Sepolia 트랜잭션·조회, 서버 지갑 생성 |
| @openzeppelin/merkle-tree | 1.0.8 | 하루 도장 머클 트리 |
| @huggingface/transformers | 4.3.0 | CLIP(`Xenova/clip-vit-base-patch32`, q8) 사진 유사도·화면 의심 점수 |
| sharp | 0.35.5 | 사진 재인코딩(EXIF 제거), dHash |
| pinata | 2.5.6 | IPFS 사진 업로드 |
| multer | 2.4.0 | 체크인 사진 multipart |
| express-rate-limit | 7.5.1 | 요청 제한 |
| cookie-parser / cors / dotenv | 1.4.7 / 2.8.6 / 16.6.1 | 세션 쿠키, CORS, 환경변수 |
| supertest · tsx | 7.3.0 · 4.23.15 | API 테스트, TS 실행 |
| typescript | 5.9.3 | 타입 |

### contracts (Hardhat 3)
| 패키지 | 버전 | 용도 |
| --- | --- | --- |
| hardhat | 3.18.0 | 컴파일·테스트·배포 (Solidity 0.8.34) |
| @nomicfoundation/hardhat-toolbox-viem | 5.0.7 | viem 기반 테스트(node:test) |
| @nomicfoundation/hardhat-ignition | 3.1.8 | 배포 모듈 |
| @openzeppelin/contracts | 5.6.1 | ERC1155, AccessControl, Pausable, MerkleProof |
| @openzeppelin/merkle-tree | 1.0.8 | 테스트용 증명 생성 |
| viem | 2.57.2 | 스크립트·테스트 |
| forge-std | 1.16.2 | (devDependency) |
| typescript | 6.0.3 | 타입 |

---

## 3. DB 구성 (`backend/prisma/schema.prisma`)

모델 19개, 마이그레이션 13개(커밋됨) + 2개(커밋 전).

| 모델 (테이블) | 핵심 칸 | 관계 |
| --- | --- | --- |
| User (`users`) | provider, providerUserId, nickname, role(traveler/merchant/admin), walletAddress, encryptedKey | 세션·도장·원장·가게·쿠폰·배지 |
| Session (`sessions`) | tokenHash(SHA-256), expiresAt | → User |
| Region (`regions`) | code(TourAPI 시·도), shortName, sortOrder, center | 장소·가게·시·군·구 |
| Sigungu (`sigungus`) | (regionCode, code), name, parentCode(구 → 시) | → Region |
| Place (`places`) | tourapiId, type(attraction/festival), lat/lng, regionCode, sigunguCode, imageUrl, radiusMeter, eventStart/End, lclsSystm1~3, hidden, hiddenReason, genre | → Region; 도장·임베딩·재촬영 |
| Stamp (`stamps`) | userId, placeId, kstDate, distanceMeter, photoCid, imageHash, imageDhash, verifyStatus/Reason, similarity, screenScore, footprintStatus/Reason, memo, shared | → User, Place; 원장 1:1 |
| UserBadge (`user_badges`) | kind(region/sigungu/nationwide), regionCode, sigunguCode, tier, earnedAt, ruleVersion | → User |
| PlaceEmbedding (`place_embeddings`) | imageUrl, model, embedding(Float[]) | → Place 1:1 |
| PhotoRetake (`photo_retakes`) | (userId, placeId, kstDate), count | → User, Place |
| FootprintLedger (`footprint_ledger`) | kind(earn/spend/dev_grant/welcome), amount, stampId(unique), couponOpId(unique), grantKey(unique) | → User, Stamp, CouponOp. append-only 트리거 |
| Merchant (`merchants`) | ownerId, name, category, address, phone, regionCode, lat/lng, status | → User, Region, Place; 캠페인 |
| Campaign (`campaigns`) | merchantId, tier, footprintCost, condition, totalSupply, remaining, startsAt/endsAt/redeemEndsAt, status, tokenId, chainStatus | → Merchant; 작업·이벤트·쿠폰 |
| CouponOp (`coupon_ops`) | kind(claim/swap/redeem), status, idempotencyKey, opId, campaignId, couponId, footprintCost, attempts, txHash | → User, Campaign |
| CouponEvent (`coupon_events`) | kind, couponOpId, txHash | → User, Campaign, CouponOp |
| Coupon (`coupons`) | userId, campaignId, issueOpId, status, lockOpId, redeemedAt, txHash | → User, Campaign, CouponOp |
| RedeemToken (`redeem_tokens`) | couponId, tokenHash, expiresAt, usedAt, revokedAt, usedByMerchantId | → Coupon |
| Anchor (`anchors`) | date, dayId, merkleRoot, leafCount, tree, status, txHash, attempts | (도장 날짜와 dayId로 연결, FK 없음) |
| SyncRun (`sync_runs`) | kind, contentTypeId, regionCode, nextPage, upserted, skipped, hidden, status | (TourAPI 수집 이어하기) |

```mermaid
erDiagram
  User ||--o{ Session : has
  User ||--o{ Stamp : stamps
  User ||--o{ FootprintLedger : ledger
  User ||--o{ UserBadge : badges
  User ||--o{ PhotoRetake : retakes
  User ||--o| Merchant : owns
  User ||--o{ CouponOp : requests
  User ||--o{ Coupon : holds
  User ||--o{ CouponEvent : events
  Region ||--o{ Place : contains
  Region ||--o{ Sigungu : contains
  Region ||--o{ Merchant : located
  Place ||--o{ Stamp : stamped_at
  Place ||--o| PlaceEmbedding : reference
  Place ||--o{ PhotoRetake : retakes
  Place ||--o{ Merchant : near
  Stamp ||--o| FootprintLedger : earns
  Merchant ||--o{ Campaign : runs
  Campaign ||--o{ CouponOp : ops
  Campaign ||--o{ Coupon : issues
  Campaign ||--o{ CouponEvent : events
  CouponOp ||--o| FootprintLedger : spends
  CouponOp ||--o| CouponEvent : confirms
  CouponOp ||--o| Coupon : issues
  Coupon ||--o{ RedeemToken : qr

  User { int id string provider string role string walletAddress }
  Place { int id string tourapiId string type string regionCode bool hidden string genre }
  Stamp { int id date kstDate string photoCid string verifyStatus string footprintStatus }
  FootprintLedger { int id string kind int amount }
  UserBadge { string kind string regionCode string tier int ruleVersion }
  Campaign { int id string tier int footprintCost int remaining decimal tokenId }
  CouponOp { int id string kind string status string idempotencyKey string txHash }
  Coupon { int id string status }
  Anchor { int dayId string merkleRoot int leafCount string status string txHash }
  SyncRun { int id string kind int nextPage string status }
```

---

## 4. API (Express 라우트)

메서드와 경로 조합은 **41개**입니다. v2 잔여 3개(`GET /locations`, `/v2/regions`, `/partners`)는 프론트가 쓰지 않아 2026-10-16에 지웠습니다.

| 영역 | 개수 | 대표 경로 |
| --- | ---: | --- |
| 인증 | 5 | `GET /auth/:provider/start`, `GET /auth/:provider/callback`, `GET /auth/me`, `POST /auth/logout` |
| 장소 | 4 | `GET /places?bbox=`, `GET /places/counts`, `GET /places/:id`, `GET /regions` |
| 도장·여권 | 6 | `POST /check-ins`, `GET /me/passport`, `GET /me/stamps`, `GET /me/footprints`, `PATCH /stamps/:id`, `GET /places/:id/feed` |
| 쿠폰 | 8 | `GET /coupons/shop`, `POST /coupons/claim`, `POST /coupons/:id/swap`, `POST /coupons/:id/redeem-token`, `GET /me/coupons` |
| 가게 | 6 | `POST /merchants/apply`, `POST /merchant/campaigns`, `POST /merchant/redeem`, `GET /merchant/redemptions` |
| 운영자 | 10 | `POST /admin/merchants/:id/approve`, `POST /admin/campaigns/:id/approve`, `GET /admin/verifications`, `POST /admin/redemptions/:opId/retry`, `GET /admin/anchors` |
| 증명 | 2 | `GET /me/stamps/:id/proof`, `POST /me/stamps/:id/verify` |

---

## 5. 스마트 컨트랙트

### 배포 (`shared/*.json`)
| 컨트랙트 | 네트워크 | 주소 | 배포 블록 |
| --- | --- | --- | --- |
| LogTripCoupon (ERC-1155) | Base Sepolia (84532) | [`0x0280b3e1BE94691F823534d0c16dF838765E4014`](https://sepolia.basescan.org/address/0x0280b3e1BE94691F823534d0c16dF838765E4014) | 48058539 |
| StampAnchor | Base Sepolia (84532) | [`0xAf41C973641aBe911b2A558183371916c43bC11f`](https://sepolia.basescan.org/address/0xAf41C973641aBe911b2A558183371916c43bC11f) | 48095671 |
| TravelLog v2 (비교용) | Ethereum Sepolia (11155111) | [`0xD49e92b74c52E7B1eA5E1eB298a5a6E618b80609`](https://sepolia.etherscan.io/address/0xD49e92b74c52E7B1eA5E1eB298a5a6E618b80609) | 11892336 |
| TravelLog v1 (README 기록) | Ethereum Sepolia | `0x5cc7312f0a38422A93240D35f31b200066b92771` | |

역할 지갑(공개 주소, `shared/*.json`의 roles):
- ADMIN `0x6343d1ef7df1CE7B4b13D647d4397f78ccC4E71C`
- MINTER(= StampAnchor의 ANCHOR_ROLE) `0x2D68A6d0B6bD7C587e7BbB302f9a6a72A04308d2`
- REDEEMER `0x63CfB2b5A491255B8D8b059817044D52cB223416`

dev DB의 `anchors`에는 confirmed 고정 기록이 4일분 있습니다(dayId 20261012~20261015). 예: 20261013의 트랜잭션은 [`0x17a6e25f…a335`](https://sepolia.basescan.org/tx/0x17a6e25f975c76cef9c0cebf9937026619de46a3a987c59b17dd64bc0a92a335)입니다.

### LogTripCoupon (`contracts/contracts/LogTripCoupon.sol`)
- **상속:** ERC1155, AccessControl, Pausable. 토큰 ID 하나가 캠페인 하나입니다.
- **역할:**
  - `DEFAULT_ADMIN_ROLE`(ADMIN): 역할 관리, `pause`/`unpause`, `setURI`.
  - `CAMPAIGN_ROLE`·`MINTER_ROLE`(MINTER): 캠페인 생성·수정, `issue`·`swap`.
  - `REDEEMER_ROLE`(REDEEMER): `redeem`.
- **함수:**
  - `createCampaign(campaignId, merchantId, tier, maxSupply, startsAt, endsAt, redeemEndsAt)`
  - `updateCampaign(campaignId, maxSupply, startsAt, endsAt, redeemEndsAt, active)`
  - `remaining(campaignId)` (view)
  - `issue(to, campaignId, claimId)`
  - `swap(user, fromCampaignId, toCampaignId, swapId)`
  - `redeem(user, campaignId, redeemId)`
  - `pause()`, `unpause()`, `setURI(newUri)`
  - 공개 조회: `campaigns(id)`, `isOperationUsed(opId)`, `MAX_TIER`(3)
  - `setApprovalForAll`과 사용자 간 전송은 항상 revert합니다.
- **이벤트:** `CampaignCreated`, `CampaignUpdated`, `CouponIssued`, `CouponSwapped`, `CouponRedeemed`, `BaseURIUpdated` (+ ERC1155·AccessControl·Pausable 표준 이벤트)
- **에러:** `InvalidAddress`, `InvalidCampaignId`, `InvalidTier`, `InvalidPeriod`, `InvalidSupply`, `CampaignExists`, `CampaignNotFound`, `CampaignInactive`, `CampaignNotStarted`, `CampaignExpired`, `RedeemPeriodEnded`, `SoldOut`, `OperationAlreadyUsed`, `SameCampaign`, `TierMismatch`, `NoCoupon`, `TransferNotAllowed`, `ApprovalNotAllowed`

### StampAnchor (`contracts/contracts/StampAnchor.sol`)
- **상속:** AccessControl. `DEFAULT_ADMIN_ROLE`(ADMIN)과 `ANCHOR_ROLE`(MINTER 지갑)이 있습니다.
- **함수:**
  - `anchor(uint32 dayId, bytes32 root, uint32 leafCount)` (dayId = KST `YYYYMMDD`)
  - `verify(dayId, leaf, proof)` (view, OZ `MerkleProof`)
  - `roots(dayId)` → `(root, leafCount, anchoredAt)`
- **이벤트:** `Anchored(dayId, root, leafCount, timestamp)`
- **에러:** `AlreadyAnchored`, `EmptyRoot`, `EmptyDay`, `InvalidDayId`, `InvalidAddress`

### 가스 (2026-10-16 로컬 측정, `gasUsed`)
`npm run gas:coupon` / `npm run gas:anchor`(production 컴파일 프로필)

| LogTripCoupon | gas |
| --- | ---: |
| 배포 (역할 4개 부여) | 2,432,446 |
| createCampaign | 98,178 |
| updateCampaign | 35,911 |
| issue (그 캠페인 첫 보유) | 86,282 |
| issue (이미 보유) | 69,158 |
| swap | 102,200 |
| redeem | 65,700 |
| redeem (마지막 1개) | 65,712 |
| pause / unpause | 47,048 / 25,102 |
| setURI | 33,813 |

| StampAnchor | gas |
| --- | ---: |
| 배포 (역할 2개 부여) | 614,500 |
| anchor (잎 1개 / 100개 / 10,000개) | 71,872 / 71,872 / 71,884 |
| verify view (증명 0 / 7 / 14개, eth_call 참고값) | 24,936 / 32,510 / 41,440 |

비교용으로 TravelLog v2 `recordVisit`을 `npx hardhat run scripts/measure-gas.ts`(기본 프로필, 한 줄 기록 20자, 59자 CID)로 측정했습니다.

| 경우 | 사진 있음 | 사진 없음 |
| --- | ---: | ---: |
| 첫 방문 | 271,715 | 205,887 |
| 두 번째 방문(다른 명소) | 237,503 | 171,675 |
| 같은 명소 재방문 | 232,281 | 166,453 |
| 지역을 완성하는 방문 | 239,035 | 173,231 |

- README §10에 기록된 v2 값과는 최대 24 gas 차이가 납니다(예: 237,515, 166,441, 239,059).
- v1 값(첫 방문 사진 있음 285,870 등)은 README §10에만 있습니다. v1 측정 스크립트는 커밋 `94edeb1`의 `docs/ppt/`에 있고, 이번에 다시 측정하지는 않았습니다.
- v3에서는 도장 하나마다 트랜잭션을 보내지 않고 하루 한 번 `anchor`(약 71,900 gas)만 보냅니다. 이 값은 도장 수와 상관없습니다.

---

## 6. 데이터 (dev DB, 2026-10-16 조회, 마지막 TourAPI 수집 2026-10-13)

| 항목 | 수 |
| --- | ---: |
| 수집한 장소 전체 | 14,757 |
| 관광지(contentTypeId 12) | 11,636 |
| 문화시설(14) | 2,609 |
| 축제(15) | 512 |
| 지도에 보이는 대표 관광지·문화시설 | 1,807 |
| 그중 필수 명소 (`featured-places.json`, 전부 보임) | 206 |
| 숨김: 대표 분류 아님 (`not_featured`) | 9,974 |
| 숨김: 선별에서 빠짐 (`not_curated`) | 2,423 |
| 숨김: 대표 이미지 없음 (`no_image`) | 41 |
| 축제 중 지금 지도 대상 (끝나지 않았고 30일 안에 시작) | 198 |
| 축제 중 오늘 진행 중 | 107 |
| 시·군·구 | 269 |
| 등급 파일 (`place-grades.json`) | 4,230곳 (S 138, A 538, B 1,126, C 2,428) |

### 시·도별
| 시·도 | 수집 관광지·문화시설 | 보이는 대표 명소 | 축제 전체 | 축제 지도 대상 |
| --- | ---: | ---: | ---: | ---: |
| 서울 | 1,306 | 171 | 109 | 43 |
| 인천 | 517 | 99 | 16 | 7 |
| 경기 | 1,797 | 259 | 75 | 29 |
| 강원 | 1,374 | 154 | 43 | 6 |
| 충북 | 805 | 64 | 12 | 5 |
| 충남 | 953 | 98 | 27 | 8 |
| 대전 | 174 | 30 | 13 | 5 |
| 세종 | 59 | 16 | 3 | 1 |
| 전북 | 1,088 | 78 | 31 | 9 |
| 전남광주 | 1,641 | 218 | 35 | 21 |
| 경북 | 1,414 | 173 | 43 | 17 |
| 대구 | 390 | 44 | 10 | 4 |
| 울산 | 221 | 35 | 9 | 4 |
| 부산 | 430 | 69 | 44 | 18 |
| 경남 | 1,450 | 176 | 27 | 11 |
| 제주 | 626 | 123 | 15 | 10 |

### 장르별 (보이는 대표 명소 1,807곳 + 축제, 이름은 `frontend/src/theme/genres.ts`)
| 장르 | 수 |
| --- | ---: |
| 자연·공원 (nature) | 657 |
| 역사·문화유산 (heritage) | 337 |
| 랜드마크·거리 (landmark) | 327 |
| 전시·공연 (exhibition) | 295 |
| 체험·테마 (experience) | 191 |
| 축제 (festival) | 512 |

---

## 7. 테스트 (2026-10-16 실행, 전부 통과)

- **contracts:** 49개 (`npx hardhat test`, node:test + viem)
- **backend:** 205개 (`npm test`, 55개 묶음, supertest + logtrip_test DB)
- **frontend:** 테스트 없음 (`tsc`와 `next build`로 확인)

| contracts | 개수 |
| --- | ---: |
| TravelLog (v2) | 20 |
| LogTripCoupon | 20 |
| StampAnchor | 9 |

| backend 영역 | 파일 | 개수 |
| --- | --- | ---: |
| 로그인·지갑 | auth 18, wallet 4 | 22 |
| 장소·수집·선별 | places 21, placeSync 22, curation 13, genres 10, data 9, api 1 | 76 |
| 도장·사진 판정 | checkin 23, photoCheck 16 | 39 |
| 배지·환영 발자국·가게 좌표 | badges 12 | 12 |
| 쿠폰 | coupons 22, couponUse 15 | 37 |
| 도장 증명 | anchor 14 | 14 |
| 개발용 스크립트 | devTools 5 | 5 |

---

## 8. 주요 설정값 (코드 기본값)

| 항목 | 값 | 위치 |
| --- | --- | --- |
| 하루 발자국 상한 | 6개 (KST 하루, 인증 시점 기준) | `checkin.ts` `DAILY_FOOTPRINT_LIMIT` |
| 첫 도장 환영 발자국 | +2 (한 사람당 한 번) | `WELCOME_FOOTPRINTS` |
| 쿠폰 등급별 발자국 | LIGHT 3, MEAL 6, STAY 10, SPECIAL은 캠페인별 + 지역 마스터 조건 | `COUPON_COST_*` |
| 인증 반경 | 관광지 200m, 축제 500m | `places.ts` `DEFAULT_RADIUS_METER` |
| 사진 유사도 통과 | CLIP 코사인 0.7 이상 | `PHOTO_SIMILARITY_MIN` |
| 화면 재촬영 의심 | 0.6 이상이면 재촬영 권유 | `PHOTO_SCREEN_SUSPECT_MIN` |
| 사진 분석 시간 제한 | 8초 | `PHOTO_ANALYSIS_TIMEOUT_MS` |
| 재촬영 권유 | 같은 사용자·장소·날짜 최대 2번 | `PHOTO_RETAKE_MAX` |
| 분석 실패 자동 재검사 | 5분 간격, 최대 5번 | `PHOTO_RECHECK_*` |
| 근접 중복 사진 | dHash 해밍 거리 5 이하 | `photo.ts` |
| 사진 크기 | 5MB, jpeg·png·webp | `ipfs.ts` |
| QR 유효 시간 | 60초 (일회용) | `REDEEM_TOKEN_TTL_MS` |
| 쿠폰 소각 재시도 | 최대 10번 | `couponRedeem.ts` |
| 하루 고정 시각 | KST 00:00 + 10분에 전날 고정 | `ANCHOR_DELAY_MS` |
| 지도 한 번에 장소 | 최대 300곳 | `places.ts` `MAX_PLACES` |
| 체크인 요청 제한 | 10분에 10회 (사용자별) | `CHECKIN_RATE_LIMIT_*` |
| 로그인 세션 | 30일 | `auth.ts` |

### 배지 기준 (`backend/data/badges.json`, 보이는 관광지 기준)
| 배지 | 기준 |
| --- | --- |
| 시·도 첫발 | 5% (3~5곳) |
| 시·도 탐험가 | 20% (8~20곳) |
| 시·도 마스터 | 40% (15~40곳), 그중 1/3 이상 S·A 등급 |
| 시·군·구 마스터 | 관광지 5곳 이상인 시만, 60% (3~8곳) |
| 전국 일주 | 마스터 2개 또는 탐험가 이상 5개 |

예를 들어 서울(171곳, S·A 77곳)은 첫발 5곳, 탐험가 20곳, 마스터 40곳(S·A 14곳)이고, 세종(16곳, S·A 4곳)은 3곳, 8곳, 15곳(S·A 4곳)입니다(`test/badges.test.ts`에서 확인).

---

## 9. 코드 규모 (작업 트리, 생성 코드·node_modules 제외)

| 영역 | 파일 | 줄 |
| --- | ---: | ---: |
| backend `src/routes` | 9 | 1,694 |
| backend `src/services` | 31 | 5,403 |
| backend `src` 그 밖 (app, config, middleware, utils 등) | 9 | 758 |
| backend `test` | 19 | 4,680 |
| backend `scripts` | 13 | 977 |
| backend `prisma` (schema + migration SQL) | 16 | 1,224 |
| backend `data` (JSON 설정·데이터) | 11 | 31,379 |
| frontend `src/app` (페이지) | 19 | 4,151 |
| frontend `src/components` | 25 | 2,208 |
| frontend `src` 그 밖 (hooks, utils, theme, types, config) | 23 | 1,810 |
| contracts `contracts` (.sol 3개) | 3 | 703 |
| contracts `test` | 3 | 1,323 |
| contracts `scripts` | 17 | 1,130 |
| contracts `ignition/modules` | 3 | 41 |

- 앱 코드(백엔드 src + 프론트 src + .sol)는 약 16,700줄입니다.
- 테스트 코드는 약 6,000줄입니다.
- `backend/data`의 대부분은 명소 등급(`place-grades.json`) 같은 데이터 파일입니다.
