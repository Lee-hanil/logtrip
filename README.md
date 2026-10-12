# LogTrip v2 — GPS 인증 기반 온체인 여행 여권

> 이 문서는 v2(git 태그 `v2.0`) 기준입니다. v3 설계는 [docs/v3-design.md](docs/v3-design.md)를 보세요.

명소에 실제로 가서 GPS 인증을 통과해야 도장을 받는 여행 여권입니다. 도장은 Ethereum Sepolia의 `TravelLog` 컨트랙트에 지갑별로 기록되고, 지역 마스터 판정도 컨트랙트가 합니다.

- 개발 기간: 2026.9.25 ~ 10.18
- 네트워크: Ethereum Sepolia 테스트넷
- 명소 44곳, 지역 11곳(지역마다 4곳), 제휴 업체 11곳 (`backend/data/`)

---

## 1. 핵심 아이디어

- **가 본 곳만 도장.** 백엔드가 현재 위치와 명소 사이 거리를 Haversine 공식으로 계산하고, 명소별 허용 반경(100~300m) 안에 있을 때만 서명을 발급합니다. 컨트랙트는 이 서명이 있어야 방문을 기록합니다.
- **도장은 지갑에 영구 보관.** 방문 기록은 `TravelLog`의 `mapping(address => Visit[])`에 저장됩니다. 서비스 서버가 없어져도 지갑 주소만 있으면 누구나 `getVisits`로 조회할 수 있습니다.
- **지역 마스터는 컨트랙트가 판정.** 명소 등록 정보(지역별 비트마스크)와 사용자 방문 비트맵이 컨트랙트에 있어서, 지역 진행도(`getRegionProgress`)와 마스터 여부(`isRegionMaster`)를 프론트가 계산하지 않고 컨트랙트에서 그대로 읽습니다.
- **피드 공유는 선택.** 체크인할 때 "피드에 공유하기"를 켜거나 끌 수 있습니다(기본 켜짐). 끄면 장소 피드에 보이지 않을 뿐, 온체인 기록은 공개라서 누구나 조회할 수 있습니다. 앱 화면에도 이 점을 안내합니다.
- **NFT를 쓰지 않은 이유.** 도장은 사고팔거나 옮기는 자산이 아니라 "내가 그곳에 갔다"는 기록입니다. 거래가 목적이 아니므로 ERC-721/SBT 같은 토큰 표준 없이 방문 기록을 컨트랙트에 직접 구조체로 저장합니다. 토큰이 없으니 전송·판매로 남의 방문 기록을 갖는 일도 없습니다.

## 2. 주요 기능

| 기능 | 화면 | 내용 |
|---|---|---|
| 지도와 지역 칩 | `/` | Kakao 지도 전체 화면. 지역 색 스티커 핀, 줌아웃 시 클러스터링, 상단 지역 칩으로 지역 선택(선택 지역 명소만 표시하고 화면에 맞춰 이동), 하단 시트(접힘/카드/목록 3단)에서 명소 카드와 상세 |
| 체크인 | `/check-in/[id]` | GPS 위치 확인 → (사진을 골랐으면) 사진 업로드 → 백엔드 서명 발급 → 지갑으로 `recordVisit` 전송. 한 줄 기록은 필수, 사진은 선택, 피드 공유 여부 선택 |
| 디지털 여권 | `/passport` | 명소별 도장(재방문은 "×N"), 지역별 진행도와 지역 마스터 뱃지(컨트랙트 값), 마스터 뱃지 3개를 모으면 전국 일주 뱃지, 기록별 Etherscan 트랜잭션 링크 |
| 장소별 피드 | `/feed/[id]` | 지갑 없이도 누구나 볼 수 있는 명소별 방문 후기. `VisitRecorded` 이벤트 중 `shared=true`인 기록만 표시. 후기를 남기는 방법은 GPS 인증을 통과한 체크인뿐이며 별도 게시 기능은 없음 |
| 제휴 혜택 | `/benefits`, `/benefits/[partnerId]` | 연결된 명소를 방문한 지갑이 메시지에 서명하면, 백엔드가 서명과 온체인 `hasVisited`를 확인하고 6자리 코드(10분 유효)를 발급. 지갑·업체별로 한국 시간 하루 1회 |

## 3. 아키텍처

