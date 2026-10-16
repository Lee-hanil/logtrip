// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";

/// @title LogTripCoupon
/// @notice 발자국으로 받는 가게 혜택 쿠폰. 토큰 ID 1개 = 캠페인 1개. 판매·거래용 NFT가 아니라 운영자가 발급하고 소각하는 교환권이다.
/// @dev 사용자 지갑은 서버가 보관하고, 모든 트랜잭션은 운영자 역할 지갑이 보낸다(가스비 대납).
///      사용자 간 전송과 승인은 막는다. 발급(from=0)과 소각(to=0)만 허용한다.
///      claimId·swapId·redeemId는 백엔드 coupon_ops 작업 id로, 한 번만 쓸 수 있어 재시도해도 중복 처리되지 않는다.
///      필요한 발자국 수는 서버(DB)가 관리하고 온체인에는 두지 않는다.
contract LogTripCoupon is ERC1155, AccessControl, Pausable {
    /// @notice 캠페인 생성·수정 (백엔드 MINTER 지갑에 부여)
    bytes32 public constant CAMPAIGN_ROLE = keccak256("CAMPAIGN_ROLE");
    /// @notice 쿠폰 발급과 교환
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");
    /// @notice 쿠폰 사용 처리(소각)
    bytes32 public constant REDEEMER_ROLE = keccak256("REDEEMER_ROLE");

    /// @notice 등급: 0 LIGHT, 1 MEAL, 2 STAY, 3 SPECIAL
    uint8 public constant MAX_TIER = 3;

    /// @notice 캠페인 하나. 슬롯 1 = merchantId, 슬롯 2 = 등급부터 endsAt까지(28바이트), 슬롯 3 = redeemEndsAt.
    /// @dev 남은 수량 = maxSupply - (issued - swappedOut). 교환으로 빠져나간 쿠폰은 재고로 돌아온다.
    struct Campaign {
        bytes32 merchantId;
        uint8 tier;
        bool active;
        uint32 maxSupply;
        uint32 issued;
        uint32 redeemed;
        uint32 swappedOut;
        uint40 startsAt;
        uint40 endsAt;
        uint40 redeemEndsAt;
    }

    /// @notice 캠페인 id(백엔드 DB 캠페인 id = 토큰 ID) => 캠페인. 없는 캠페인은 startsAt이 0
    mapping(uint256 => Campaign) public campaigns;

    /// @notice 이미 처리한 작업 id (claimId, swapId, redeemId 공용)
    mapping(bytes32 => bool) public isOperationUsed;

    /// @notice 캠페인이 만들어졌을 때
    /// @param campaignId 캠페인 id (= 토큰 ID)
    /// @param merchantId 가게 식별자 (개인정보 아님)
    /// @param tier 등급
    /// @param maxSupply 최대 수량
    /// @param startsAt 발급 시작 시각
    /// @param endsAt 발급(받기·교환) 마감 시각
    /// @param redeemEndsAt 사용 마감 시각
    event CampaignCreated(
        uint256 indexed campaignId,
        bytes32 indexed merchantId,
        uint8 tier,
        uint32 maxSupply,
        uint40 startsAt,
        uint40 endsAt,
        uint40 redeemEndsAt
    );

    /// @notice 캠페인 수량·기간·활성 여부가 바뀌었을 때
    event CampaignUpdated(
        uint256 indexed campaignId,
        uint32 maxSupply,
        uint40 startsAt,
        uint40 endsAt,
        uint40 redeemEndsAt,
        bool active
    );

    /// @notice 쿠폰 1개가 발급됐을 때
    event CouponIssued(address indexed to, uint256 indexed campaignId, bytes32 indexed claimId);

    /// @notice 운영자 교환: fromCampaignId 1개 소각, toCampaignId 1개 발급
    event CouponSwapped(
        address indexed user,
        uint256 indexed fromCampaignId,
        uint256 indexed toCampaignId,
        bytes32 swapId
    );

    /// @notice 가게에서 쿠폰 1개를 사용(소각)했을 때
    event CouponRedeemed(
        address indexed user,
        uint256 indexed campaignId,
        bytes32 indexed merchantId,
        bytes32 redeemId
    );

    /// @notice 메타데이터 uri가 바뀌었을 때
    event BaseURIUpdated(string newUri);

    /// @notice 0 주소
    error InvalidAddress();
    /// @notice 캠페인 id는 0이 될 수 없다
    error InvalidCampaignId();
    /// @notice 등급은 0~3
    error InvalidTier(uint8 tier);
    /// @notice startsAt < endsAt <= redeemEndsAt 이어야 한다
    error InvalidPeriod(uint40 startsAt, uint40 endsAt, uint40 redeemEndsAt);
    /// @notice 최대 수량은 1 이상이고 이미 나간 수(issued - swappedOut, 사용분 포함) 이상이어야 한다
    error InvalidSupply(uint32 maxSupply, uint32 minSupply);
    /// @notice 이미 있는 캠페인 id
    error CampaignExists(uint256 campaignId);
    /// @notice 없는 캠페인
    error CampaignNotFound(uint256 campaignId);
    /// @notice 비활성 캠페인 (발급·교환 불가)
    error CampaignInactive(uint256 campaignId);
    /// @notice 발급 기간 전
    error CampaignNotStarted(uint256 campaignId);
    /// @notice 발급 기간이 끝났다
    error CampaignExpired(uint256 campaignId);
    /// @notice 사용 기간이 끝났다
    error RedeemPeriodEnded(uint256 campaignId);
    /// @notice 남은 수량이 없다
    error SoldOut(uint256 campaignId);
    /// @notice 이미 처리한 작업 id (백엔드 재시도에서는 "이미 처리됨"으로 본다)
    error OperationAlreadyUsed(bytes32 operationId);
    /// @notice 같은 캠페인끼리는 교환할 수 없다
    error SameCampaign(uint256 campaignId);
    /// @notice 교환은 같은 등급끼리만
    error TierMismatch(uint8 fromTier, uint8 toTier);
    /// @notice 사용자에게 그 캠페인 쿠폰이 없다
    error NoCoupon(address user, uint256 campaignId);
    /// @notice 사용자 간 전송은 막혀 있다
    error TransferNotAllowed();
    /// @notice 전송 승인은 막혀 있다
    error ApprovalNotAllowed();

    /// @param admin DEFAULT_ADMIN_ROLE (역할 관리, 일시정지, uri)
    /// @param minter MINTER_ROLE과 CAMPAIGN_ROLE
    /// @param redeemer REDEEMER_ROLE
    /// @param uri_ ERC1155 메타데이터 uri ({id} 치환)
    constructor(address admin, address minter, address redeemer, string memory uri_) ERC1155(uri_) {
        if (admin == address(0) || minter == address(0) || redeemer == address(0)) revert InvalidAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(CAMPAIGN_ROLE, minter);
        _grantRole(MINTER_ROLE, minter);
        _grantRole(REDEEMER_ROLE, redeemer);
    }

    // ── 캠페인 ──

    /// @notice 캠페인을 만든다. id는 백엔드가 정하므로 같은 id로 다시 보내면 CampaignExists로 거부된다.
    function createCampaign(
        uint256 campaignId,
        bytes32 merchantId,
        uint8 tier,
        uint32 maxSupply,
        uint40 startsAt,
        uint40 endsAt,
        uint40 redeemEndsAt
    ) external onlyRole(CAMPAIGN_ROLE) {
        if (campaignId == 0) revert InvalidCampaignId();
        if (campaigns[campaignId].startsAt != 0) revert CampaignExists(campaignId);
        if (tier > MAX_TIER) revert InvalidTier(tier);
        if (maxSupply == 0) revert InvalidSupply(maxSupply, 1);
        _checkPeriod(startsAt, endsAt, redeemEndsAt);

        campaigns[campaignId] = Campaign({
            merchantId: merchantId,
            tier: tier,
            active: true,
            maxSupply: maxSupply,
            issued: 0,
            redeemed: 0,
            swappedOut: 0,
            startsAt: startsAt,
            endsAt: endsAt,
            redeemEndsAt: redeemEndsAt
        });
        emit CampaignCreated(campaignId, merchantId, tier, maxSupply, startsAt, endsAt, redeemEndsAt);
    }

    /// @notice 수량, 기간, 활성 여부를 바꾼다. 가게와 등급은 바꿀 수 없다(교환 규칙 보호).
    /// @dev maxSupply 하한은 issued - swappedOut(사용된 것 포함). 그래서 remaining이 언더플로하지 않는다.
    function updateCampaign(
        uint256 campaignId,
        uint32 maxSupply,
        uint40 startsAt,
        uint40 endsAt,
        uint40 redeemEndsAt,
        bool active
    ) external onlyRole(CAMPAIGN_ROLE) {
        Campaign storage c = _campaign(campaignId);
        uint32 minSupply = c.issued - c.swappedOut;
        if (minSupply == 0) minSupply = 1;
        if (maxSupply < minSupply) revert InvalidSupply(maxSupply, minSupply);
        _checkPeriod(startsAt, endsAt, redeemEndsAt);

        c.maxSupply = maxSupply;
        c.startsAt = startsAt;
        c.endsAt = endsAt;
        c.redeemEndsAt = redeemEndsAt;
        c.active = active;
        emit CampaignUpdated(campaignId, maxSupply, startsAt, endsAt, redeemEndsAt, active);
    }

    /// @notice 남은 발급 수량
    function remaining(uint256 campaignId) external view returns (uint256) {
        Campaign storage c = _campaign(campaignId);
        return c.maxSupply - (c.issued - c.swappedOut);
    }

    // ── 발급·교환·사용 ──

    /// @notice 쿠폰 1개 발급. claimId는 한 번만 쓸 수 있다.
    function issue(address to, uint256 campaignId, bytes32 claimId) external onlyRole(MINTER_ROLE) whenNotPaused {
        if (to == address(0)) revert InvalidAddress();
        _useOperation(claimId);
        Campaign storage c = _campaign(campaignId);
        _checkIssuable(campaignId, c);

        c.issued += 1;
        _mint(to, campaignId, 1, "");
        emit CouponIssued(to, campaignId, claimId);
    }

    /// @notice 운영자 교환: 같은 등급의 다른 캠페인 쿠폰으로 바꾼다. 소각과 발급을 한 트랜잭션에서 한다.
    function swap(
        address user,
        uint256 fromCampaignId,
        uint256 toCampaignId,
        bytes32 swapId
    ) external onlyRole(MINTER_ROLE) whenNotPaused {
        if (user == address(0)) revert InvalidAddress();
        if (fromCampaignId == toCampaignId) revert SameCampaign(fromCampaignId);
        _useOperation(swapId);
        Campaign storage from = _campaign(fromCampaignId);
        Campaign storage to = _campaign(toCampaignId);
        if (from.tier != to.tier) revert TierMismatch(from.tier, to.tier);
        _checkInPeriod(fromCampaignId, from);
        _checkIssuable(toCampaignId, to);
        if (balanceOf(user, fromCampaignId) == 0) revert NoCoupon(user, fromCampaignId);

        from.swappedOut += 1;
        to.issued += 1;
        _burn(user, fromCampaignId, 1);
        _mint(user, toCampaignId, 1, "");
        emit CouponSwapped(user, fromCampaignId, toCampaignId, swapId);
    }

    /// @notice 가게에서 쿠폰 1개 사용(소각). 발급 마감 후에도 사용 마감 전이면 쓸 수 있고, 비활성 캠페인도 쓸 수 있다.
    function redeem(address user, uint256 campaignId, bytes32 redeemId) external onlyRole(REDEEMER_ROLE) whenNotPaused {
        _useOperation(redeemId);
        Campaign storage c = _campaign(campaignId);
        if (block.timestamp >= c.redeemEndsAt) revert RedeemPeriodEnded(campaignId);
        if (balanceOf(user, campaignId) == 0) revert NoCoupon(user, campaignId);

        c.redeemed += 1;
        _burn(user, campaignId, 1);
        emit CouponRedeemed(user, campaignId, c.merchantId, redeemId);
    }

    // ── 관리 ──

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    /// @notice 메타데이터 uri 변경
    function setURI(string calldata newUri) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setURI(newUri);
        emit BaseURIUpdated(newUri);
    }

    // ── 전송·승인 차단 ──

    /// @dev 승인은 막혀 있다 (쿠폰은 사용자끼리 주고받을 수 없음). setApprovalForAll은 표준 ABI 그대로 두고 여기서 거부
    function _setApprovalForAll(address, address, bool) internal pure override {
        revert ApprovalNotAllowed();
    }

    /// @dev 발급(from=0)과 소각(to=0)만 허용
    function _update(
        address from,
        address to,
        uint256[] memory ids,
        uint256[] memory values
    ) internal override {
        if (from != address(0) && to != address(0)) revert TransferNotAllowed();
        super._update(from, to, ids, values);
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC1155, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }

    // ── 내부 ──

    function _campaign(uint256 campaignId) private view returns (Campaign storage c) {
        c = campaigns[campaignId];
        if (c.startsAt == 0) revert CampaignNotFound(campaignId);
    }

    function _useOperation(bytes32 operationId) private {
        if (isOperationUsed[operationId]) revert OperationAlreadyUsed(operationId);
        isOperationUsed[operationId] = true;
    }

    function _checkPeriod(uint40 startsAt, uint40 endsAt, uint40 redeemEndsAt) private pure {
        if (startsAt == 0 || startsAt >= endsAt || endsAt > redeemEndsAt) {
            revert InvalidPeriod(startsAt, endsAt, redeemEndsAt);
        }
    }

    /// @dev 활성이고 발급 기간(startsAt <= 지금 < endsAt) 안인지
    function _checkInPeriod(uint256 campaignId, Campaign storage c) private view {
        if (!c.active) revert CampaignInactive(campaignId);
        if (block.timestamp < c.startsAt) revert CampaignNotStarted(campaignId);
        if (block.timestamp >= c.endsAt) revert CampaignExpired(campaignId);
    }

    /// @dev 발급 기간 안이고 재고가 있는지
    function _checkIssuable(uint256 campaignId, Campaign storage c) private view {
        _checkInPeriod(campaignId, c);
        if (c.issued - c.swappedOut >= c.maxSupply) revert SoldOut(campaignId);
    }
}
