# LogTrip v3 — 지역 색 스티커북 여행 여권

> 명소에 가서 앱 카메라로 찍으면 **도장**이 쌓이고, 사진이 통과하면 **발자국**을 받아 제휴 가게 **쿠폰**으로 바꾸는 여행 앱입니다.

- **도장은 영구 소장.** 도장은 DB에 기록되고 쿠폰을 받아도 사라지지 않습니다. 여권과 배지는 도장으로만 채워집니다.
- **발자국은 쿠폰 재료.** 사진 인증을 통과한 체크인만 발자국 1개를 받고, 발자국을 써서 쿠폰을 받습니다. 잔액은 append-only 원장의 합계입니다.
- **블록체인은 쿠폰과 도장 증명에만.** 돈의 가치가 있는 쿠폰은 ERC-1155(`LogTripCoupon`)로, 도장은 하루 한 번 머클 루트(`StampAnchor`)로만 Base Sepolia에 올립니다. 로그인은 카카오·구글, 지갑은 서버가 만들어 보관하고, 가스비는 운영자가 냅니다. 사용자는 지갑도 가스비도 몰라도 됩니다.

기능 설계의 기준 문서는 [docs/v3-design.md](docs/v3-design.md)입니다. 수치의 출처는 [docs/presentation-facts.md](docs/presentation-facts.md)(2026-10-16 기준)입니다.

---

## 1. 주요 기능

| 기능 | 화면 | 내용 |
|---|---|---|
| 지도 | `/` | 한국관광공사 TourAPI에서 수집한 장소 14,757곳 중 **대표 명소 1,807곳**과 진행 중·30일 안에 시작하는 축제. 장르 칩 6개(역사·문화유산, 자연·공원, 전시·공연, 체험·테마, 랜드마크·거리, 축제, 여러 개 선택)와 지역 2단계(시·도 → 시·군·구) 필터. 필터는 URL에 남음. 장르 색 핀, 클러스터링, 3단 바텀 시트 목록 |
| 체크인 | `/check-in/[id]` | GPS 반경(관광지 200m, 축제 500m) → `getUserMedia` 앱 카메라 촬영(앨범 업로드 없음) → 메모·피드 공유. 서버가 중복 사진(sha256, dHash)을 검사하고 **CLIP** 유사도(기준 사진과 코사인 0.7 이상)와 화면 재촬영 의심 점수(0.6 미만)로 판정. 판정이 낮으면 "다시 찍기"를 최대 2번 권하고, "도장만 받기"도 가능. 분석이 실패하면 발자국은 지급 대기로 두고 자동으로 다시 검사 |
| 여권·배지 | `/passport` | 장소별 스티커(재방문 ×N), 발자국 잔액·내역, 단계형 배지(시·도 첫발 / 탐험가 / 마스터, 시·군·구 마스터, 전국 일주). 첫 도장에 환영 발자국 +2, 하루 발자국 상한 6개 |
| 쿠폰 | `/coupons/shop`, `/coupons` | 등급별 발자국(LIGHT 3, MEAL 6, STAY 10, SPECIAL은 지역 마스터 조건)으로 **받기**, 같은 등급의 다른 가게 쿠폰으로 **바꾸기**, 60초 일회용 QR로 **사용**(가게가 스캔하면 바로 "사용 완료"가 뜨고, 소각은 뒤에서 처리) |
| 가게·운영자 | `/merchant/*`, `/admin/*` | 가게 등록 신청 → 운영자 승인 → 캠페인 개설과 승인(온체인 토큰 ID 생성), QR 스캔과 사용 내역. 운영자는 사진 인증 기록(보기 전용), 소각 확인, 도장 고정 기록을 봄 |
| 도장 증명 | 여권 시트 "블록체인 증명" | 하루 도장을 머클 트리로 묶어 루트를 `StampAnchor`에 고정. 도장마다 증명(proof)을 보여 주고, "검증하기"로 컨트랙트 `verify`를 호출 |
| 피드 | `/feed/[id]` | 공유를 켠 도장만 장소별로 공개(닉네임, 메모, 사진). 지갑 주소는 보이지 않음 |

### 화면

로컬 dev 서버와 Base Sepolia에서 2026-10-16에 찍었습니다. 휴대폰 화면은 390×844, PC 화면은 1440×900입니다.

**지도**