| 구성 요소 | 역할 |
|---|---|
| 프론트엔드 (`frontend/`, Next.js) | 지도·체크인·여권·피드·혜택 화면. MetaMask(injected)로 Sepolia 트랜잭션 전송, 컨트랙트 조회, `VisitRecorded` 이벤트 조회 |
| 백엔드 (`backend/`, Express, 포트 4000) | 명소·지역·제휴 데이터 제공, GPS 거리 검증과 방문 서명 발급, 사진 업로드 중계, 혜택 검증. 온체인 쓰기는 하지 않음 |
| 컨트랙트 (`contracts/`, `TravelLog.sol`) | 서명 검증 후 방문 기록 저장, nonce 재사용 방지, 지역 진행도·마스터 판정 |
| IPFS (Pinata) | 체크인 사진 저장. 백엔드가 public IPFS에 올리고 CID만 돌려주며, 온체인에는 CID 문자열만 기록 |
| Kakao Map | 지도 렌더링, 마커 클러스터링(`libraries=clusterer`). `NEXT_PUBLIC_KAKAO_KEY`가 있을 때만 SDK 로드 |

```mermaid
flowchart LR
  U[사용자 브라우저<br/>+ MetaMask] -->|GET /locations, /regions| B[백엔드<br/>Express]
  U -->|POST /upload 사진| B
  B -->|public 업로드| I[(IPFS<br/>Pinata)]
  U -->|POST /verify-visit| B
  U -->|recordVisit 트랜잭션| C[TravelLog<br/>Sepolia]
  U -->|getVisits, getRegionProgress,<br/>isRegionMaster, VisitRecorded 로그| C
  B -->|혜택 검증 시 hasVisited| C
  U -->|지도 SDK| K[Kakao Map]
  U -->|사진 보기 게이트웨이| I
```

### 체크인 흐름

```mermaid
sequenceDiagram
  autonumber
  participant F as 프론트엔드
  participant B as 백엔드
  participant P as Pinata IPFS
  participant W as MetaMask
  participant C as TravelLog (Sepolia)

  F->>F: GPS로 현재 위치 확인 (데모 모드면 데모 위치)
  opt 사진을 고른 경우
    F->>F: 긴 변 1280px, JPEG 품질 0.8로 축소
    F->>B: POST /upload (multipart, photo)
    B->>B: 5MB 제한, 매직 바이트로 jpeg/png/webp 확인
    B->>P: public 업로드
    P-->>B: CID
    B-->>F: { cid }
  end
  F->>B: POST /verify-visit { userAddress, locationId, lat, lng }
  B->>B: Haversine 거리 ≤ radiusMeter 확인 (밖이면 403)
  B->>B: 128비트 nonce, deadline = 지금 + 5분, EIP-191 서명
  B-->>F: { nonce, deadline, signature }
  F->>W: recordVisit(locationId, cid, memo, shared, nonce, deadline, signature)
  W->>C: 트랜잭션 전송 (가스비는 사용자 지갑)
  C->>C: deadline, nonce, 명소 등록, 서명자 확인
  C-->>F: VisitRecorded (지역을 처음 다 채웠으면 RegionCompleted)
```

사진 업로드를 서명 요청보다 먼저 하는 이유는 서명 유효시간이 5분이라서입니다.

## 4. 스마트 컨트랙트: TravelLog v2

`contracts/contracts/TravelLog.sol` · OpenZeppelin `Ownable2Step`, `Pausable`, `ECDSA`, `MessageHashUtils` 사용

### 상태 변수

| 이름 | 타입 | 설명 |
|---|---|---|
| `MAX_LOCATION_ID` | `uint256 constant = 255` | 등록 가능한 locationId 최댓값 (비트맵의 비트 위치) |
| `signer` | `address public` | 방문 서명을 발급하는 백엔드 주소 |
| `_visits` | `mapping(address => Visit[]) private` | 지갑별 방문 기록 (재방문 포함) |
| `isNonceUsed` | `mapping(address => mapping(uint256 => bool)) public` | 지갑별로 이미 쓴 nonce |
| `visitedBitmap` | `mapping(address => uint256) public` | 지갑별 방문 비트맵 (비트 위치 = locationId) |
| `regionMask` | `mapping(uint8 => uint256) public` | 지역별 명소 비트마스크 |
| `_regionOf` | `mapping(uint256 => uint8) private` | locationId → regionId (0 = 미등록) |

