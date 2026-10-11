# LogTrip
Web3 기반 온체인 여행 기록 & 신뢰형 여행 SNS

- GPS 위치 검증 → TravelLog.sol 온체인 방문 기록 → 디지털 여권/스탬프 UI → 피드는 누구나 볼 수 있고, 후기는 GPS 인증을 통과한 체크인으로만 남길 수 있다
- 개발 기간: 2026.9.25 ~ 10.18

## 구조
- `contracts/` : Solidity + Hardhat 3 (Sepolia 테스트넷)
- `backend/` : Node.js Express (GPS 검증 API & 서명 발급)
- `frontend/` : Next.js + Tailwind (여행 기록 UI & SNS)
- `shared/` : 배포된 컨트랙트 주소 및 ABI (공용 JSON)

---

## 스마트 컨트랙트 배포 (Sepolia)

### 1. Keystore 환경변수 설정
개인키와 RPC URL은 보안을 위해 파일에 저장하지 않고 Hardhat keystore를 사용합니다:
```bash
cd contracts
npx hardhat keystore set SEPOLIA_RPC_URL
npx hardhat keystore set SEPOLIA_PRIVATE_KEY
```

### 2. Sepolia 배포 (Hardhat Ignition)
```bash
cd contracts
npx hardhat ignition deploy ./ignition/modules/TravelLog.ts --parameters ./ignition/parameters.json --network sepolia
```

### 3. ABI 및 주소 내보내기 (shared/)
배포 완료 후 프론트엔드/백엔드 공유를 위해 아래 스크립트를 실행합니다:
```bash
cd contracts
npm run export:shared
```
`shared/TravelLog.json` 및 `shared/TravelLog.abi.json`이 자동 생성/업데이트됩니다.