| 첫 화면 안내 | 로그인 | 지도 전체 | 서울 → 종로구 | 명소 상세 |
|:-:|:-:|:-:|:-:|:-:|
| <img src="docs/screenshots/01.png" width="160" alt="첫 화면 3줄 안내"> | <img src="docs/screenshots/02.png" width="160" alt="카카오·구글 로그인"> | <img src="docs/screenshots/03.png" width="160" alt="장르 칩과 시·도 칩이 있는 전국 지도"> | <img src="docs/screenshots/04.png" width="160" alt="서울 종로구 필터와 목록 시트"> | <img src="docs/screenshots/05.png" width="160" alt="명소 상세 카드"> |

**체크인과 여권**

| 체크인 결과 | 재촬영 안내 | 여권과 배지 | 도장 증명 |
|:-:|:-:|:-:|:-:|
| <img src="docs/screenshots/06.png" width="160" alt="도장을 받았어요, 발자국 +1"> | <img src="docs/screenshots/07.png" width="160" alt="다시 찍어볼래요? 재촬영 안내"> | <img src="docs/screenshots/08.png" width="160" alt="여권: 강원 첫발 배지"> | <img src="docs/screenshots/13.png" width="160" alt="온체인 검증 통과와 머클 증명"> |

**쿠폰**

| 쿠폰샵 | 쿠폰함 | QR 쓰기 | 가게 스캔 "사용 완료" |
|:-:|:-:|:-:|:-:|
| <img src="docs/screenshots/09.png" width="160" alt="쿠폰샵"> | <img src="docs/screenshots/10.png" width="160" alt="쿠폰함, 가게 주소와 지도 링크"> | <img src="docs/screenshots/11.png" width="160" alt="60초 일회용 QR"> | <img src="docs/screenshots/12.png" width="160" alt="가게 화면 사용 완료"> |

**운영자와 온체인**

| 도장 고정 기록 (운영자) | Basescan: 하루 루트 고정 트랜잭션 |
|:-:|:-:|
| <img src="docs/screenshots/14.png" width="400" alt="운영자 도장 고정 기록"> | <img src="docs/screenshots/15.png" width="400" alt="Basescan anchor 트랜잭션 Success"> |

## 2. 아키텍처

```mermaid
flowchart LR
  U[브라우저<br/>Next.js 14] -->|REST + 세션 쿠키| B[백엔드<br/>Express :4000]
  U -->|지도 SDK| K[Kakao Map]
  U -->|사진 보기| I
  B -->|Prisma| D[(PostgreSQL 16<br/>도장·발자국 원장·쿠폰 작업)]
  B -->|체크인 사진| I[(IPFS<br/>Pinata)]
  B -->|관광지·축제 수집| T[TourAPI<br/>KorService2]
  B -->|OIDC| O[카카오 · 구글]
  B -->|CLIP 로컬 추론| C[transformers.js<br/>clip-vit-base-patch32]

  subgraph BS[Base Sepolia 84532]
    LC[LogTripCoupon<br/>ERC-1155]
    SA[StampAnchor<br/>머클 루트]
  end

  subgraph W[운영자 지갑 — 백엔드가 서명]
    MI[MINTER<br/>발급·바꾸기·캠페인·루트 고정]
    RE[REDEEMER<br/>사용 시 소각]
    AD[ADMIN<br/>역할·일시정지<br/>Hardhat keystore]
  end

  B --> MI & RE
  MI -->|createCampaign · issue · swap| LC
  MI -->|anchor| SA
  RE -->|redeem| LC
  AD -.->|배포 · 역할 관리 · pause| LC & SA
  B -->|verify view| SA
```

- **사용자 지갑:** 첫 로그인 때 서버가 만들고, 개인키는 `WALLET_MASTER_KEY`로 AES-256-GCM 암호화해 보관합니다. 쿠폰 토큰은 이 주소로 발급되지만, 트랜잭션은 모두 운영자 지갑이 보냅니다.
- **MINTER 큐:** 쿠폰 받기·바꾸기와 하루 도장 고정을 한 큐에서 차례로 보내서, 같은 키로 트랜잭션 두 개가 동시에 나가지 않게 합니다. REDEEMER 큐는 키가 따로라 nonce도 따로입니다.
- **ADMIN 키**는 서버에 두지 않고 Hardhat keystore에만 있습니다. 배포와 역할 관리에만 씁니다.

### 쿠폰 작업의 상태 (받기 기준)

