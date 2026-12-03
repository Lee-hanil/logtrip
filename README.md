# LogTrip

명소에 가서 앱 카메라로 찍으면 도장이 쌓이고, 사진 인증을 통과하면 발자국을 받아 제휴 가게 쿠폰으로 바꾸는 여행 스티커북 웹앱입니다.

개인 프로젝트로 기획, 컨트랙트, 백엔드, 프론트엔드를 혼자 만들었습니다.

![Next.js](https://img.shields.io/badge/Next.js-14-000000?logo=nextdotjs)
![Express](https://img.shields.io/badge/Express-4-000000?logo=express)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-7-2D3748?logo=prisma)
![Solidity](https://img.shields.io/badge/Solidity-0.8.34-363636?logo=solidity)
![Base Sepolia](https://img.shields.io/badge/Base-Sepolia-0052FF?logo=coinbase&logoColor=white)

| 지도 | 체크인 | 여권과 배지 | QR 쿠폰 | 도장 증명 |
|:-:|:-:|:-:|:-:|:-:|
| <img src="docs/screenshots/03.png" width="160" alt="장르 칩과 시·도 칩이 있는 전국 지도"> | <img src="docs/screenshots/06.png" width="160" alt="체크인 결과, 발자국 +1"> | <img src="docs/screenshots/08.png" width="160" alt="여권과 강원 첫발 배지"> | <img src="docs/screenshots/11.png" width="160" alt="60초 일회용 QR"> | <img src="docs/screenshots/13.png" width="160" alt="온체인 검증 통과와 머클 증명"> |

## 주요 기능

- **지도:** 한국관광공사 TourAPI에서 수집해 고른 대표 명소 1,807곳과 진행 중인 축제. 장르와 시·도 → 시·군·구 필터
- **체크인:** GPS 반경 확인 후 앱 카메라로 촬영. 중복 사진 검사와 CLIP 유사도·화면 재촬영 판정으로 발자국 지급
- **여권:** 장소별 도장 스티커, 발자국 잔액과 내역, 시·도·시·군·구·전국 단계형 배지
- **쿠폰:** 발자국으로 받기, 같은 등급 쿠폰으로 바꾸기, 60초 일회용 QR로 쓰기. 쿠폰은 ERC-1155 토큰
- **도장 증명:** 하루치 도장을 머클 루트로 묶어 온체인에 고정하고, 도장마다 증명을 확인
- **가게·운영자:** 가게 신청과 승인, 캠페인 개설, QR 스캔, 사진 인증·소각·고정 기록 조회

로그인은 카카오·구글이고, 지갑은 서버가 만들어 암호화해 보관합니다. 가스비는 운영자 지갑이 내기 때문에 사용자는 지갑을 몰라도 됩니다.

## 아키텍처

```mermaid
flowchart LR
  U[브라우저<br/>Next.js 14] -->|REST + 세션 쿠키| B[백엔드<br/>Express :4000]
  U -->|지도 SDK| K[Kakao Map]
  B -->|Prisma| D[(PostgreSQL 16)]
  B -->|체크인 사진| I[(IPFS<br/>Pinata)]
  B -->|관광지·축제 수집| T[TourAPI]
  B -->|OIDC| O[카카오 · 구글]
  B -->|로컬 추론| C[CLIP<br/>transformers.js]

  subgraph BS[Base Sepolia]
    LC[LogTripCoupon<br/>ERC-1155]
    SA[StampAnchor<br/>머클 루트]
  end

  B -->|MINTER: 발급·바꾸기| LC
  B -->|MINTER: 하루 루트 고정| SA
  B -->|REDEEMER: 소각| LC
```

도장과 발자국은 PostgreSQL에 두고(발자국 원장은 append-only), 돈의 가치가 있는 쿠폰과 하루 도장 루트만 체인에 올립니다. 쿠폰 작업은 `coupon_ops` 상태 기계로 예약 → 전송 → 확인 순서로 처리하고, 실패하면 환불합니다. 자세한 흐름은 [docs/architecture.md](docs/architecture.md)에 있습니다.

## 기술 스택

| 영역 | 기술 |
|---|---|
| 프론트엔드 | Next.js 14 (App Router), React 18, TanStack Query 5, Tailwind CSS 3, Kakao Maps SDK |
| 백엔드 | Node.js, Express 4, TypeScript (ESM), Prisma 7, openid-client, viem 2 |
| DB | PostgreSQL 16 |
| 사진 | sharp, `@huggingface/transformers` + `Xenova/clip-vit-base-patch32`, Pinata IPFS |
| 컨트랙트 | Solidity 0.8.34, OpenZeppelin 5.6, Hardhat 3 + viem, Ignition |
| 테스트 | `node:test`, supertest, Hardhat + viem |

## 시작하기

### 요구사항

- Node.js 20 이상
- PostgreSQL 16 (`brew install postgresql@16`)
- 카카오 개발자 앱(로그인, 지도 JS 키, REST 키), 구글 OAuth 클라이언트, 공공데이터포털 TourAPI 키, Pinata JWT
- 쿠폰과 도장 고정까지 쓰려면 Base Sepolia RPC URL과 역할 지갑의 테스트 ETH

### 설치

루트 workspace가 없어서 패키지마다 따로 설치합니다.

```bash
git clone https://github.com/Lee-hanil/logtrip.git
cd logtrip
(cd backend && npm install)
(cd frontend && npm install)
(cd contracts && npm install)   # 컨트랙트를 테스트하거나 배포할 때만
```

### 환경변수

```bash
cp backend/.env.example backend/.env
cp frontend/.env.local.example frontend/.env.local
```

`WALLET_MASTER_KEY`는 `openssl rand -base64 32`로 만듭니다. 변수 목록은 [docs/architecture.md](docs/architecture.md#환경변수)에 있습니다. 체인 변수가 없어도 서버는 뜨고, 이때 쿠폰 받기와 도장 고정만 꺼집니다.

### DB

```bash
createdb logtrip_dev
createdb logtrip_test
cd backend
npm run db:migrate
npm run sync:tourapi    # 장소 수집 (TourAPI 약 67회 호출, --dry-run으로 먼저 확인 가능)
```

### 실행

```bash
cd backend && npm run dev     # http://localhost:4000
```

```bash
cd frontend && npm run dev    # http://localhost:3000
```

백엔드는 첫 실행 때 CLIP 모델을 `backend/.model-cache/`에 내려받습니다.

## 테스트

```bash
cd backend && npm test             # logtrip_test DB에 마이그레이션 후 실행
```

```bash
cd contracts && npx hardhat test
```

```bash
cd frontend && npx tsc --noEmit && npx next build --no-lint
```

백엔드 테스트는 체인, IPFS, CLIP, 외부 API를 모두 가짜로 주입해서 네트워크 없이 돕니다. 프론트엔드는 테스트 없이 타입 검사와 빌드로 확인합니다.

## 배포된 컨트랙트

Base Sepolia (chainId 84532). 주소, ABI, 배포 블록은 `shared/`의 JSON이 기준입니다.

| 컨트랙트 | 주소 |
|---|---|
| LogTripCoupon | [`0x0280b3e1BE94691F823534d0c16dF838765E4014`](https://sepolia.basescan.org/address/0x0280b3e1BE94691F823534d0c16dF838765E4014) |
| StampAnchor | [`0xAf41C973641aBe911b2A558183371916c43bC11f`](https://sepolia.basescan.org/address/0xAf41C973641aBe911b2A558183371916c43bC11f) |

역할, 함수, 머클 잎 형식, 가스, 배포 방법은 [docs/contracts.md](docs/contracts.md)에 있습니다.

## 폴더 구조

```
logtrip/
├─ backend/     Express API. prisma/ 스키마, src/routes·services, data/ 수집·선별·배지 설정, scripts/
├─ frontend/    Next.js 앱. src/app 페이지, components, hooks, theme(지역·장르 색)
├─ contracts/   Hardhat 프로젝트. LogTripCoupon, StampAnchor, 테스트, Ignition 모듈
├─ shared/      배포된 컨트랙트의 주소와 ABI
└─ docs/        설계 문서와 스크린샷
```

## 문서

- [docs/v3-design.md](docs/v3-design.md): 기능 설계 (기준 문서)
- [docs/architecture.md](docs/architecture.md): 체크인·쿠폰·도장 고정 흐름, DB, 환경변수, 운영 명령
- [docs/contracts.md](docs/contracts.md): 컨트랙트 상세
- [docs/screenshots/](docs/screenshots/): 전체 화면 캡처

## 알려진 한계

- 위치는 브라우저가 보낸 GPS 좌표를 씁니다. 사진 판정, 중복 검사, 하루 상한으로 위조 비용을 높였지만 완벽히 막지는 못합니다.
- 사용자 지갑 키를 서버가 보관합니다. 마스터 키로 암호화하고 쿠폰 전송을 막아 피해 범위를 줄였습니다.
- 테스트넷(Base Sepolia)에만 배포했습니다.
- 카카오와 구글 계정은 서로 연결되지 않습니다.
- v2 데이터 파일과 스크립트 일부(`backend/data/locations.json`, `TravelLog`)가 아직 남아 있습니다.

## 이전 버전

v2는 Ethereum Sepolia에 체크인마다 방문을 기록하고 MetaMask로 가스비를 내는 구조였습니다. 코드와 문서는 태그 [`v2.0`](https://github.com/Lee-hanil/logtrip/tree/v2.0)에 있습니다.