`Visit` 구조체: `uint32 locationId`, `uint64 timestamp`, `bool shared`(이 셋이 한 슬롯에 들어감), `string photoIPFS`(사진이 없으면 빈 문자열), `string memo`

### 함수

| 함수 | 권한 | 설명 |
|---|---|---|
| `recordVisit(locationId, photoIPFS, memo, shared, nonce, deadline, signature)` | 누구나, `whenNotPaused` | 서명 검증 후 방문 기록 저장, nonce 사용 처리, 방문 비트 설정 |
| `registerLocations(uint256[] locationIds, uint8[] regionIds)` | owner | 명소를 지역에 일괄 등록. 다른 지역에 있던 명소는 기존 마스크에서 빠짐 |
| `setSigner(address)` | owner | 서명 발급 주소 변경 (0 주소 거부) |
| `pause()` / `unpause()` | owner | 방문 기록만 멈춤/재개. 조회는 계속 됨 |
| `getVisitCount(user)` | view | 방문 기록 수 (재방문 포함) |
| `getVisit(user, index)` | view | index번째 기록 |
| `getVisits(user)` | view | 모든 기록 (기록 순) |
| `hasVisited(user, locationId)` | view | 한 번이라도 방문했는지 (255 초과면 false) |
| `regionOf(locationId)` | view | 명소의 지역 id (0 = 미등록) |
| `isRegionMaster(user, regionId)` | view | 지역의 모든 명소를 방문했는지 (명소 없는 지역은 false) |
| `getRegionProgress(user, regionId)` | view | `(visited, total)`, 서로 다른 명소 기준 |

`Ownable2Step`에서 오는 `transferOwnership` / `acceptOwnership` 등과 `Pausable`의 `paused()`도 있습니다.

### 이벤트

| 이벤트 | 발생 시점 |
|---|---|
| `VisitRecorded(address indexed user, uint256 indexed locationId, string photoIPFS, string memo, bool shared, uint64 timestamp)` | 방문 기록 시. 피드와 여권의 트랜잭션 링크가 이 이벤트를 조회 |
| `RegionCompleted(address indexed user, uint8 indexed regionId)` | 이 방문으로 지역의 모든 명소가 처음 채워졌을 때 |
| `LocationRegistered(uint256 indexed locationId, uint8 indexed regionId)` | 명소 등록·지역 이동 시 |
| `SignerUpdated(address indexed oldSigner, address indexed newSigner)` | 생성자와 `setSigner`에서 |

### 커스텀 에러

| 에러 | 의미 |
|---|---|
| `SignatureExpired()` | `block.timestamp > deadline` |
| `NonceUsed()` | 이 지갑이 이미 쓴 nonce |
| `InvalidSignature()` | 복원한 주소가 `signer`가 아니거나 서명 형식이 잘못됨 |
| `LocationNotRegistered(uint256 locationId)` | 등록되지 않은 명소 |
| `LocationIdOutOfRange(uint256 locationId)` | locationId > 255 |
| `InvalidRegion()` | regionId가 0 |
| `LengthMismatch()` | `registerLocations` 배열 길이 불일치 |
| `InvalidSignerAddress()` | signer로 0 주소 |
| `IndexOutOfBounds()` | `getVisit` 인덱스 범위 밖 |

### 서명 구조

백엔드(`backend/src/services/signer.ts`)는 다음 해시에 EIP-191 personal sign을 합니다.

```
keccak256(abi.encodePacked(user, locationId, nonce, deadline, chainId, contractAddress))
```

컨트랙트는 같은 해시를 `msg.sender`, `block.chainid`, `address(this)`로 다시 만들고 `MessageHashUtils.toEthSignedMessageHash` + `ECDSA.tryRecoverCalldata`로 서명자를 복원해 `signer`와 비교합니다.

| 서명에 넣은 값 | 막는 공격 |
|---|---|
| `user` (컨트랙트에서는 `msg.sender`) | 남의 서명을 가로채 내 지갑으로 제출하기 |
| `locationId` | 한 명소에서 받은 서명으로 다른 명소 기록하기 |
| `nonce` (128비트 난수, 지갑별 1회) | 같은 서명을 여러 번 제출하는 재전송 |
| `deadline` (발급 후 5분) | 오래전에 받아 둔 서명을 나중에 쓰기 |
| `chainId` | 다른 체인(예: 메인넷)에 같은 서명 재사용 |
| `contractAddress` | 같은 체인의 다른 배포(예: v1)에 같은 서명 재사용 |