```mermaid
sequenceDiagram
  autonumber
  participant F as 프론트
  participant B as 백엔드
  participant D as PostgreSQL
  participant Q as MINTER 큐
  participant C as LogTripCoupon

  F->>B: POST /coupons/claim (Idempotency-Key)
  B->>D: 사용자 락 → 조건·잔액 확인 → 수량 −1 예약, coupon_ops held
  B-->>F: op id (같은 키로 다시 오면 같은 op)
  Q->>C: simulate → issue(user, tokenId, opId)
  Q->>D: submitted + txHash
  C-->>Q: 영수증
  alt 성공 또는 OperationAlreadyUsed
    Q->>D: confirmed + 원장 spend 1행 + coupons 행
  else 최종 revert 또는 네트워크 3회 실패
    Q->>D: refunded (수량 +1, 원장 기록 없음)
  end
  F->>B: GET /coupons/ops/:id (폴링)
```

## 3. v2 → v3 변경

2026-10-12 멘토링 피드백을 반영해 구조를 바꿨습니다(판매용 NFT 제안만 제외).

| 항목 | v2 | v3 | 바꾼 이유 |
|---|---|---|---|
| 도장 저장 | 체크인마다 `TravelLog`에 온체인 기록 | DB에 저장하고, 하루 한 번 머클 루트만 온체인 | 도장 하나에 17만~27만 gas를 쓰는 것은 과함. 루트 고정은 도장 수와 상관없이 하루 약 7.2만 gas이고, 위변조 증명은 그대로 됨 |
| 로그인·지갑 | MetaMask | 카카오·구글 OAuth, 서버가 지갑 생성·암호화 보관 | 일반 여행자가 지갑을 설치하는 진입 장벽 제거 |
| 가스비 | 사용자 | 운영자 대납(MINTER·REDEEMER) | 사용자는 지갑도 가스비도 몰라도 되게 |
| 체인 | Ethereum Sepolia | Base Sepolia (L2) | 대납 비용 절감 |
| 명소 | JSON 44곳 | TourAPI 전국 수집 → 대표 명소 1,807곳 선별 + 축제 | 전국 서비스 규모, 축제 한정 도장 |
| 혜택 | 저장하지 않는 6자리 코드 | ERC-1155 쿠폰, 일회용 QR, 사용 시 소각 | 코드 위조·재사용 방지. 쿠폰은 돈의 가치가 있어서 온체인에 둠 |
| 보상 구조 | 도장 = 혜택 조건 | 도장(영구) + 발자국(소비) 분리 | 쿠폰을 받아도 여권이 줄지 않게 |
| 방문 인증 | GPS만 | GPS + 앱 카메라 + CLIP 유사도 + 화면 의심 + 중복 사진 + 하루 상한 | 쿠폰이 돈이 되면서 위조 동기가 커짐. 위조 비용을 쿠폰 가치보다 크게 |
| 지역 마스터 | 컨트랙트 비트맵(명소 256개 한도) | 서버 계산 단계형 배지 | 명소가 256개를 넘고, 단계가 있어야 동기가 생김 |

## 4. 스마트 컨트랙트

Solidity 0.8.34, OpenZeppelin Contracts 5.6.1, Hardhat 3 + viem. 두 컨트랙트 모두 커스텀 에러를 쓰고, 역할은 `AccessControl`로 나눕니다.

### 배포 (Base Sepolia, chainId 84532)

