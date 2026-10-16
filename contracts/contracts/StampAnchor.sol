// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/// @title StampAnchor
/// @notice 하루 한 번 그날(KST) 찍힌 도장들의 머클 루트를 고정한다. 도장 자체는 DB에 있고, 여기에는 루트만 둔다.
/// @dev 잎은 백엔드 @openzeppelin/merkle-tree StandardMerkleTree 규칙(이중 해시)으로 만든다:
///      leaf = keccak256(bytes.concat(keccak256(abi.encode(stampId, placeId, wallet, stampedAt, photoCidHash))))
///      잎에는 바뀌지 않는 값만 넣고 개인정보(이름·닉네임·좌표)는 넣지 않는다.
///      트랜잭션은 운영자 MINTER 지갑(ANCHOR_ROLE)이 보낸다. 한 번 고정한 날은 바꿀 수 없다.
contract StampAnchor is AccessControl {
    /// @notice 루트 고정 (백엔드 MINTER 지갑에 부여)
    bytes32 public constant ANCHOR_ROLE = keccak256("ANCHOR_ROLE");

    /// @notice 하루치 고정 기록 (슬롯 1 = root, 슬롯 2 = leafCount·anchoredAt)
    struct DayRoot {
        bytes32 root;
        uint32 leafCount;
        uint40 anchoredAt;
    }

    /// @notice dayId(KST 날짜 YYYYMMDD) => 고정 기록. 고정 안 된 날은 root가 0
    mapping(uint32 => DayRoot) public roots;

    /// @notice 그날 루트를 고정했을 때
    /// @param dayId KST 날짜 YYYYMMDD
    /// @param root 머클 루트
    /// @param leafCount 그날 도장 수 (잎 수)
    /// @param timestamp 고정한 블록 시각
    event Anchored(uint32 indexed dayId, bytes32 root, uint32 leafCount, uint40 timestamp);

    /// @notice 이미 고정한 날 (같은 날은 한 번만)
    error AlreadyAnchored(uint32 dayId);
    /// @notice 루트가 0
    error EmptyRoot();
    /// @notice 잎이 0개 (도장이 없는 날은 고정하지 않음)
    error EmptyDay();
    /// @notice YYYYMMDD 형식이 아님 (월 1~12, 일 1~31)
    error InvalidDayId(uint32 dayId);
    /// @notice 0 주소
    error InvalidAddress();

    /// @param admin DEFAULT_ADMIN_ROLE (역할 관리)
    /// @param anchorer ANCHOR_ROLE (백엔드 MINTER 지갑)
    constructor(address admin, address anchorer) {
        if (admin == address(0) || anchorer == address(0)) revert InvalidAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(ANCHOR_ROLE, anchorer);
    }

    /// @notice 그날 도장들의 머클 루트를 고정한다
    /// @param dayId KST 날짜 YYYYMMDD
    /// @param root 머클 루트 (0이면 거부)
    /// @param leafCount 잎 수 (0이면 거부)
    function anchor(uint32 dayId, bytes32 root, uint32 leafCount) external onlyRole(ANCHOR_ROLE) {
        _checkDayId(dayId);
        if (root == bytes32(0)) revert EmptyRoot();
        if (leafCount == 0) revert EmptyDay();
        if (roots[dayId].root != bytes32(0)) revert AlreadyAnchored(dayId);

        uint40 nowTs = uint40(block.timestamp);
        roots[dayId] = DayRoot({root: root, leafCount: leafCount, anchoredAt: nowTs});
        emit Anchored(dayId, root, leafCount, nowTs);
    }

    /// @notice 잎이 그날 고정된 루트에 들어 있는지 확인한다 (고정 안 된 날은 false)
    /// @param dayId KST 날짜 YYYYMMDD
    /// @param leaf StandardMerkleTree 잎 해시
    /// @param proof 증명 (StandardMerkleTree.getProof)
    function verify(uint32 dayId, bytes32 leaf, bytes32[] calldata proof) external view returns (bool) {
        bytes32 root = roots[dayId].root;
        if (root == bytes32(0)) return false;
        return MerkleProof.verifyCalldata(proof, root, leaf);
    }

    function _checkDayId(uint32 dayId) private pure {
        uint32 month = (dayId / 100) % 100;
        uint32 day = dayId % 100;
        if (dayId < 20000101 || dayId > 99991231 || month == 0 || month > 12 || day == 0 || day > 31) {
            revert InvalidDayId(dayId);
        }
    }
}
