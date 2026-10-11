// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

/// @title TravelLog v2
/// @notice GPS 인증을 통과한 방문을 지갑별로 영구 기록하는 여행 스탬프북. NFT를 쓰지 않고 기록을 직접 저장한다.
/// @dev 방문 기록에는 백엔드 signer의 EIP-191 서명이 필요하다. 서명 대상은
///      keccak256(abi.encodePacked(msg.sender, locationId, nonce, deadline, block.chainid, address(this)))로 v1과 같다.
///      shared는 사용자의 선택이라 서명 대상에 넣지 않는다. 온체인 데이터는 shared와 관계없이 누구나 읽을 수 있으며,
///      shared는 앱 피드에 보여줄지 정하는 표시일 뿐이다.
contract TravelLog is Ownable2Step, Pausable {
    /// @notice 한 번의 방문 기록. 첫 슬롯에 locationId, timestamp, shared가 함께 들어간다.
    struct Visit {
        uint32 locationId;
        uint64 timestamp;
        bool shared;
        string photoIPFS;
        string memo;
    }

    /// @notice 등록할 수 있는 locationId의 최댓값 (방문 비트맵의 비트 위치)
    uint256 public constant MAX_LOCATION_ID = 255;

    /// @notice 방문 서명을 발급하는 백엔드 주소
    address public signer;

    mapping(address => Visit[]) private _visits;

    /// @notice 사용자별로 이미 쓴 서명 nonce
    mapping(address => mapping(uint256 => bool)) public isNonceUsed;

    /// @notice 사용자별 방문 비트맵. 비트 위치 = locationId
    mapping(address => uint256) public visitedBitmap;

    /// @notice 지역별 명소 비트마스크. 비트 위치 = locationId
    mapping(uint8 => uint256) public regionMask;

    // locationId => regionId (0 = 미등록)
    mapping(uint256 => uint8) private _regionOf;

    /// @notice 방문이 기록됐을 때
    /// @param user 방문한 지갑
    /// @param locationId 명소 id
    /// @param photoIPFS 사진 CID (사진이 없으면 빈 문자열)
    /// @param memo 한 줄 기록
    /// @param shared 피드 공유 여부 (사용자 선택)
    /// @param timestamp 기록된 블록 시각
    event VisitRecorded(
        address indexed user,
        uint256 indexed locationId,
        string photoIPFS,
        string memo,
        bool shared,
        uint64 timestamp
    );

    /// @notice 방문으로 한 지역의 모든 명소가 채워졌을 때.
    /// @dev 지역을 완성한 뒤 owner가 그 지역에 명소를 추가하고 사용자가 다시 완성하면 한 번 더 나올 수 있다.
    ///      owner가 마스크에서 명소를 빼서 완성 상태가 된 경우에는 나오지 않는다. 기준 값은 isRegionMaster.
    /// @param user 지역을 완성한 지갑
    /// @param regionId 완성한 지역
    event RegionCompleted(address indexed user, uint8 indexed regionId);

    /// @notice 명소가 지역에 등록(또는 다른 지역으로 이동)됐을 때
    /// @param locationId 명소 id
    /// @param regionId 등록된 지역
    event LocationRegistered(uint256 indexed locationId, uint8 indexed regionId);

    /// @notice 서명 발급 주소가 바뀌었을 때
    /// @param oldSigner 이전 주소
    /// @param newSigner 새 주소
    event SignerUpdated(address indexed oldSigner, address indexed newSigner);

    /// @notice 서명 유효시간(deadline)이 지났다
    error SignatureExpired();
    /// @notice 이미 쓴 nonce다
    error NonceUsed();
    /// @notice signer가 서명하지 않았거나 서명 형식이 잘못됐다
    error InvalidSignature();
    /// @notice 등록되지 않은 명소다
    error LocationNotRegistered(uint256 locationId);
    /// @notice locationId가 0~255 범위를 벗어났다
    error LocationIdOutOfRange(uint256 locationId);
    /// @notice regionId는 1 이상이어야 한다 (0은 미등록을 뜻함)
    error InvalidRegion();
    /// @notice 배열 길이가 서로 다르다
    error LengthMismatch();
    /// @notice signer 주소로 0 주소는 쓸 수 없다
    error InvalidSignerAddress();
    /// @notice 방문 기록 인덱스가 범위를 벗어났다
    error IndexOutOfBounds();

    /// @param initialSigner 처음 쓸 백엔드 서명 주소
    constructor(address initialSigner) Ownable(msg.sender) {
        if (initialSigner == address(0)) revert InvalidSignerAddress();
        signer = initialSigner;
        emit SignerUpdated(address(0), initialSigner);
    }

    // ───────────────────────── owner 관리 ─────────────────────────

    /// @notice 서명 발급 주소를 바꾼다 (owner 전용)
    /// @param newSigner 새 백엔드 서명 주소
    function setSigner(address newSigner) external onlyOwner {
        if (newSigner == address(0)) revert InvalidSignerAddress();
        emit SignerUpdated(signer, newSigner);
        signer = newSigner;
    }

    /// @notice 명소들을 지역에 일괄 등록한다 (owner 전용). 이미 다른 지역에 있던 명소는 기존 지역 마스크에서 빠진다.
    /// @param locationIds 명소 id 목록 (0~255)
    /// @param regionIds 각 명소의 지역 id 목록 (1~255)
    function registerLocations(uint256[] calldata locationIds, uint8[] calldata regionIds) external onlyOwner {
        if (locationIds.length != regionIds.length) revert LengthMismatch();

        for (uint256 i = 0; i < locationIds.length; i++) {
            uint256 locationId = locationIds[i];
            uint8 regionId = regionIds[i];
            if (locationId > MAX_LOCATION_ID) revert LocationIdOutOfRange(locationId);
            if (regionId == 0) revert InvalidRegion();

            uint256 bit = 1 << locationId;
            uint8 previous = _regionOf[locationId];
            if (previous != 0 && previous != regionId) {
                regionMask[previous] &= ~bit;
            }
            regionMask[regionId] |= bit;
            _regionOf[locationId] = regionId;
            emit LocationRegistered(locationId, regionId);
        }
    }

    /// @notice 방문 기록을 멈춘다 (owner 전용). 조회는 계속 된다.
    function pause() external onlyOwner {
        _pause();
    }

    /// @notice 방문 기록을 다시 연다 (owner 전용)
    function unpause() external onlyOwner {
        _unpause();
    }

    // ───────────────────────── 방문 기록 ─────────────────────────

    /// @notice 백엔드 서명을 확인한 뒤 방문을 기록한다. 일시정지 중에는 막힌다.
    /// @param locationId 명소 id (등록된 0~255)
    /// @param photoIPFS 사진 CID (사진이 없으면 빈 문자열)
    /// @param memo 한 줄 기록
    /// @param shared 피드 공유 여부 (서명 대상 아님)
    /// @param nonce 백엔드가 발급한 1회용 nonce
    /// @param deadline 서명 만료 시각 (unix seconds)
    /// @param signature 백엔드 signer의 EIP-191 서명
    function recordVisit(
        uint256 locationId,
        string calldata photoIPFS,
        string calldata memo,
        bool shared,
        uint256 nonce,
        uint256 deadline,
        bytes calldata signature
    ) external whenNotPaused {
        uint8 regionId = _verifyVisit(locationId, nonce, deadline, signature);
        isNonceUsed[msg.sender][nonce] = true;

        uint64 currentTimestamp = uint64(block.timestamp);
        _visits[msg.sender].push(
            Visit({
                locationId: uint32(locationId),
                timestamp: currentTimestamp,
                shared: shared,
                photoIPFS: photoIPFS,
                memo: memo
            })
        );
        emit VisitRecorded(msg.sender, locationId, photoIPFS, memo, shared, currentTimestamp);

        _markVisited(regionId, locationId);
    }

    // deadline, nonce, 명소 등록, 서명을 차례로 확인하고 명소의 지역을 돌려준다
    function _verifyVisit(
        uint256 locationId,
        uint256 nonce,
        uint256 deadline,
        bytes calldata signature
    ) private view returns (uint8 regionId) {
        if (block.timestamp > deadline) revert SignatureExpired();
        if (isNonceUsed[msg.sender][nonce]) revert NonceUsed();
        if (locationId > MAX_LOCATION_ID) revert LocationIdOutOfRange(locationId);
        regionId = _regionOf[locationId];
        if (regionId == 0) revert LocationNotRegistered(locationId);

        bytes32 messageHash = keccak256(
            abi.encodePacked(msg.sender, locationId, nonce, deadline, block.chainid, address(this))
        );
        (address recovered, ECDSA.RecoverError err, ) = ECDSA.tryRecoverCalldata(
            MessageHashUtils.toEthSignedMessageHash(messageHash),
            signature
        );
        if (err != ECDSA.RecoverError.NoError || recovered != signer) revert InvalidSignature();
    }

    // 방문 비트를 켜고, 이 방문으로 지역이 처음 채워졌으면 RegionCompleted
    function _markVisited(uint8 regionId, uint256 locationId) private {
        uint256 bit = 1 << locationId;
        uint256 bitmap = visitedBitmap[msg.sender];
        if (bitmap & bit != 0) return; // 같은 명소 재방문은 진행도를 바꾸지 않음

        bitmap |= bit;
        visitedBitmap[msg.sender] = bitmap;

        uint256 mask = regionMask[regionId];
        // 새로 켠 비트가 이 지역에 속하므로, 지금 다 찼다면 이 방문이 지역을 완성한 것
        if (bitmap & mask == mask) {
            emit RegionCompleted(msg.sender, regionId);
        }
    }

    // ───────────────────────── 조회 ─────────────────────────

    /// @notice 사용자의 방문 기록 수
    /// @param user 조회할 지갑
    /// @return 방문 기록 수 (재방문 포함)
    function getVisitCount(address user) external view returns (uint256) {
        return _visits[user].length;
    }

    /// @notice 사용자의 index번째 방문 기록
    /// @param user 조회할 지갑
    /// @param index 기록 순번 (0부터)
    /// @return 방문 기록
    function getVisit(address user, uint256 index) external view returns (Visit memory) {
        if (index >= _visits[user].length) revert IndexOutOfBounds();
        return _visits[user][index];
    }

    /// @notice 사용자의 모든 방문 기록 (기록 순)
    /// @param user 조회할 지갑
    /// @return 방문 기록 목록
    function getVisits(address user) external view returns (Visit[] memory) {
        return _visits[user];
    }

    /// @notice 사용자가 명소를 한 번이라도 방문했는지
    /// @param user 조회할 지갑
    /// @param locationId 명소 id (255를 넘으면 항상 false)
    /// @return 방문 여부
    function hasVisited(address user, uint256 locationId) external view returns (bool) {
        if (locationId > MAX_LOCATION_ID) return false;
        return visitedBitmap[user] & (1 << locationId) != 0;
    }

    /// @notice 명소가 속한 지역
    /// @param locationId 명소 id
    /// @return 지역 id (0 = 미등록)
    function regionOf(uint256 locationId) external view returns (uint8) {
        if (locationId > MAX_LOCATION_ID) return 0;
        return _regionOf[locationId];
    }

    /// @notice 사용자가 지역의 모든 명소를 방문했는지 (명소가 없는 지역은 false)
    /// @param user 조회할 지갑
    /// @param regionId 지역 id
    /// @return 지역 마스터 여부
    function isRegionMaster(address user, uint8 regionId) external view returns (bool) {
        uint256 mask = regionMask[regionId];
        return mask != 0 && visitedBitmap[user] & mask == mask;
    }

    /// @notice 지역 진행도 (서로 다른 명소 기준)
    /// @param user 조회할 지갑
    /// @param regionId 지역 id
    /// @return visited 방문한 명소 수
    /// @return total 지역의 전체 명소 수
    function getRegionProgress(address user, uint8 regionId) external view returns (uint256 visited, uint256 total) {
        uint256 mask = regionMask[regionId];
        return (_popcount(visitedBitmap[user] & mask), _popcount(mask));
    }

    // 켜진 비트 수
    function _popcount(uint256 x) private pure returns (uint256 count) {
        while (x != 0) {
            x &= x - 1;
            count++;
        }
    }
}
