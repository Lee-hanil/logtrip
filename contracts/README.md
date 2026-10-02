# LogTrip Contracts (Hardhat 3 + Viem)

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
# 컨트랙트 컴파일
npx hardhat compile

# 단위 테스트 실행 (Viem 기반 8개 테스트)
npx hardhat test
```

---

## 3. Sepolia 배포 (Hardhat Ignition)

`TravelLog` 컨트랙트는 배포 시 생성자 인자로 GPS 검증 백엔드의 `signer` 주소를 전달받습니다.
기본 signer 주소(`0xCb9419767D766A36f7515A40842c26367cf83a23`)가 설정되어 있습니다.

```shell
# 기본 배포 명령어
npx hardhat ignition deploy ./ignition/modules/TravelLog.ts --parameters ./ignition/parameters.json --network sepolia

# 또는 npm 스크립트 실행
npm run deploy:sepolia
```

### 파라미터 변경 배포
`signer` 주소를 변경하려면 `ignition/parameters.json`을 수정하거나 명령줄 인자로 전달할 수 있습니다:
```json
{
  "TravelLogModule": {
    "signer": "0xCb9419767D766A36f7515A40842c26367cf83a23"
  }
}
```

---

## 4. ABI 및 배포 주소 내보내기 (shared/ 디렉토리)

배포가 완료되면 프론트엔드 및 백엔드에서 공용으로 참조할 수 있도록 컨트랙트 주소와 ABI를 프로젝트 루트의 `shared/` 폴더로 내보냅니다:

```shell
npx hardhat run scripts/export-deployment.ts
# 또는
npm run export:shared
```

- 생성되는 파일:
  - `shared/TravelLog.json`: 컨트랙트명, 배포 주소, 네트워크, 체인 ID, signer, ABI 전체 포함
  - `shared/TravelLog.abi.json`: 순수 ABI 배열
