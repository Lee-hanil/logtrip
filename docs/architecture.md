# 아키텍처와 운영 메모

기능 설계의 기준은 [v3-design.md](v3-design.md)입니다. 이 문서는 코드를 읽을 때 필요한 구조, 상태 흐름, 환경변수, 운영 명령을 모아 둡니다. 컨트랙트는 [contracts.md](contracts.md)에 있습니다.

## 운영자 지갑과 큐

- **사용자 지갑:** 첫 로그인 때 서버가 만들고, 개인키는 `WALLET_MASTER_KEY`로 AES-256-GCM 암호화해 보관합니다(주소를 AAD로 씀). 쿠폰 토큰은 이 주소로 발급되지만, 트랜잭션은 모두 운영자 지갑이 보냅니다.
- **MINTER 큐** (`services/minterQueue.ts`): 쿠폰 받기·바꾸기와 하루 도장 고정을 한 락 안에서 차례로 보내서, 같은 키로 트랜잭션 두 개가 동시에 나가지 않게 합니다.
- **REDEEMER 큐:** 키가 따로라 nonce도 따로입니다. 사용(소각)만 처리합니다.
- **ADMIN 키**는 서버에 두지 않고 Hardhat keystore에만 있습니다. 배포와 역할 관리에만 씁니다.

체인 변수나 `shared/*.json`이 없어도 서버는 뜹니다. 이때 쿠폰 받기는 503을 돌려주고 도장 고정은 꺼지며, 지도·체크인·여권은 그대로 동작합니다.

## 체크인

`POST /check-ins`(`services/checkin.ts`)는 고정된 순서로 검사하고, 실패마다 다른 에러 코드를 돌려줍니다.

1. 장소 (404 `PLACE_NOT_FOUND`)
2. 축제 기간 (403 `FESTIVAL_CLOSED`)
3. 반경 (403 `OUT_OF_RANGE`)
4. 오늘 이미 찍음 (409 `ALREADY_STAMPED_TODAY`)
5. 사진 형식 (400/413 `INVALID_PHOTO`)
6. 중복 사진 (sha256, dHash 해밍 거리 ≤ 5)
7. CLIP 판정: 화면 재촬영 의심 → 다시 찍기, 기준 사진과 유사도 미달 → 다시 찍기(최대 2번), 분석 실패 → 발자국 대기 후 자동 재검사
8. Pinata 업로드
9. 사용자 행 락(`SELECT … FOR UPDATE`) 안에서 재방문·하루 상한 확인 후 도장과 원장 기록, 배지 판정

도장은 GPS만 통과하면 항상 남고, 발자국은 사진이 통과해야 받습니다.

## 쿠폰 작업의 상태 (받기 기준)

받기·바꾸기·사용은 `coupon_ops`에서 `held → submitted → confirmed | refunded | failed`로 진행합니다. 모든 전이는 이전 상태를 조건으로 거는 UPDATE이고, 요청마다 `Idempotency-Key`가 필요합니다.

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

QR 사용은 가게 스캔 한 번에 토큰 사용·쿠폰 `redeemed`·op `held`를 한 트랜잭션으로 처리하고, 가게에는 바로 "사용 완료"를 보여 줍니다. 소각은 REDEEMER 큐가 뒤에서 보냅니다.

## 하루 도장 고정

