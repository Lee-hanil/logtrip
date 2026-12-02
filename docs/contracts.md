# 스마트 컨트랙트

Solidity 0.8.34, OpenZeppelin Contracts 5.6.1, Hardhat 3 + viem. 두 컨트랙트 모두 커스텀 에러를 쓰고, 역할은 `AccessControl`로 나눕니다. 소스는 `contracts/contracts/`, 테스트는 `contracts/test/`에 있습니다.

## 배포 (Base Sepolia, chainId 84532)

| 컨트랙트 | 주소 | 배포 블록 | 메타데이터 |
|---|---|---|---|
| LogTripCoupon | [`0x0280b3e1BE94691F823534d0c16dF838765E4014`](https://sepolia.basescan.org/address/0x0280b3e1BE94691F823534d0c16dF838765E4014) | 48058539 | [`shared/LogTripCoupon.json`](../shared/LogTripCoupon.json) |
| StampAnchor | [`0xAf41C973641aBe911b2A558183371916c43bC11f`](https://sepolia.basescan.org/address/0xAf41C973641aBe911b2A558183371916c43bC11f) | 48095671 | [`shared/StampAnchor.json`](../shared/StampAnchor.json) |

`shared/*.json`이 주소, ABI, 체인 ID, 배포 블록, 역할 주소의 단일 기준입니다. 백엔드는 이 파일을 읽습니다.

### 역할 지갑

| 역할 | 주소 | 권한 | 키 위치 |
|---|---|---|---|
| ADMIN | [`0x6343d1ef7df1CE7B4b13D647d4397f78ccC4E71C`](https://sepolia.basescan.org/address/0x6343d1ef7df1CE7B4b13D647d4397f78ccC4E71C) | 두 컨트랙트의 `DEFAULT_ADMIN_ROLE`, `pause`, `setURI` | Hardhat keystore |
| MINTER | [`0x2D68A6d0B6bD7C587e7BbB302f9a6a72A04308d2`](https://sepolia.basescan.org/address/0x2D68A6d0B6bD7C587e7BbB302f9a6a72A04308d2) | `CAMPAIGN_ROLE`, `MINTER_ROLE`, StampAnchor `ANCHOR_ROLE` | `backend/.env` |
| REDEEMER | [`0x63CfB2b5A491255B8D8b059817044D52cB223416`](https://sepolia.basescan.org/address/0x63CfB2b5A491255B8D8b059817044D52cB223416) | `REDEEMER_ROLE` | `backend/.env` |

## LogTripCoupon

`contracts/contracts/LogTripCoupon.sol`. ERC1155 + AccessControl + Pausable. **토큰 ID 하나가 캠페인 하나**이고, DB 캠페인 id와 같습니다.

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

등급(`tier`)은 0 LIGHT, 1 MEAL, 2 STAY, 3 SPECIAL입니다. 발자국 비용은 온체인에 두지 않습니다.

## StampAnchor

`contracts/contracts/StampAnchor.sol`. AccessControl만 씁니다. `ANCHOR_ROLE`은 새 키 없이 기존 MINTER 지갑에 줍니다.

| 함수 | 권한 | 설명 |
|---|---|---|
| `anchor(uint32 dayId, bytes32 root, uint32 leafCount)` | ANCHOR | KST 날짜(`YYYYMMDD`)별 루트를 한 번만 고정. 두 번째는 `AlreadyAnchored` |
| `verify(dayId, leaf, proof)` | view | OZ `MerkleProof.verifyCalldata`. 고정하지 않은 날은 false |
| `roots(dayId)` | view | `(root, leafCount, anchoredAt)` |

### 머클 잎

OpenZeppelin `StandardMerkleTree` 형식입니다. 정의는 [`backend/src/services/stampLeaf.ts`](../backend/src/services/stampLeaf.ts) 한 곳에만 있고, 컨트랙트 테스트도 같은 규칙을 씁니다.

```
leaf = keccak256(bytes.concat(keccak256(abi.encode(
  uint256 stampId,       // DB 도장 id
  uint256 placeId,       // DB 장소 id
  address wallet,        // 사용자 서버 지갑 (없으면 0 주소)
  uint64  stampedAt,     // stamps.created_at (초)
  bytes32 photoCidHash   // keccak256(utf8(IPFS CID)), 사진이 없으면 0
))))
```

인증 상태, 발자국, 메모, 공유 여부처럼 나중에 바뀌는 값과 닉네임, 좌표 같은 개인정보는 잎에 넣지 않습니다. 입력을 stampId 순으로 정렬하고 라이브러리가 잎을 해시 순으로 정렬하므로, 같은 날은 항상 같은 루트가 나옵니다.

## 보안 설계

- **역할 분리:** 발급(MINTER), 소각(REDEEMER), 관리(ADMIN) 키가 따로입니다. MINTER 키가 새도 쿠폰을 소각하거나 역할을 바꿀 수 없고, ADMIN은 `pause`로 발급·바꾸기·사용을 멈출 수 있습니다.
- **거래 차단:** 사용자 간 전송은 `_update`에서 `TransferNotAllowed`로, 승인은 `ApprovalNotAllowed`로 revert합니다. 쿠폰은 판매용 NFT가 아니라 바우처입니다.
- **멱등성:** `claimId`, `swapId`, `redeemId`는 `coupon_ops`의 id에서 만든 `bytes32`이고 한 번만 쓸 수 있습니다(`OperationAlreadyUsed`). revert된 호출은 id를 소모하지 않습니다. 백엔드는 재시도할 때 이 에러를 성공으로 보고, 다른 id로 다시 보내지 않습니다.
- **기간 검사:** 발급과 바꾸기는 `startsAt ≤ now < endsAt`, 사용은 `redeemEndsAt`까지만 됩니다. 수량은 `SoldOut`으로 막습니다.
- **증명:** 하루 루트는 한 번만 쓸 수 있고(`AlreadyAnchored`), 빈 루트(`EmptyRoot`)와 빈 날(`EmptyDay`)은 거부합니다. 백엔드는 다시 보낼 때 `roots(dayId)`를 읽어 같은 루트인지 확인합니다.

## 가스

`gasUsed`, 로컬 Hardhat, production 컴파일 프로필(2026-10-16). `npm run gas:coupon`, `npm run gas:anchor`로 다시 잴 수 있습니다.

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

## 배포하기

```bash
cd contracts
npx hardhat keystore set BASE_SEPOLIA_RPC_URL
npx hardhat keystore set BASE_SEPOLIA_ADMIN_KEY
npm run fund:base-sepolia    # Sepolia ETH를 역할 지갑 3개로 브리지 (y 확인)
npm run deploy:coupon        # LogTripCoupon 배포 + 역할 확인 + shared/ 내보내기 (y 확인)
npm run deploy:anchor        # StampAnchor 배포, ANCHOR_ROLE = MINTER (y 확인)
npm run export:coupon        # 배포 기록 → shared/LogTripCoupon.json
npm run export:anchor        # 배포 기록 → shared/StampAnchor.json
```

배포 스크립트는 MINTER·REDEEMER 주소를 `backend/.env`의 키에서 계산하고, 주소만 출력합니다. 이미 배포된 주소를 쓴다면 이 단계는 필요 없습니다.
