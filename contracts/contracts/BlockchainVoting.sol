// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/**
 * @title BlockchainVoting
 * @notice Transparent, tamper-proof elections with a strict "one address, one vote" rule.
 *
 * - The admin creates elections and registers eligible voter addresses.
 * - A voter can vote directly (vote) or sign an EIP-712 ballot that any relayer submits
 *   (voteBySig). The relayer pays the gas, so voters never need to hold ETH.
 * - Votes are counted on-chain and every ballot emits a public event.
 */
contract BlockchainVoting is EIP712 {
    bytes32 public constant BALLOT_TYPEHASH =
        keccak256("Ballot(uint256 electionId,uint256 candidateId,address voter,uint256 deadline)");

    struct Election {
        string name;
        uint64 startTime;
        uint64 endTime;
        uint32 candidateCount;
        uint32 totalVotes;
        uint32 eligibleCount;
        bool exists;
    }

    address public admin;
    uint256 public electionCount;

    mapping(uint256 => Election) private _elections;
    mapping(uint256 => mapping(uint256 => string)) private _candidateNames;
    mapping(uint256 => mapping(uint256 => uint256)) private _voteCounts;
    mapping(uint256 => mapping(address => bool)) public isEligible;
    mapping(uint256 => mapping(address => bool)) public hasVoted;

    event AdminTransferred(address indexed previousAdmin, address indexed newAdmin);
    event ElectionCreated(uint256 indexed electionId, string name, uint64 startTime, uint64 endTime, uint32 candidateCount);
    event VoterRegistered(uint256 indexed electionId, address indexed voter);
    event VoteCast(uint256 indexed electionId, address indexed voter, uint256 indexed candidateId);

    error NotAdmin();
    error ZeroAddress();
    error ElectionNotFound();
    error InvalidSchedule();
    error NeedTwoCandidates();
    error ElectionEnded();
    error ElectionNotActive();
    error NotEligible();
    error AlreadyVoted();
    error InvalidCandidate();
    error SignatureExpired();
    error InvalidSignature();

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    modifier electionExists(uint256 electionId) {
        if (!_elections[electionId].exists) revert ElectionNotFound();
        _;
    }

    constructor() EIP712("BlockchainVoting", "1") {
        admin = msg.sender;
        emit AdminTransferred(address(0), msg.sender);
    }

    // ------------------------------------------------------------------ admin

    function transferAdmin(address newAdmin) external onlyAdmin {
        if (newAdmin == address(0)) revert ZeroAddress();
        emit AdminTransferred(admin, newAdmin);
        admin = newAdmin;
    }

    function createElection(string calldata name, string[] calldata candidates, uint64 startTime, uint64 endTime)
        external
        onlyAdmin
        returns (uint256 electionId)
    {
        if (candidates.length < 2) revert NeedTwoCandidates();
        if (endTime <= startTime || endTime <= block.timestamp) revert InvalidSchedule();

        electionId = ++electionCount;
        Election storage e = _elections[electionId];
        e.name = name;
        e.startTime = startTime;
        e.endTime = endTime;
        e.candidateCount = uint32(candidates.length);
        e.exists = true;

        for (uint256 i = 0; i < candidates.length; i++) {
            _candidateNames[electionId][i] = candidates[i];
        }

        emit ElectionCreated(electionId, name, startTime, endTime, uint32(candidates.length));
    }

    function registerVoters(uint256 electionId, address[] calldata voters)
        external
        onlyAdmin
        electionExists(electionId)
    {
        Election storage e = _elections[electionId];
        if (block.timestamp >= e.endTime) revert ElectionEnded();

        for (uint256 i = 0; i < voters.length; i++) {
            address v = voters[i];
            if (v == address(0)) revert ZeroAddress();
            if (!isEligible[electionId][v]) {
                isEligible[electionId][v] = true;
                e.eligibleCount += 1;
                emit VoterRegistered(electionId, v);
            }
        }
    }

    // ----------------------------------------------------------------- voting

    /// @notice Vote directly from your own wallet.
    function vote(uint256 electionId, uint256 candidateId) external {
        _castVote(electionId, candidateId, msg.sender);
    }

    /// @notice Submit a ballot signed by `voter` (EIP-712). Anyone may relay it.
    function voteBySig(uint256 electionId, uint256 candidateId, address voter, uint256 deadline, bytes calldata signature)
        external
    {
        if (block.timestamp > deadline) revert SignatureExpired();
        bytes32 digest = ballotDigest(electionId, candidateId, voter, deadline);
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, signature);
        if (err != ECDSA.RecoverError.NoError || signer != voter) revert InvalidSignature();
        _castVote(electionId, candidateId, voter);
    }

    function _castVote(uint256 electionId, uint256 candidateId, address voter) internal electionExists(electionId) {
        Election storage e = _elections[electionId];
        if (block.timestamp < e.startTime || block.timestamp >= e.endTime) revert ElectionNotActive();
        if (candidateId >= e.candidateCount) revert InvalidCandidate();
        if (!isEligible[electionId][voter]) revert NotEligible();
        if (hasVoted[electionId][voter]) revert AlreadyVoted();

        hasVoted[electionId][voter] = true;
        _voteCounts[electionId][candidateId] += 1;
        e.totalVotes += 1;

        emit VoteCast(electionId, voter, candidateId);
    }

    // ------------------------------------------------------------------ views

    function ballotDigest(uint256 electionId, uint256 candidateId, address voter, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return _hashTypedDataV4(keccak256(abi.encode(BALLOT_TYPEHASH, electionId, candidateId, voter, deadline)));
    }

    function getElection(uint256 electionId)
        external
        view
        electionExists(electionId)
        returns (
            string memory name,
            uint64 startTime,
            uint64 endTime,
            uint32 candidateCount,
            uint32 totalVotes,
            uint32 eligibleCount
        )
    {
        Election storage e = _elections[electionId];
        return (e.name, e.startTime, e.endTime, e.candidateCount, e.totalVotes, e.eligibleCount);
    }

    function getCandidates(uint256 electionId) external view electionExists(electionId) returns (string[] memory names) {
        uint256 n = _elections[electionId].candidateCount;
        names = new string[](n);
        for (uint256 i = 0; i < n; i++) names[i] = _candidateNames[electionId][i];
    }

    function getResults(uint256 electionId) external view electionExists(electionId) returns (uint256[] memory counts) {
        uint256 n = _elections[electionId].candidateCount;
        counts = new uint256[](n);
        for (uint256 i = 0; i < n; i++) counts[i] = _voteCounts[electionId][i];
    }
}