`services/anchor.ts`. KST 00:00 + `ANCHOR_DELAY_MS`(기본 10분)가 지나면 전날 도장으로 머클 트리를 만들어 `anchors` 행을 `pending`으로 만들고, MINTER 큐가 `anchor`를 보냅니다. 도장이 없는 날은 건너뛰고, 서버가 멈췄던 날은 오래된 날부터 따라잡습니다. 잎 형식은 [contracts.md](contracts.md#머클-잎)에 있습니다.

## DB

스키마는 `backend/prisma/schema.prisma`입니다.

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

- **`footprint_ledger`는 append-only입니다.** DB 트리거가 UPDATE와 DELETE를 막습니다. 잔액은 원장의 합계에서 진행 중(`held`, `submitted`) 쿠폰 작업의 발자국을 뺀 값입니다. 예외는 개발용 `dev:reset-stamps` 하나입니다.
- **세션과 QR 토큰은 해시만 저장합니다.** `sessions`와 `redeem_tokens`에는 sha256 값만 남습니다.
- `anchors`는 날짜별 루트와 트리 덤프를 저장합니다. `sync_runs`는 TourAPI 수집을 중간부터 이어서 하기 위한 기록입니다.

## 환경변수

이름만 적습니다. 예시 파일은 `backend/.env.example`, `frontend/.env.local.example`입니다. 백엔드는 `backend/.env`를 먼저 읽고, 그다음 루트 `.env`를 읽습니다.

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
| 프론트 | `NEXT_PUBLIC_BACKEND_URL`, `NEXT_PUBLIC_KAKAO_KEY`, `NEXT_PUBLIC_PINATA_GATEWAY`, `NEXT_PUBLIC_DEMO_MODE` |
| 컨트랙트 (Hardhat keystore) | `BASE_SEPOLIA_RPC_URL`, `BASE_SEPOLIA_ADMIN_KEY` (v2용 `SEPOLIA_RPC_URL`, `SEPOLIA_PRIVATE_KEY`) |

## 장소 수집과 선별

`backend/`에서 실행합니다. TourAPI 개발 계정은 하루 1,000회까지 호출할 수 있고, 전국을 한 번 수집하는 데 약 67회가 듭니다. 같은 명령을 다시 실행하면 멈춘 곳부터 이어서 합니다.

```bash
npm run sync:tourapi -- --dry-run   # 호출 수와 건수만 추정 (DB 쓰기 없음)
npm run sync:tourapi                # 수집 → 대표 분류 → 장르 → 선별
npm run sync:sigungu                # 시·군·구 이름 (1회 호출)
npm run places:featured             # data/featured-*.json을 고친 뒤 대표 명소 규칙 다시 적용
npm run places:genres               # data/genres.json을 고친 뒤 장르 다시 계산
npm run places:curate -- --dry-run  # 시·도별 선별 결과 미리 보기 (--dry-run을 빼면 적용)
npm run badges:backfill             # 배지 규칙·선별을 바꾼 뒤 기존 도장으로 배지 다시 판정
```

장소는 지우지 않고 `hidden`과 `hidden_reason`(`no_image`, `not_featured`, `not_curated`)으로 숨깁니다. 선별 기준은 `data/curation.json`과 `data/place-grades.json`입니다.

## 개발용 명령

`backend/`에서 실행합니다. `dev:*`는 개발 DB에서만 동작합니다.

```bash
npm run anchor:run -- --day 2026-10-14       # 그날 고정 행 생성 (실행 중인 서버의 MINTER 큐가 전송)
npm run dev:seed-demo -- --user 12           # 지난날 시연용 도장과 배지 진행도, --reset으로 제거
npm run dev:reset-stamps -- --user 12        # 한 사용자의 도장·원장·배지 삭제 (y 확인)
npm run dev:grant-footprints                 # 시연용 발자국 지급
npm run photo:score -- --photo ./a.jpg --place 123   # CLIP 유사도와 화면 점수 출력 (기준값 조정용)
```

## 테스트

- **백엔드:** `node:test` + supertest로 `createApp(config, deps)`를 띄웁니다. 체인, IPFS, 시계, TourAPI, CLIP, 지오코딩은 모두 `deps`로 가짜를 넣어서 네트워크와 모델 다운로드 없이 돕니다. 테스트는 `logtrip_test`에만 연결하고 다른 이름의 DB는 거부합니다.
- **파일 하나만:** `npm run pretest`를 한 번 실행한 뒤 `node --import tsx --test test/places.test.ts`. 케이스 하나는 `--test-name-pattern="..."`.
- **컨트랙트:** `npx hardhat test nodejs test/LogTripCoupon.ts`처럼 파일을 지정할 수 있습니다. revert 케이스는 커스텀 에러까지 확인합니다.
