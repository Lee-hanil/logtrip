// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

contract TravelLog is Ownable {
    using ECDSA for bytes32;

    struct Visit {
        uint256 locationId;
        string photoIPFS;
        string memo;
        uint64 timestamp;
    }

    address public signer;

    // user => list of visits
    mapping(address => Visit[]) private _visits;

    // user => locationId => visited
    mapping(address => mapping(uint256 => bool)) private _hasVisited;

    // user => nonce => used
    mapping(address => mapping(uint256 => bool)) public isNonceUsed;

    event VisitRecorded(
        address indexed user,
        uint256 indexed locationId,
        string photoIPFS,
        string memo,
        uint64 timestamp
    );
    event SignerUpdated(address indexed newSigner);

    constructor(address initialSigner) Ownable(msg.sender) {
        require(initialSigner != address(0), "Invalid signer address");
        signer = initialSigner;
    }

    function setSigner(address newSigner) external onlyOwner {
        require(newSigner != address(0), "Invalid signer address");
        signer = newSigner;
        emit SignerUpdated(newSigner);
    }

    function recordVisit(
        uint256 locationId,
        string calldata photoIPFS,
        string calldata memo,
        uint256 nonce,
        uint256 deadline,
        bytes calldata signature
    ) external {
        require(block.timestamp <= deadline, "Signature expired");
        require(!isNonceUsed[msg.sender][nonce], "Nonce already used");

        bytes32 messageHash = keccak256(
            abi.encodePacked(
                msg.sender,
                locationId,
                nonce,
                deadline,
                block.chainid,
                address(this)
            )
        );

        bytes32 ethSignedMessageHash = MessageHashUtils.toEthSignedMessageHash(messageHash);
        address recoveredSigner = ECDSA.recover(ethSignedMessageHash, signature);

        require(recoveredSigner != address(0) && recoveredSigner == signer, "Invalid signature");

        isNonceUsed[msg.sender][nonce] = true;

        uint64 currentTimestamp = uint64(block.timestamp);
        _visits[msg.sender].push(
            Visit({
                locationId: locationId,
                photoIPFS: photoIPFS,
                memo: memo,
                timestamp: currentTimestamp
            })
        );
        _hasVisited[msg.sender][locationId] = true;

        emit VisitRecorded(msg.sender, locationId, photoIPFS, memo, currentTimestamp);
    }

    function getVisitCount(address user) external view returns (uint256) {
        return _visits[user].length;
    }

    function getVisit(address user, uint256 index) external view returns (Visit memory) {
        require(index < _visits[user].length, "Index out of bounds");
        return _visits[user][index];
    }

    function getVisits(address user) external view returns (Visit[] memory) {
        return _visits[user];
    }

    function hasVisited(address user, uint256 locationId) external view returns (bool) {
        return _hasVisited[user][locationId];
    }
}