`photoIPFS`, `memo`, `shared`는 서명 대상이 아닙니다. 사용자가 고르는 내용이라 백엔드가 보증할 대상이 아니기 때문입니다.

### 비트맵 지역 마스터 원리

- 명소 id(0~255)를 `uint256`의 비트 위치로 씁니다.
- `regionMask[regionId]`: 그 지역 명소의 비트를 켠 값. `registerLocations`가 만듭니다.
- `visitedBitmap[user]`: 사용자가 방문한 명소의 비트를 켠 값. 방문할 때 `bitmap |= 1 << locationId`.
- 마스터 판정: `visitedBitmap & regionMask == regionMask` (지역 비트가 모두 켜졌는지). 명소 수와 관계없이 비교 한 번입니다.
- 진행도: `popcount(visitedBitmap & regionMask)` / `popcount(regionMask)`.
- 같은 명소 재방문은 비트가 이미 켜져 있으므로 진행도를 바꾸지 않고, 기록 수만 늘어납니다.
- `RegionCompleted`는 새로 켠 비트로 지역이 다 찼을 때만 나옵니다. 마스터 여부의 기준 값은 이벤트가 아니라 `isRegionMaster`입니다.

온체인 regionId는 `backend/data/regions.json`의 순서 + 1입니다(강원 = 1 … 제주 = 11, 0은 미등록).

## 5. 배포 정보

`shared/TravelLog.json` 기준 (`npm run export:shared`가 Ignition 배포 기록에서 생성)

