# LogTrip Contracts (Hardhat 3 + Viem)

> 이 문서는 v2(`TravelLog`, Ethereum Sepolia, git 태그 `v2.0`) 기준입니다. v3 컨트랙트는 [docs/v3-design.md](../docs/v3-design.md) 8장을 보세요.

Ethereum Sepolia 테스트넷 기반 온체인 여행 기록 스마트 컨트랙트 `TravelLog.sol` 프로젝트입니다.

---

## 1. 사전 준비 (Hardhat Keystore 설정)

RPC URL과 배포자 개인키는 보안을 위해 코드나 파일에 저장하지 않고 Hardhat의 **Keystore**를 통해 안전하게 관리합니다.

```shell
# 1. Sepolia RPC URL 등록 (예: Alchemy, Infura 등)
npx hardhat keystore set SEPOLIA_RPC_URL

# 2. Sepolia 배포자 계정 개인키 등록 (0x 접두사 포함 또는 미포함)
npx hardhat keystore set SEPOLIA_PRIVATE_KEY
```

> **참고**: 설정된 키 목록은 `npx hardhat keystore list`로 확인할 수 있습니다.

---

## 2. 컴파일 및 테스트

```shell
npx hardhat compile
npx hardhat test          # TravelLog 단위 테스트 + 백엔드 연동 테스트 (먼저 backend에서 npm run build)
```

---

## 3. 배포 정보의 단일 기준: `shared/TravelLog.json`

배포할 때 바뀌는 값은 모두 `shared/TravelLog.json` 한 곳에 모입니다. 백엔드(`backend/src/config.ts`)와 프론트(`frontend/src/config/contract.ts`)는 이 파일만 읽습니다.

| 필드 | 내용 | 출처 (export 스크립트가 Ignition 배포 기록에서 읽음) |
|---|---|---|
| `address` | 컨트랙트 주소 | `deployed_addresses.json` |
| `deployBlock` | 배포 블록 (피드 이벤트 조회 시작점) | `journal.jsonl`의 배포 트랜잭션 영수증 |
| `chainId` | 체인 ID | `journal.jsonl` |
| `signer` | 배포 시 넣은 백엔드 서명 주소 | `journal.jsonl`의 생성자 인자 |
| `abi` | 실제 배포된 ABI | 배포 폴더의 `artifacts/TravelLogModule#TravelLog.json` |
| `deploymentId` | Ignition 배포 ID | 실행 시 `DEPLOYMENT_ID` (기본 `sepolia-v2`) |

환경변수 `CONTRACT_ADDRESS`, `CHAIN_ID`(백엔드), `NEXT_PUBLIC_CONTRACT_ADDRESS`, `NEXT_PUBLIC_DEPLOY_BLOCK`(프론트)은 지정했을 때만 이 값을 덮어쓰고, 덮어쓰면 백엔드 시작 로그와 브라우저 콘솔에 경고가 나옵니다.

---

## 4. v2 배포 순서 (Sepolia)

v2는 새 배포 ID `sepolia-v2`로 배포해서 v1 배포 기록(`ignition/deployments/chain-11155111`)과 섞이지 않습니다. signer는 `ignition/parameters.json`의 값(지금 v1 온체인 signer와 같은 `0xCb9419767D766A36f7515A40842c26367cf83a23`)을 씁니다. 배포 키와 RPC는 Hardhat keystore의 `SEPOLIA_PRIVATE_KEY`, `SEPOLIA_RPC_URL`을 씁니다. 네트워크 명령마다 keystore 비밀번호를 묻습니다.

```shell
cd contracts

# 0. 준비: keystore 키 확인, 컴파일, 테스트 (배포 계정에 Sepolia ETH 필요)
npx hardhat keystore list
npx hardhat compile
npx hardhat test

# 1. 배포 (Ignition이 확인을 물으면 y)
npm run deploy:sepolia

# 2. 명소 등록: backend/data의 locations.json, regions.json을 읽어 registerLocations 호출
#    regionId = regions.json 순서 + 1 (강원=1 … 제주=11, 0은 컨트랙트에서 "미등록")
#    이미 같은 지역으로 등록된 명소는 건너뛰므로 다시 실행해도 안전. 끝나면 지역별 검사 표 출력
npm run register:sepolia

# 3. 확인 (읽기만 함): signer, owner, paused, 지역별 regionMask 비트 수 = 명소 수, 명소별 regionOf
npm run check:sepolia

# 4. 앱 전환: 프론트·백엔드를 v2 ABI에 맞게 바꾼 뒤에 실행
npm run export:shared
npm run check:sepolia     # shared/TravelLog.json이 v2를 가리키는지 다시 확인
```

> **주의**: 4번 `export:shared`를 실행하면 `shared/TravelLog.json`이 v2 주소와 ABI로 바뀌고, 백엔드와 프론트가 바로 v2를 씁니다. 프론트가 아직 v1 기준(`recordVisit` 인자, `VisitRecorded` 이벤트, 에러 문자열)이면 체크인과 피드가 깨지므로, 프론트 v2 반영 전에는 1~3번까지만 실행하세요. 그동안 앱은 v1을 계속 씁니다. export 후에는 백엔드를 재시작하고 프론트를 다시 빌드하세요.

v1 정보로 되돌리려면 `DEPLOYMENT_ID=chain-11155111 npm run export:shared`를 실행합니다.

### signer 변경
배포 전이면 `ignition/parameters.json`의 `TravelLogModule.signer`를 바꿉니다. 배포 후에는 owner가 `setSigner`를 호출하고, `npm run check:sepolia`로 온체인 signer를 확인한 뒤 백엔드 `SIGNER_PRIVATE_KEY`와 맞춥니다.
