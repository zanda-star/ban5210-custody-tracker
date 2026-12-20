// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title CustodyTracker
/// @author BAN5210 IE-2 submission
/// @notice Tracks custody transfer of a physical consignment through role-gated stages.
/// @dev Attribution: AccessControl, Pausable and ReentrancyGuard are OpenZeppelin Contracts
///      v5.x (MIT), used unmodified. The pull-payment bond pattern follows the withdrawal
///      pattern described in the Solidity documentation and in Antonopoulos and Wood (2018).
///      All workflow logic, the state machine and the crypto-shredding handler reference are
///      original to this submission.
contract CustodyTracker is AccessControl, Pausable, ReentrancyGuard {
    // ---------------------------------------------------------------------
    // Roles
    // ---------------------------------------------------------------------

    /// @notice Role permitted to create consignments.
    bytes32 public constant MANUFACTURER_ROLE = keccak256("MANUFACTURER_ROLE");
    /// @notice Role permitted to take and release physical custody in transit.
    bytes32 public constant CARRIER_ROLE = keccak256("CARRIER_ROLE");
    /// @notice Role permitted to record checkpoint inspections and to reject a consignment.
    bytes32 public constant INSPECTOR_ROLE = keccak256("INSPECTOR_ROLE");
    /// @notice Role permitted to confirm final delivery.
    bytes32 public constant RECEIVER_ROLE = keccak256("RECEIVER_ROLE");

    // ---------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------

    /// @notice Lifecycle states of a consignment.
    /// @dev None is the zero value and denotes a non-existent consignment.
    ///      Delivered and Rejected are terminal. Disputed is a failure state from which
    ///      only the admin may exit.
    enum State {
        None,
        Created,
        InTransit,
        AtCheckpoint,
        Delivered,
        Rejected,
        Disputed
    }

    /// @notice On-chain record of a consignment.
    /// @dev Packed deliberately: slot 0 holds manifestHash, slot 1 holds handlerRef,
    ///      slot 2 holds originator (160) + state (8) + transitionCount (32) + createdAt (48),
    ///      slot 3 holds custodian (160) + updatedAt (48) + bond flag (8).
    struct Consignment {
        bytes32 manifestHash;
        bytes32 handlerRef;
        address originator;
        State state;
        uint32 transitionCount;
        uint48 createdAt;
        address custodian;
        uint48 updatedAt;
        bool bondHeld;
    }

    // ---------------------------------------------------------------------
    // Storage
    // ---------------------------------------------------------------------

    /// @notice Bond, in wei, that a carrier must post when taking custody.
    uint256 public immutable bondAmount;

    /// @notice Address that receives slashed bonds.
    address public immutable treasury;

    /// @notice Monotonically increasing identifier of the last consignment created.
    uint256 public consignmentCount;

    /// @notice Consignment records by identifier.
    mapping(uint256 => Consignment) private _consignments;

    /// @notice Carrier nominated by the originator for a given consignment.
    mapping(uint256 => address) public nominatedCarrier;

    /// @notice Receiver nominated by the originator for a given consignment.
    mapping(uint256 => address) public nominatedReceiver;

    /// @notice Bond balances withdrawable by their owner under the pull-payment pattern.
    mapping(address => uint256) public withdrawableBond;

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------

    /// @notice Emitted when a consignment is created.
    /// @param id Consignment identifier.
    /// @param originator Account that created the consignment.
    /// @param carrier Nominated carrier.
    /// @param receiver Nominated receiver.
    /// @param manifestHash Content hash of the off-chain manifest.
    event ConsignmentCreated(
        uint256 indexed id,
        address indexed originator,
        address carrier,
        address indexed receiver,
        bytes32 manifestHash
    );

    /// @notice Emitted on every successful state transition.
    /// @param id Consignment identifier.
    /// @param from Previous state.
    /// @param to New state.
    /// @param actor Account that performed the transition.
    /// @param locationRef Off-chain location reference, emitted but not stored.
    /// @param timestamp Block timestamp of the transition.
    event CustodyTransferred(
        uint256 indexed id,
        State indexed from,
        State indexed to,
        address actor,
        bytes32 locationRef,
        uint48 timestamp
    );

    /// @notice Emitted when an inspector records a checkpoint outcome.
    /// @param id Consignment identifier.
    /// @param inspector Account that inspected.
    /// @param passed True if the consignment passed inspection.
    /// @param reportHash Content hash of the off-chain inspection report.
    event CheckpointRecorded(uint256 indexed id, address indexed inspector, bool passed, bytes32 reportHash);

    /// @notice Emitted when a dispute is raised.
    /// @param id Consignment identifier.
    /// @param raisedBy Account that raised the dispute.
    /// @param reasonHash Content hash of the off-chain dispute reason.
    event DisputeRaised(uint256 indexed id, address indexed raisedBy, bytes32 reasonHash);

    /// @notice Emitted when an admin resolves a dispute.
    /// @param id Consignment identifier.
    /// @param resolvedTo Terminal state chosen by the admin.
    event DisputeResolved(uint256 indexed id, State resolvedTo);

    /// @notice Emitted when a bond is credited for withdrawal.
    /// @param id Consignment identifier.
    /// @param beneficiary Account credited.
    /// @param amount Amount credited, in wei.
    event BondReleased(uint256 indexed id, address indexed beneficiary, uint256 amount);

    /// @notice Emitted when a bond is slashed to the treasury.
    /// @param id Consignment identifier.
    /// @param from Account whose bond was slashed.
    /// @param amount Amount slashed, in wei.
    event BondSlashed(uint256 indexed id, address indexed from, uint256 amount);

    /// @notice Emitted when an account withdraws its credited bond balance.
    /// @param beneficiary Account that withdrew.
    /// @param amount Amount withdrawn, in wei.
    event BondWithdrawn(address indexed beneficiary, uint256 amount);

    /// @notice Emitted when the handler reference of a consignment is erased.
    /// @param id Consignment identifier.
    /// @dev Supports the erasure response described in the architecture specification.
    event HandlerReferenceErased(uint256 indexed id);

    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------

    /// @notice Thrown when the consignment identifier does not exist.
    error UnknownConsignment(uint256 id);
    /// @notice Thrown when a transition is attempted from an impermissible state.
    error InvalidTransition(State from, State to);
    /// @notice Thrown when the caller holds the role but is not the party assigned to this consignment.
    error NotAssignedParty(uint256 id, address caller);
    /// @notice Thrown when the bond sent does not equal the required amount.
    error IncorrectBond(uint256 sent, uint256 required);
    /// @notice Thrown when a withdrawal is attempted with a zero balance.
    error NothingToWithdraw(address caller);
    /// @notice Thrown when the low-level value transfer fails.
    error TransferFailed(address to, uint256 amount);
    /// @notice Thrown when a zero address is supplied where an account is required.
    error ZeroAddress();
    /// @notice Thrown when a dispute resolution target is not a terminal state.
    error NotTerminal(State target);

    // ---------------------------------------------------------------------
    // Modifiers
    // ---------------------------------------------------------------------

    /// @notice Reverts if the consignment does not exist.
    /// @param id Consignment identifier.
    modifier exists(uint256 id) {
        if (_consignments[id].state == State.None) revert UnknownConsignment(id);
        _;
    }

    /// @notice Reverts if the consignment is not in the expected state.
    /// @param id Consignment identifier.
    /// @param expected Required current state.
    /// @param target State the caller is attempting to move to, used for the error payload.
    modifier inState(uint256 id, State expected, State target) {
        if (_consignments[id].state != expected) revert InvalidTransition(_consignments[id].state, target);
        _;
    }

    // ---------------------------------------------------------------------
    // Construction
    // ---------------------------------------------------------------------

    /// @notice Deploys the tracker.
    /// @param admin Account granted DEFAULT_ADMIN_ROLE.
    /// @param treasury_ Account that receives slashed bonds.
    /// @param bondAmount_ Bond required from a carrier, in wei.
    constructor(address admin, address treasury_, uint256 bondAmount_) {
        if (admin == address(0) || treasury_ == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        treasury = treasury_;
        bondAmount = bondAmount_;
    }

    // ---------------------------------------------------------------------
    // Workflow
    // ---------------------------------------------------------------------

    /// @notice Creates a consignment in the Created state.
    /// @param manifestHash Content hash of the off-chain manifest.
    /// @param handlerRef Salted hash of the handler identity held off-chain.
    /// @param carrier Carrier nominated to take custody.
    /// @param receiver Receiver nominated to confirm delivery.
    /// @return id Identifier of the new consignment.
    function createConsignment(
        bytes32 manifestHash,
        bytes32 handlerRef,
        address carrier,
        address receiver
    ) external whenNotPaused onlyRole(MANUFACTURER_ROLE) returns (uint256 id) {
        if (carrier == address(0) || receiver == address(0)) revert ZeroAddress();
        unchecked {
            id = ++consignmentCount;
        }
        _consignments[id] = Consignment({
            manifestHash: manifestHash,
            handlerRef: handlerRef,
            originator: msg.sender,
            state: State.Created,
            transitionCount: 0,
            createdAt: uint48(block.timestamp),
            custodian: msg.sender,
            updatedAt: uint48(block.timestamp),
            bondHeld: false
        });
        nominatedCarrier[id] = carrier;
        nominatedReceiver[id] = receiver;
        emit ConsignmentCreated(id, msg.sender, carrier, receiver, manifestHash);
        emit CustodyTransferred(id, State.None, State.Created, msg.sender, bytes32(0), uint48(block.timestamp));
    }

    /// @notice Carrier takes custody, posting the required bond, moving Created to InTransit.
    /// @param id Consignment identifier.
    /// @param locationRef Off-chain location reference for the pickup.
    function pickUp(
        uint256 id,
        bytes32 locationRef
    )
        external
        payable
        whenNotPaused
        onlyRole(CARRIER_ROLE)
        exists(id)
        inState(id, State.Created, State.InTransit)
    {
        if (nominatedCarrier[id] != msg.sender) revert NotAssignedParty(id, msg.sender);
        if (msg.value != bondAmount) revert IncorrectBond(msg.value, bondAmount);
        Consignment storage c = _consignments[id];
        c.bondHeld = true;
        _transition(id, c, State.InTransit, locationRef);
    }

    /// @notice Inspector records a checkpoint, moving InTransit to AtCheckpoint or to Rejected.
    /// @param id Consignment identifier.
    /// @param passed True to hold the consignment at a checkpoint, false to reject it.
    /// @param reportHash Content hash of the off-chain inspection report.
    /// @param locationRef Off-chain location reference for the checkpoint.
    function recordCheckpoint(
        uint256 id,
        bool passed,
        bytes32 reportHash,
        bytes32 locationRef
    )
        external
        whenNotPaused
        onlyRole(INSPECTOR_ROLE)
        exists(id)
        inState(id, State.InTransit, State.AtCheckpoint)
    {
        Consignment storage c = _consignments[id];
        emit CheckpointRecorded(id, msg.sender, passed, reportHash);
        if (passed) {
            _transition(id, c, State.AtCheckpoint, locationRef);
        } else {
            _slash(id, c);
            _transition(id, c, State.Rejected, locationRef);
        }
    }

    /// @notice Carrier resumes transit, moving AtCheckpoint back to InTransit.
    /// @param id Consignment identifier.
    /// @param locationRef Off-chain location reference for the departure.
    function resumeTransit(
        uint256 id,
        bytes32 locationRef
    )
        external
        whenNotPaused
        onlyRole(CARRIER_ROLE)
        exists(id)
        inState(id, State.AtCheckpoint, State.InTransit)
    {
        if (nominatedCarrier[id] != msg.sender) revert NotAssignedParty(id, msg.sender);
        _transition(id, _consignments[id], State.InTransit, locationRef);
    }

    /// @notice Receiver confirms delivery, moving InTransit to Delivered and releasing the bond.
    /// @param id Consignment identifier.
    /// @param locationRef Off-chain location reference for the delivery.
    function confirmDelivery(
        uint256 id,
        bytes32 locationRef
    )
        external
        whenNotPaused
        onlyRole(RECEIVER_ROLE)
        exists(id)
        inState(id, State.InTransit, State.Delivered)
    {
        if (nominatedReceiver[id] != msg.sender) revert NotAssignedParty(id, msg.sender);
        Consignment storage c = _consignments[id];
        _release(id, c);
        _transition(id, c, State.Delivered, locationRef);
    }

    /// @notice Raises a dispute from Created, InTransit or AtCheckpoint.
    /// @param id Consignment identifier.
    /// @param reasonHash Content hash of the off-chain dispute reason.
    /// @dev Restricted to the originator, the nominated carrier or the nominated receiver,
    ///      which bounds the griefing surface identified in the threat model. A dispute may be
    ///      raised from Created so that a consignment issued in error can be cancelled before
    ///      any carrier has posted a bond; the bond handlers are therefore written to tolerate
    ///      the no-bond case.
    function raiseDispute(uint256 id, bytes32 reasonHash) external whenNotPaused exists(id) {
        Consignment storage c = _consignments[id];
        if (c.state != State.Created && c.state != State.InTransit && c.state != State.AtCheckpoint) {
            revert InvalidTransition(c.state, State.Disputed);
        }
        if (msg.sender != c.originator && msg.sender != nominatedCarrier[id] && msg.sender != nominatedReceiver[id]) {
            revert NotAssignedParty(id, msg.sender);
        }
        emit DisputeRaised(id, msg.sender, reasonHash);
        _transition(id, c, State.Disputed, bytes32(0));
    }

    /// @notice Admin resolves a dispute into a terminal state.
    /// @param id Consignment identifier.
    /// @param resolvedTo Either Delivered or Rejected.
    function resolveDispute(
        uint256 id,
        State resolvedTo
    ) external onlyRole(DEFAULT_ADMIN_ROLE) exists(id) inState(id, State.Disputed, State.Delivered) {
        if (resolvedTo != State.Delivered && resolvedTo != State.Rejected) revert NotTerminal(resolvedTo);
        Consignment storage c = _consignments[id];
        if (resolvedTo == State.Delivered) {
            _release(id, c);
        } else {
            _slash(id, c);
        }
        emit DisputeResolved(id, resolvedTo);
        _transition(id, c, resolvedTo, bytes32(0));
    }

    // ---------------------------------------------------------------------
    // Bond handling
    // ---------------------------------------------------------------------

    /// @notice Withdraws the caller's credited bond balance.
    /// @dev Pull payment. Checks-effects-interactions ordering plus a reentrancy guard.
    function withdrawBond() external nonReentrant {
        uint256 amount = withdrawableBond[msg.sender];
        if (amount == 0) revert NothingToWithdraw(msg.sender);
        withdrawableBond[msg.sender] = 0; // effect precedes interaction
        emit BondWithdrawn(msg.sender, amount);
        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed(msg.sender, amount);
    }

    // ---------------------------------------------------------------------
    // Administration
    // ---------------------------------------------------------------------

    /// @notice Pauses all workflow entry points.
    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    /// @notice Unpauses all workflow entry points.
    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    /// @notice Clears the on-chain handler reference of a consignment.
    /// @param id Consignment identifier.
    /// @dev Breaks the link to the off-chain handler record. Historical event logs retain the
    ///      earlier value, which is why the handler reference is a salted hash rather than an
    ///      identifier: erasure is effected off-chain by destroying the salt.
    function eraseHandlerReference(uint256 id) external onlyRole(DEFAULT_ADMIN_ROLE) exists(id) {
        _consignments[id].handlerRef = bytes32(0);
        emit HandlerReferenceErased(id);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @notice Returns the stored record of a consignment.
    /// @param id Consignment identifier.
    /// @return The consignment struct.
    function getConsignment(uint256 id) external view exists(id) returns (Consignment memory) {
        return _consignments[id];
    }

    /// @notice Returns the current state of a consignment.
    /// @param id Consignment identifier.
    /// @return The current state.
    function stateOf(uint256 id) external view returns (State) {
        return _consignments[id].state;
    }

    // ---------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------

    /// @notice Applies a state change and emits the transition event.
    /// @param id Consignment identifier.
    /// @param c Storage pointer to the consignment.
    /// @param to Target state.
    /// @param locationRef Off-chain location reference.
    function _transition(uint256 id, Consignment storage c, State to, bytes32 locationRef) private {
        State from = c.state;
        c.state = to;
        c.updatedAt = uint48(block.timestamp);
        unchecked {
            c.transitionCount = c.transitionCount + 1;
        }
        if (to == State.InTransit) {
            c.custodian = msg.sender;
        } else if (to == State.Delivered) {
            c.custodian = msg.sender;
        }
        emit CustodyTransferred(id, from, to, msg.sender, locationRef, uint48(block.timestamp));
    }

    /// @notice Credits a held bond back to the carrier.
    /// @param id Consignment identifier.
    /// @param c Storage pointer to the consignment.
    function _release(uint256 id, Consignment storage c) private {
        if (!c.bondHeld) return;
        c.bondHeld = false;
        address carrier = nominatedCarrier[id];
        withdrawableBond[carrier] += bondAmount;
        emit BondReleased(id, carrier, bondAmount);
    }

    /// @notice Credits a held bond to the treasury.
    /// @param id Consignment identifier.
    /// @param c Storage pointer to the consignment.
    function _slash(uint256 id, Consignment storage c) private {
        if (!c.bondHeld) return;
        c.bondHeld = false;
        withdrawableBond[treasury] += bondAmount;
        emit BondSlashed(id, nominatedCarrier[id], bondAmount);
    }
}