| 항목 | 값 |
|---|---|
| 네트워크 | Ethereum Sepolia (chainId 11155111) |
| 배포 ID | `sepolia-v2` |
| 컨트랙트 주소 | [`0xD49e92b74c52E7B1eA5E1eB298a5a6E618b80609`](https://sepolia.etherscan.io/address/0xD49e92b74c52E7B1eA5E1eB298a5a6E618b80609) |
| 배포 블록 | 11892336 (피드 이벤트 조회 시작점) |
| 백엔드 signer | `0xCb9419767D766A36f7515A40842c26367cf83a23` |

v1 배포 기록은 `contracts/ignition/deployments/chain-11155111/`에 남아 있습니다(주소 `0x5cc7312f0a38422A93240D35f31b200066b92771`). 앱은 v2만 사용합니다.

`shared/TravelLog.json`은 주소·배포 블록·체인 ID·signer·ABI의 단일 기준이고, 백엔드(`src/config.ts`)와 프론트(`src/config/contract.ts`)가 이 파일을 읽습니다.

## 6. 기술 스택

| 영역 | 기술 |
|---|---|
| 컨트랙트 | Solidity 0.8.34, Hardhat 3 (`hardhat-toolbox-viem`, Ignition), OpenZeppelin Contracts 5, viem |
| 백엔드 | Node.js, Express 4, TypeScript (ESM), viem, multer, express-rate-limit, Pinata SDK, dotenv |
| 프론트엔드 | Next.js 14 (App Router), React 18, wagmi 2, viem, TanStack Query 5, Tailwind CSS 3, lucide-react |
| 지도 | Kakao Maps JavaScript SDK (clusterer) |
| 저장소 | Ethereum Sepolia (방문 기록), IPFS via Pinata (사진) |
| 테스트 | `node:test` + viem (컨트랙트), `node:test` + supertest (백엔드) |

## 7. 폴더 구조

```
logtrip/
├─ contracts/                  Hardhat 3 프로젝트
│  ├─ contracts/TravelLog.sol  컨트랙트
│  ├─ test/                    TravelLog.ts (단위), BackendIntegration.ts (백엔드 연동)
│  ├─ ignition/                배포 모듈, parameters.json(signer), 배포 기록(v1, sepolia-v2)
│  └─ scripts/                 명소 등록, 배포 점검, shared 내보내기, 가스 측정
├─ backend/                    Express API
│  ├─ src/app.ts               라우트 (createApp)
│  ├─ src/services/            signer(서명), benefits(혜택 메모리 저장소), ipfs(Pinata), chain(hasVisited)
│  ├─ data/                    locations.json, regions.json, partners.json
│  ├─ scripts/                 verify-locations.ts (카카오 로컬 API로 좌표 점검)
│  ├─ test/                    api, benefits, data, upload
│  └─ dist/                    빌드 결과 (커밋됨, 컨트랙트 연동 테스트가 import)
├─ frontend/                   Next.js 앱
│  └─ src/
│     ├─ app/                  /, /check-in/[id], /passport, /feed/[id], /benefits, /benefits/[partnerId]
│     ├─ components/           shell(TopBar, BottomTabBar 등), map(칩, 시트, 카드), 도장·뱃지 스티커
│     ├─ hooks/                useLocations, useRegions, useMyVisits, useRegionProgress
│     ├─ config/               contract(shared 읽기), wagmi, demo
│     ├─ theme/regions.ts      지역 색
│     └─ utils/                visitLogs(이벤트 조회), ipfs, image(사진 축소), 지도 배치 계산
├─ shared/                     TravelLog.json, TravelLog.abi.json (배포 정보 단일 기준)
└─ docs/                       발표 자료, 기획서, v3 설계
```

루트에는 workspace가 없습니다. 각 폴더에서 따로 `npm install` 합니다.

## 8. 실행 방법

### 8-1. 컨트랙트 (`contracts/`)

```bash
cd contracts
npm install
npx hardhat compile
```

배포자 개인키와 RPC URL은 파일이 아니라 Hardhat keystore에 넣습니다.

```bash
npx hardhat keystore set SEPOLIA_RPC_URL
npx hardhat keystore set SEPOLIA_PRIVATE_KEY
```

| 명령 | 내용 |
|---|---|
| `npm run deploy:sepolia` | Ignition으로 배포 (배포 ID `sepolia-v2`, signer는 `ignition/parameters.json`) |
| `npm run register:sepolia` | `backend/data`의 명소를 `registerLocations`로 등록 (regionId = regions.json 순서 + 1). 이미 같은 지역에 등록된 명소는 건너뜀 |
| `npm run check:sepolia` | 읽기 전용 점검: signer, owner, paused, 지역별 마스크 |
| `npm run export:shared` | 배포 기록에서 `shared/TravelLog.json`, `TravelLog.abi.json` 생성 (`DEPLOYMENT_ID`, 기본 `sepolia-v2`) |

이미 배포된 v2를 그대로 쓴다면 배포·등록 단계는 필요 없습니다. 배포 순서와 주의점은 `contracts/README.md`에 있습니다.

### 8-2. 백엔드 (`backend/`)

```bash
cd backend
npm install
npm run dev      # tsx watch, http://localhost:4000
# 또는
npm run build && npm start
```

환경변수는 `backend/.env`가 있으면 그 파일을, 없으면 저장소 루트 `.env`를 읽습니다. 예시 파일은 `backend/.env.example`, `.env.example`입니다.

| 이름 | 필수 | 설명 |
|---|---|---|
| `SIGNER_PRIVATE_KEY` | 체크인에 필수 | 방문 서명 키. 주소가 컨트랙트 `signer`와 같아야 함 (시작할 때 자동 비교) |
| `PINATA_JWT` | 사진 업로드에 필수 | Pinata API JWT. 없으면 `/upload`가 500 |
| `PINATA_GATEWAY` | 선택 | Pinata 게이트웨이 도메인 (`https://` 없이) |
| `RPC_URL` | 선택 | 혜택 검증의 `hasVisited` 조회와 시작 점검용 Sepolia RPC. 기본 publicnode |
| `PORT` | 선택 | 기본 4000 |
| `CORS_ORIGIN` | 선택 | 추가로 허용할 프론트 주소. `http://localhost:3000`, `http://127.0.0.1:3000`은 항상 허용 |
| `UPLOAD_RATE_LIMIT_WINDOW_MS`, `UPLOAD_RATE_LIMIT_MAX` | 선택 | `/upload` 제한. 기본 IP당 10분에 5회 |
| `CONTRACT_ADDRESS`, `CHAIN_ID` | 선택 | `shared/TravelLog.json` 값을 덮어씀 (시작 로그에 경고) |
| `KAKAO_REST_KEY` | 스크립트 전용 | `npm run verify:locations`(명소 좌표 점검)에서만 사용 |

서버를 시작하면 서명 키와 온체인 signer가 같은지, 온체인 명소 등록이 `locations.json`과 같은지 점검해 로그로 남깁니다.

**API**

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/locations` | 명소 목록 |
| GET | `/regions` | 지역 목록 (regionId, 명소 수, 지도 중심·레벨) |
| POST | `/verify-visit` | GPS 검증 후 `{nonce, deadline, signature}` |
| POST | `/upload` | 사진 업로드 → `{cid}` |
| GET | `/partners` | 제휴 업체 목록 |
| GET | `/benefits/challenge` | 혜택용 일회용 서명 메시지 (5분 유효) |
| POST | `/benefits/verify` | 서명·하루 제한·`hasVisited` 확인 후 6자리 코드 |

전체 API에 IP당 1분 60회 제한이 걸려 있습니다.

### 8-3. 프론트엔드 (`frontend/`)

```bash
cd frontend
npm install
npm run dev      # http://localhost:3000
```

환경변수는 `frontend/.env.local`에 넣습니다(예시: `frontend/.env.local.example`).

| 이름 | 설명 |
|---|---|
| `NEXT_PUBLIC_BACKEND_URL` | 백엔드 주소. 기본 `http://localhost:4000` |
| `NEXT_PUBLIC_KAKAO_KEY` | Kakao 지도 JavaScript 키. 없으면 지도 SDK를 불러오지 않음 |
| `NEXT_PUBLIC_PINATA_GATEWAY` | 사진 표시용 게이트웨이 도메인 (`https://{값}/ipfs/{cid}`) |
| `NEXT_PUBLIC_RPC_URL` | 컨트랙트 조회·영수증 대기용 Sepolia RPC. 없으면 viem 기본 공용 RPC |
| `NEXT_PUBLIC_LOGS_RPC_URL` | 피드 이벤트(`getLogs`) 조회용 RPC. 기본 publicnode |
| `NEXT_PUBLIC_DEMO_MODE` | `true`면 데모 위치 사용 가능 |
| `NEXT_PUBLIC_CONTRACT_ADDRESS`, `NEXT_PUBLIC_DEPLOY_BLOCK` | `shared/TravelLog.json` 값을 덮어씀 (콘솔 경고) |

브라우저에 MetaMask가 있어야 하고, 지갑을 Sepolia 네트워크로 두고 Sepolia ETH로 가스비를 냅니다. 피드는 지갑 없이도 볼 수 있습니다.

### 8-4. 데모 모드

`NEXT_PUBLIC_DEMO_MODE=true`로 프론트를 실행하면 지도의 내 위치 버튼 옆에 "데모" 칩이 생기고, 체크인 화면에서 명소 좌표를 내 위치로 쓸 수 있습니다. 데모 위치는 `logtrip_mock_coords`(로컬 저장소)와 `?mockLat=&mockLng=`로 지도와 체크인이 함께 씁니다. 이 값이 `false`거나 없으면 두 화면 모두 이 값들을 무시하고 실제 GPS만 씁니다.

데모 모드는 프론트에서만 동작합니다. 백엔드는 받은 좌표로 똑같이 거리를 검증하고 서명하며, 컨트랙트에도 실제로 기록됩니다.

## 9. 테스트

| 패키지 | 개수 | 명령 |
|---|---|---|
| contracts | 21개 (`TravelLog.ts` 20, `BackendIntegration.ts` 1) | `cd contracts && npx hardhat test` |
| backend | 33개 (`api` 5, `benefits` 11, `data` 9, `upload` 8) | `cd backend && npm test` |

- 컨트랙트 테스트: 정상 기록, `shared` 저장, 사진 없는 기록, 미등록·범위 밖 명소, 지역 완성 이벤트, 재방문, 진행도·마스터, 지역 재등록, 일시정지, Ownable2Step, 권한, `setSigner`, 잘못된·형식 오류·만료·재사용·타인 서명 거부, 이벤트 필터링.
- `BackendIntegration.ts`는 `backend/dist/app.js`를 import하므로, 백엔드 코드를 바꿨다면 먼저 `backend`에서 `npm run build`를 실행하세요.
- 프론트엔드 테스트는 없습니다(`npm run lint`만 있음).

## 10. 가스 비교 (v1 → v2)

`recordVisit`의 `gasUsed`를 로컬 Hardhat 네트워크(기본 컴파일 프로필)에서 같은 조건으로 측정했습니다. 한 줄 기록은 20자(46바이트), 사진은 59자 CIDv1입니다. 측정 스크립트는 `contracts/scripts/measure-gas.ts`이고, 결과 기록(`gas-v1.txt`, `gas-v2.txt`)과 v1 측정 스크립트는 커밋 `94edeb1`의 `docs/ppt/`에 있습니다.

| 경우 | 사진 | v1 | v2 | 차이 |
|---|---|---:|---:|---:|
| 첫 방문 | 있음 | 285,870 | 271,715 | −14,155 (−5.0%) |
| | 없음 | 220,042 | 205,887 | −14,155 (−6.4%) |
| 두 번째 방문 (다른 명소) | 있음 | 268,770 | 237,515 | −31,255 (−11.6%) |
| | 없음 | 202,930 | 171,675 | −31,255 (−15.4%) |
| 같은 명소 재방문 | 있음 | 248,870 | 232,281 | −16,589 (−6.7%) |
| | 없음 | 183,030 | 166,441 | −16,589 (−9.1%) |
| 지역을 완성하는 방문 | 있음 | 268,770 | 239,059 | −29,711 (−11.1%) |
| | 없음 | 202,942 | 173,231 | −29,711 (−14.6%) |

v2는 `shared` 저장, 지역 판정, `RegionCompleted` 이벤트가 더해졌는데도 모든 경우에 덜 씁니다. 주요 이유는 `locationId`·`timestamp`·`shared`를 한 슬롯에 묶은 구조체와, 명소별 `mapping(uint256 => bool)` 대신 지갑당 `uint256` 비트맵 하나를 쓰는 방문 표시입니다. v1에는 지역 개념이 없어서 v1의 "지역을 완성하는 방문"은 새 명소 방문과 같은 동작입니다.

## 11. 알려진 한계

- **클라이언트 GPS 위조.** 백엔드는 브라우저가 보낸 `lat`, `lng`를 그대로 믿고 거리만 계산합니다. 브라우저 위치를 조작하거나 API를 직접 호출하면 현장에 없어도 서명을 받을 수 있습니다. 데모 모드도 같은 원리입니다.
- **사용자가 가스비 부담.** 체크인마다 사용자가 MetaMask로 `recordVisit` 트랜잭션을 보내고 가스비를 냅니다(위 측정 기준 약 17만~29만 gas). 지갑과 테스트 ETH가 없으면 도장을 받을 수 없습니다.
- **업로드 엔드포인트.** `POST /upload`는 인증 없이 열려 있어서, IP당 10분 5회·5MB 제한 안에서는 누구나 public IPFS에 이미지를 올릴 수 있습니다. 올린 사진은 public IPFS에 남습니다.
- **서명 키 단일 장애점.** 모든 방문 서명이 백엔드의 `SIGNER_PRIVATE_KEY` 하나에서 나옵니다. 키가 유출되면 어떤 지갑이든 어느 명소든 기록할 수 있습니다. 대응 수단은 owner의 `pause()`와 `setSigner()`뿐이고, 이미 기록된 위조 방문은 되돌릴 수 없습니다.
- **혜택 코드 위조.** 6자리 코드는 백엔드가 발급만 하고 저장하지 않으며, 가게가 코드를 확인하는 API가 없습니다. 가게는 손님 화면을 눈으로 보고 판단해야 하므로, 화면을 흉내 내면 구분하기 어렵습니다. 또 혜택 상태(챌린지, 하루 1회 기록)는 메모리에만 있어 서버를 재시작하면 초기화됩니다.

## 12. 다음 버전 (v3) 예고

10월 12일 멘토링 피드백을 반영해 v3에서는 구조를 바꿉니다. 도장은 매번 온체인에 쓰지 않고 서버 DB에 가볍게 저장하며(도장 증명용으로 하루 한 번 머클 루트만 온체인에 고정), 돈의 가치가 있는 쿠폰만 온체인에 올립니다. MetaMask 대신 카카오·구글 소셜 로그인으로 들어오고 지갑은 서버가 만들어 보관하며, 가스비는 운영자가 대납해 사용자는 지갑도 가스비도 몰라도 되게 합니다. 명소도 지금의 44곳 JSON에서 한국관광공사 TourAPI 기반의 전국 관광지와 축제로 넓힐 예정입니다. 설계 초안은 `docs/v3-design.md`에 있습니다.
