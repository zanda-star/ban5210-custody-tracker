// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// @title CustodyTrackerV1
/// @notice Pre-optimisation baseline retained solely to supply the before measurement for the
///         gas analysis in the evaluation report. Not deployed to the testnet.
/// @dev Differences from the optimised contract: unpacked struct using uint256 fields,
///      location strings stored on-chain, and an unbounded per-consignment history array.
contract CustodyTrackerV1 is AccessControl {
    bytes32 public constant MANUFACTURER_ROLE = keccak256("MANUFACTURER_ROLE");
    bytes32 public constant CARRIER_ROLE = keccak256("CARRIER_ROLE");

    enum State {
        None,
        Created,
        InTransit,
        AtCheckpoint,
        Delivered,
        Rejected,
        Disputed
    }

    struct Entry {
        State state;
        string location;
        uint256 timestamp;
        address actor;
    }

    struct Consignment {
        bytes32 manifestHash;
        bytes32 handlerRef;
        address originator;
        address custodian;
        uint256 state;
        uint256 transitionCount;
        uint256 createdAt;
        uint256 updatedAt;
        bool bondHeld;
        Entry[] history;
    }

    uint256 public consignmentCount;
    mapping(uint256 => Consignment) private _consignments;
    mapping(uint256 => address) public nominatedCarrier;

    event ConsignmentCreated(uint256 indexed id, address indexed originator);
    event CustodyTransferred(uint256 indexed id, uint256 from, uint256 to, address actor);

    /// @notice Deploys the baseline contract.
    /// @param admin Account granted DEFAULT_ADMIN_ROLE.
    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    /// @notice Creates a consignment, storing the origin location as a string.
    /// @param manifestHash Content hash of the manifest.
    /// @param handlerRef Handler reference.
    /// @param carrier Nominated carrier.
    /// @param location Human-readable origin location stored on-chain.
    /// @return id Identifier of the new consignment.
    function createConsignment(
        bytes32 manifestHash,
        bytes32 handlerRef,
        address carrier,
        string calldata location
    ) external onlyRole(MANUFACTURER_ROLE) returns (uint256 id) {
        id = ++consignmentCount;
        Consignment storage c = _consignments[id];
        c.manifestHash = manifestHash;
        c.handlerRef = handlerRef;
        c.originator = msg.sender;
        c.custodian = msg.sender;
        c.state = uint256(State.Created);
        c.createdAt = block.timestamp;
        c.updatedAt = block.timestamp;
        c.history.push(Entry(State.Created, location, block.timestamp, msg.sender));
        nominatedCarrier[id] = carrier;
        emit ConsignmentCreated(id, msg.sender);
    }

    /// @notice Carrier takes custody, storing the pickup location as a string.
    /// @param id Consignment identifier.
    /// @param location Human-readable pickup location stored on-chain.
    function pickUp(uint256 id, string calldata location) external onlyRole(CARRIER_ROLE) {
        Consignment storage c = _consignments[id];
        require(c.state == uint256(State.Created), "bad state");
        require(nominatedCarrier[id] == msg.sender, "not carrier");
        c.state = uint256(State.InTransit);
        c.custodian = msg.sender;
        c.updatedAt = block.timestamp;
        c.transitionCount = c.transitionCount + 1;
        c.history.push(Entry(State.InTransit, location, block.timestamp, msg.sender));
        emit CustodyTransferred(id, uint256(State.Created), uint256(State.InTransit), msg.sender);
    }

    /// @notice Returns the number of history entries for a consignment.
    /// @param id Consignment identifier.
    /// @return Length of the history array.
    function historyLength(uint256 id) external view returns (uint256) {
        return _consignments[id].history.length;
    }
}