| 컨트랙트 | 주소 | 배포 블록 | 메타데이터 |
|---|---|---|---|
| LogTripCoupon | [`0x0280b3e1BE94691F823534d0c16dF838765E4014`](https://sepolia.basescan.org/address/0x0280b3e1BE94691F823534d0c16dF838765E4014) | 48058539 | `shared/LogTripCoupon.json` |
| StampAnchor | [`0xAf41C973641aBe911b2A558183371916c43bC11f`](https://sepolia.basescan.org/address/0xAf41C973641aBe911b2A558183371916c43bC11f) | 48095671 | `shared/StampAnchor.json` |

역할 지갑(공개 주소):

| 역할 | 주소 | 권한 |
|---|---|---|
| ADMIN | [`0x6343d1ef7df1CE7B4b13D647d4397f78ccC4E71C`](https://sepolia.basescan.org/address/0x6343d1ef7df1CE7B4b13D647d4397f78ccC4E71C) | 두 컨트랙트의 `DEFAULT_ADMIN_ROLE`, `pause`, `setURI` |
| MINTER | [`0x2D68A6d0B6bD7C587e7BbB302f9a6a72A04308d2`](https://sepolia.basescan.org/address/0x2D68A6d0B6bD7C587e7BbB302f9a6a72A04308d2) | `CAMPAIGN_ROLE`, `MINTER_ROLE`, StampAnchor `ANCHOR_ROLE` |
| REDEEMER | [`0x63CfB2b5A491255B8D8b059817044D52cB223416`](https://sepolia.basescan.org/address/0x63CfB2b5A491255B8D8b059817044D52cB223416) | `REDEEMER_ROLE` |

### LogTripCoupon (`contracts/contracts/LogTripCoupon.sol`)

ERC1155 + AccessControl + Pausable. **토큰 ID 하나 = 캠페인 하나**(DB 캠페인 id와 같음).

| 함수 | 권한 | 설명 |
|---|---|---|
| `createCampaign(campaignId, merchantId, tier, maxSupply, startsAt, endsAt, redeemEndsAt)` | CAMPAIGN | 캠페인 생성. `merchantId`는 DB id에서 만든 `bytes32`(개인정보 아님) |
| `updateCampaign(campaignId, maxSupply, startsAt, endsAt, redeemEndsAt, active)` | CAMPAIGN | 수량·기간·활성 변경. 가게와 등급은 바꿀 수 없음 |
| `issue(to, campaignId, claimId)` | MINTER | 발급. 활성이고 발급 기간 안이어야 함 |
| `swap(user, fromCampaignId, toCampaignId, swapId)` | MINTER | 같은 등급끼리 한 번에 소각 + 발급. 바뀐 쿠폰은 원래 캠페인 재고로 돌아감 |
| `redeem(user, campaignId, redeemId)` | REDEEMER | 사용 시 소각. 사용 마감(`redeemEndsAt`)까지는 캠페인이 비활성이어도 가능 |
| `remaining(campaignId)` | view | `maxSupply − (issued − swappedOut)` |
| `isOperationUsed(opId)` | view | 처리한 작업 id인지 확인 |
| `pause` / `unpause` / `setURI` | ADMIN | |

### StampAnchor (`contracts/contracts/StampAnchor.sol`)

AccessControl만 씁니다. `ANCHOR_ROLE`은 새 키 없이 기존 MINTER 지갑에 줍니다.

| 함수 | 권한 | 설명 |
|---|---|---|
| `anchor(uint32 dayId, bytes32 root, uint32 leafCount)` | ANCHOR | KST 날짜(`YYYYMMDD`)별 루트를 한 번만 고정. 두 번째는 `AlreadyAnchored` |
| `verify(dayId, leaf, proof)` | view | OZ `MerkleProof.verifyCalldata`. 고정하지 않은 날은 false |
| `roots(dayId)` | view | `(root, leafCount, anchoredAt)` |

머클 잎은 OpenZeppelin `StandardMerkleTree` 형식이고, 정의는 `backend/src/services/stampLeaf.ts` 한 곳에만 있습니다(컨트랙트 테스트도 같은 규칙을 씀).

```
leaf = keccak256(bytes.concat(keccak256(abi.encode(
  uint256 stampId,       // DB 도장 id
  uint256 placeId,       // DB 장소 id
  address wallet,        // 사용자 서버 지갑 (없으면 0 주소)
  uint64  stampedAt,     // stamps.created_at (초)
  bytes32 photoCidHash   // keccak256(utf8(IPFS CID)), 사진이 없으면 0
))))
```

인증 상태, 발자국, 메모, 공유 여부처럼 나중에 바뀌는 값과 닉네임, 좌표 같은 개인정보는 잎에 넣지 않습니다.

### 보안 설계

- **역할 분리:** 발급(MINTER), 소각(REDEEMER), 관리(ADMIN) 키가 따로입니다. MINTER 키가 새도 쿠폰을 소각하거나 역할을 바꿀 수 없고, ADMIN은 `pause`로 발급·바꾸기·사용을 멈출 수 있습니다.
- **거래 차단:** 사용자 간 전송은 `_update`에서 `TransferNotAllowed`로, 승인은 `ApprovalNotAllowed`로 revert합니다. 쿠폰은 판매용 NFT가 아니라 바우처입니다.
- **멱등성:** `claimId`, `swapId`, `redeemId`는 `coupon_ops`의 id에서 만든 `bytes32`이고, 한 번만 쓸 수 있습니다(`OperationAlreadyUsed`). 백엔드는 재시도할 때 이 에러를 성공으로 보고, 다른 id로 다시 보내지 않습니다.
- **기간 검사:** 발급과 바꾸기는 `startsAt ≤ now < endsAt`, 사용은 `redeemEndsAt`까지만 됩니다. 수량은 `SoldOut`으로 막습니다.
- **증명:** 하루 루트는 한 번만 쓸 수 있고(`AlreadyAnchored`), 빈 루트(`EmptyRoot`)와 빈 날(`EmptyDay`)은 거부합니다. 백엔드는 다시 보낼 때 `roots(dayId)`를 읽어 같은 루트인지 확인합니다.
- **키 관리:** 키를 코드나 커밋에 넣지 않습니다. ADMIN 키는 Hardhat keystore, MINTER·REDEEMER 키는 `backend/.env`에 두고 `process.env`로만 읽습니다.

### 가스 (`gasUsed`, 로컬 Hardhat, production 컴파일 프로필, 2026-10-16)

`npm run gas:coupon`, `npm run gas:anchor`로 다시 잴 수 있습니다.

| LogTripCoupon | gas |
|---|---:|
| 배포 (역할 4개 부여) | 2,432,446 |
| `createCampaign` | 98,178 |
| `updateCampaign` | 35,911 |
| `issue` (그 캠페인 첫 보유) | 86,282 |
| `issue` (이미 보유) | 69,158 |
| `swap` | 102,200 |
| `redeem` | 65,700 |
| `pause` / `unpause` | 47,048 / 25,102 |
| `setURI` | 33,813 |

| StampAnchor | gas |
|---|---:|
| 배포 (역할 2개 부여) | 614,500 |
| `anchor` (잎 1개 / 100개 / 10,000개) | 71,872 / 71,872 / 71,884 |
| `verify` view (증명 0 / 7 / 14개, eth_call 참고값) | 24,936 / 32,510 / 41,440 |

비교: v2에서는 도장 하나마다 `recordVisit`이 17만~27만 gas였습니다. v3에서는 하루 도장이 몇 개든 `anchor` 한 번(약 7.2만 gas)이면 됩니다.

## 5. 기술 스택

| 영역 | 기술 |
|---|---|
| 프론트엔드 | Next.js 14.2 (App Router), React 18, TanStack Query 5, Tailwind CSS 3, Pretendard, lucide-react, qrcode, jsqr |
| 지도 | Kakao Maps JavaScript SDK (`libraries=clusterer`) |
| 백엔드 | Node.js, Express 4, TypeScript(ESM), Prisma 7 + `@prisma/adapter-pg`, openid-client 6(카카오·구글 OIDC, PKCE), viem 2, multer, express-rate-limit |
| DB | PostgreSQL 16 (Homebrew, `logtrip_dev` / `logtrip_test`) |
| 사진 | sharp(재인코딩·EXIF 제거·dHash), `@huggingface/transformers` 4.3 + `Xenova/clip-vit-base-patch32` q8(유사도·화면 의심, 외부 유료 API 없음), Pinata IPFS |
| 체인 | Base Sepolia, Solidity 0.8.34, Hardhat 3 (`hardhat-toolbox-viem`, Ignition), OpenZeppelin Contracts 5.6, `@openzeppelin/merkle-tree` 1.0.8 |
| 외부 데이터 | 한국관광공사 TourAPI(KorService2), Kakao Local(가게 주소 → 좌표) |
| 테스트 | `node:test` + viem(컨트랙트), `node:test` + supertest + 실제 PostgreSQL 테스트 DB(백엔드) |

### DB 구성 (`backend/prisma/schema.prisma`)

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
  Region ||--o{ Place : contains
  Region ||--o{ Sigungu : contains
  Region ||--o{ Merchant : located
  Place ||--o{ Stamp : stamped_at
  Place ||--o| PlaceEmbedding : reference
  Place ||--o{ PhotoRetake : retakes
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
  RedeemToken { int id string tokenHash datetime expiresAt }
  Anchor { int dayId string merkleRoot int leafCount string status string txHash }
```

- **`footprint_ledger`는 append-only입니다.** DB 트리거가 UPDATE와 DELETE를 막습니다. 잔액은 원장의 합계에서 진행 중(`held`, `submitted`) 쿠폰 작업의 발자국을 뺀 값입니다.
- **쿠폰 작업은 상태 기계입니다.** 받기·바꾸기·사용은 `coupon_ops`에서 `held → submitted → confirmed | refunded | failed`로 진행합니다. 상태 전이는 모두 이전 상태를 조건으로 거는 UPDATE로만 합니다.
- **그 밖의 테이블:**
  - `anchors`: 날짜별 루트와 트리 덤프. 도장 날짜와 `dayId`로 연결되고 FK는 없습니다.
  - `sync_runs`: TourAPI 수집을 중간부터 이어서 하기 위한 기록입니다.
- **QR 토큰은 해시만 저장합니다.** `redeem_tokens`에는 sha256 값만 남습니다.

## 6. 실행 방법

### 요구사항

- Node.js 20 이상, npm. 루트 workspace가 없어서 `contracts/`, `backend/`, `frontend/`에서 각각 `npm install` 합니다.
- PostgreSQL 16 (`brew install postgresql@16`)
- 카카오 개발자 앱(로그인 + 지도 JS 키 + REST 키), 구글 OAuth 클라이언트, 공공데이터포털 TourAPI 키, Pinata JWT
- 온체인 기능을 쓰려면 Base Sepolia RPC URL과 역할 지갑 3개의 테스트 ETH

### DB 준비

```bash
createdb logtrip_dev
createdb logtrip_test
cd backend
npm install            # postinstall에서 prisma generate
npm run db:migrate     # logtrip_dev 마이그레이션
```

### 환경변수 (이름만)

비밀값은 저장소에 넣지 않습니다. 백엔드는 `backend/.env`를 먼저 읽고, 그다음 루트 `.env`를 읽습니다.

| 영역 | 변수 |
|---|---|
| 서버·DB | `PORT`, `DATABASE_URL`, `DATABASE_URL_TEST`(선택), `FRONTEND_URL`, `BACKEND_URL`, `CORS_ORIGIN` |
| 로그인 | `KAKAO_CLIENT_ID`, `KAKAO_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ADMIN_EMAILS` |
| 서버 지갑 | `WALLET_MASTER_KEY` (base64 32바이트, `openssl rand -base64 32`) |
| 체인 | `BASE_SEPOLIA_RPC_URL`, `MINTER_PRIVATE_KEY`, `REDEEMER_PRIVATE_KEY`, `MINTER_MIN_BALANCE_ETH`, `REDEEMER_MIN_BALANCE_ETH` |
| 외부 API | `TOURAPI_KEY`(디코딩 키), `KAKAO_REST_API_KEY`, `PINATA_JWT`, `PINATA_GATEWAY` |
| 사진 판정 | `PHOTO_SIMILARITY_MIN`, `PHOTO_SCREEN_SUSPECT_MIN`, `PHOTO_ANALYSIS_TIMEOUT_MS`, `PHOTO_RETAKE_MAX`, `PHOTO_RECHECK_INTERVAL_MS`, `PHOTO_RECHECK_MAX`, `REFERENCE_IMAGE_HOSTS` |
| 발자국·쿠폰 | `WELCOME_FOOTPRINTS`, `COUPON_COST_LIGHT`, `COUPON_COST_MEAL`, `COUPON_COST_STAY`, `REDEEM_TOKEN_TTL_MS` |
| 도장 고정 | `ANCHOR_DELAY_MS`, `ANCHOR_MAX_ATTEMPTS` |
| 요청 제한 | `CHECKIN_RATE_LIMIT_*`, `CLAIM_RATE_LIMIT_*`, `REDEEM_RATE_LIMIT_*`, `ANCHOR_VERIFY_RATE_LIMIT_*` (`_WINDOW_MS`, `_MAX`) |
| 프론트 (`frontend/.env.local`) | `NEXT_PUBLIC_BACKEND_URL`, `NEXT_PUBLIC_KAKAO_KEY`, `NEXT_PUBLIC_PINATA_GATEWAY`, `NEXT_PUBLIC_DEMO_MODE` |
| 컨트랙트 (Hardhat keystore) | `BASE_SEPOLIA_RPC_URL`, `BASE_SEPOLIA_ADMIN_KEY` (v2용 `SEPOLIA_RPC_URL`, `SEPOLIA_PRIVATE_KEY`) |

체인 변수나 `shared/*.json`이 없어도 서버는 뜹니다. 이때 쿠폰 받기는 503을 돌려주고, 도장 고정은 꺼집니다. 지도, 체크인, 여권은 그대로 동작합니다.

### 실행

```bash
cd backend && npm run dev          # http://localhost:4000 (첫 실행 때 CLIP 모델을 .model-cache/에 받음)
cd frontend && npm install && npm run dev   # http://localhost:3000
```

### 장소 수집과 선별 (`backend/`)

TourAPI 개발 계정은 하루 1,000회까지 호출할 수 있습니다. 전국을 한 번 수집하는 데 약 67회가 듭니다.

```bash
npm run sync:tourapi -- --dry-run   # 호출 수와 건수만 추정 (DB 쓰기 없음)
npm run sync:tourapi                # 수집 → 대표 분류 → 장르 → 선별까지. 같은 명령으로 이어서 실행
npm run sync:sigungu                # 시·군·구 이름 (1회 호출)
npm run places:featured             # data/featured-*.json을 고친 뒤 대표 명소 규칙 다시 적용
npm run places:genres               # data/genres.json을 고친 뒤 장르 다시 계산
npm run places:curate -- --dry-run  # 시·도별 선별 결과 미리 보기 (빼면 적용)
npm run badges:backfill             # 배지 규칙·선별을 바꾼 뒤 기존 도장으로 배지 다시 판정
```

### 컨트랙트 배포 (`contracts/`)

```bash
npx hardhat keystore set BASE_SEPOLIA_RPC_URL
npx hardhat keystore set BASE_SEPOLIA_ADMIN_KEY
npm run fund:base-sepolia    # Sepolia ETH를 역할 지갑 3개로 브리지 (y 확인)
npm run deploy:coupon        # LogTripCoupon 배포 + 역할 확인 + shared/ 내보내기 (y 확인)
npm run deploy:anchor        # StampAnchor 배포 (ANCHOR_ROLE = MINTER) (y 확인)
npm run export:coupon        # 배포 기록 → shared/LogTripCoupon.json
npm run export:anchor        # 배포 기록 → shared/StampAnchor.json
```

이미 배포된 주소를 쓴다면 배포 단계는 필요 없습니다. `shared/*.json`이 주소, ABI, 체인 ID, 배포 블록, 역할 주소의 단일 기준입니다.

### 개발용 명령 (`backend/`)

```bash
npm run anchor:run -- --day 2026-10-14       # 그날 고정 행 생성 (실행 중인 서버의 MINTER 큐가 전송)
npm run dev:seed-demo -- --user 12           # 시연용 도장 (지난날, 배지 진행도), --reset으로 제거
npm run dev:reset-stamps -- --user 12        # 한 사용자의 도장·원장·배지 삭제 (dev 전용, y 확인)
npm run dev:grant-footprints                 # 시연용 발자국 지급 (dev 전용)
npm run photo:score -- --photo ./a.jpg --place 123   # CLIP 유사도와 화면 점수 출력 (기준값 조정용)
```

## 7. 테스트

| 패키지 | 개수 | 명령 |
|---|---:|---|
| contracts | 49 (LogTripCoupon 20, StampAnchor 9, TravelLog v2 20) | `cd contracts && npx hardhat test` |
| backend | 205 (파일 18개) | `cd backend && npm test` |
| frontend | 없음 | `npx tsc --noEmit`, `npx next build --no-lint` |

| backend 영역 | 파일 (개수) |
|---|---|
| 로그인·지갑 | auth 18, wallet 4 |
| 장소·수집·선별 | places 21, placeSync 22, curation 13, genres 10, data 9, api 1 |
| 도장·사진 판정 | checkin 23, photoCheck 16 |
| 배지·환영 발자국·가게 좌표 | badges 12 |
| 쿠폰 | coupons 22, couponUse 15 |
| 도장 증명 | anchor 14 |
| 개발용 스크립트 | devTools 5 |

- **테스트 DB:** 백엔드 테스트는 `logtrip_test`에만 연결하고, 다른 이름의 DB는 거부합니다. `pretest`가 마이그레이션을 적용합니다.
- **외부 의존성 주입:** 체인, IPFS, 시계, TourAPI, CLIP, 지오코딩은 모두 `createApp(config, deps)`에 가짜로 넣습니다. 그래서 테스트는 네트워크와 모델 다운로드 없이 돕니다.
- **파일 하나만 돌릴 때:** `node --import tsx --test test/places.test.ts`를 씁니다. 먼저 `npm run pretest`를 한 번 실행하세요.

## 8. 알려진 한계와 향후 계획

### 한계

- **GPS 위조:** 서버는 브라우저가 보낸 좌표로 거리를 계산합니다. 대신 사진 판정, 중복 검사, 하루 상한을 겹쳐서 위조 비용이 쿠폰 가치보다 크게 했습니다. 완벽한 차단은 아닙니다.
- **웹 카메라 우회:** `getUserMedia` 촬영만 받지만, 가상 카메라나 조작한 클라이언트까지 막지는 못합니다. 화면 재촬영 점수와 dHash 중복 검사로 일부만 거릅니다.
- **CLIP 판정 오차:** 기준값(유사도 0.7, 화면 0.6)은 표본 사진으로 정했습니다. 야간이나 실내 사진, 기준 사진과 구도가 다른 사진은 재촬영 권유가 늘 수 있습니다. 기준 사진이 없는 장소는 `no_reference`로 통과합니다.
- **서버가 키를 보관합니다.** 사용자 지갑 키는 마스터 키로 암호화해 두지만, 마스터 키가 유출되면 모든 지갑이 위험합니다. 쿠폰은 전송이 막혀 있어 피해 범위는 좁습니다.
- **테스트넷 전용입니다.** Base Sepolia에만 배포했습니다. 메인넷에서는 가스비 정산과 운영 지갑 모니터링이 더 필요합니다.
- **카카오 계정과 구글 계정은 따로입니다.** 카카오는 비즈 앱이 아니어서 이메일을 받지 못하므로, 같은 사람이라도 두 계정이 됩니다.
- **프론트엔드 테스트가 없습니다.** 타입 검사와 빌드로만 확인합니다.
- **v2 잔여 코드:** `backend/data/locations.json` 등 v2 데이터와 `TravelLog` 스크립트, `places.legacy_location_id`가 남아 있습니다(7단계에서 정리).

### 향후 계획

- 7단계 정리: v2 잔여 코드 제거, `.env.example` 갱신, 전체 점검
- 지갑 내보내기와 ERC-4337(계정 추상화)로 사용자 자기 보관 전환
- 한국관광공사 "중심 관광지 정보" API로 인기 장소 보강
- 가게 광고(상단 노출), 지자체·축제 주최 측 제휴로 가스비 충당
- 쿠폰 거래 마켓은 확장 방향으로만 검토(지금은 사용자 간 전송 차단)

## 9. 폴더 구조

```
logtrip/
├─ contracts/                    Hardhat 3 프로젝트
│  ├─ contracts/                 LogTripCoupon.sol, StampAnchor.sol, TravelLog.sol(v2)
│  ├─ test/                      LogTripCoupon.ts, StampAnchor.ts, TravelLog.ts
│  ├─ ignition/                  배포 모듈과 배포 기록 (base-sepolia-coupon-v1, base-sepolia-anchor-v1)
│  └─ scripts/                   배포·내보내기·가스 측정·브리지 (lib/ 역할 키, 배포 정보)
├─ backend/                      Express API (포트 4000)
│  ├─ prisma/                    schema.prisma, migrations/
│  ├─ src/
│  │  ├─ app.ts, index.ts        createApp(config, deps), 큐·재검사 스케줄
│  │  ├─ routes/                 places, auth, stamps, merchants, campaigns, coupons, redemptions, anchors, verifications
│  │  ├─ services/               checkin, photo·photoCheck·clip·recheck, coupons·couponRedeem·couponChain·minterQueue,
│  │  │                          anchor·anchorChain·stampLeaf, badges, wallet·oauth·auth, tourapi·placeSync·featured·genres·curation·sigungu
│  │  └─ middleware/, utils/
│  ├─ data/                      regions-v3, featured-*, genres, curation, place-grades, badges, sigungu-labels (+ v2 JSON)
│  ├─ scripts/                   sync-tourapi, apply-*, anchor-run, backfill-badges, dev-*, photo-score
│  └─ test/                      supertest + logtrip_test (helpers/에 가짜 체인·사진 분석기)
├─ frontend/                     Next.js 14 앱
│  └─ src/
│     ├─ app/                    /, check-in, passport, feed, coupons(shop), login, me, merchant/*, admin/*
│     ├─ components/             shell, map, checkin, passport, coupons, admin, 스티커(PassportStamp, StampSticker, MasterBadge)
│     ├─ hooks/                  useSession, usePlaces, usePlaceCounts, useMapFilters, usePassport, useCoupons, useAnchors
│     ├─ theme/                  regions.ts(지역 색), genres.ts(장르 색)
│     └─ utils/                  api, footprint, merchant, 지도 라벨·핀·맞춤
├─ shared/                       LogTripCoupon.json, StampAnchor.json (+ ABI), TravelLog.json(v2)
└─ docs/                         v3-design.md(기능 기준), presentation-facts.md, 발표 자료, 기획서
```

## v2 기록

v2(2026.10.11~10.13)는 Ethereum Sepolia의 `TravelLog` 컨트랙트에 체크인마다 방문을 기록했습니다. 백엔드가 GPS 거리를 확인해 EIP-191 서명을 발급하면, 사용자가 MetaMask로 `recordVisit`을 보내고 가스비를 냈습니다. 지역 마스터는 컨트랙트 비트맵으로 판정했고, 명소는 JSON 44곳이었습니다.

- 컨트랙트: [`0xD49e92b74c52E7B1eA5E1eB298a5a6E618b80609`](https://sepolia.etherscan.io/address/0xD49e92b74c52E7B1eA5E1eB298a5a6E618b80609) (Ethereum Sepolia)
- 코드와 README 전문: 태그 [`v2.0`](https://github.com/Lee-hanil/logtrip/tree/v2.0)
- v2 방문 기록은 v3로 옮기지 않았습니다.
