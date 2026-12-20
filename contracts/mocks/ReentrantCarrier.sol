// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {CustodyTracker} from "../CustodyTracker.sol";

/// @title ReentrantCarrier
/// @notice Test-only adversary that attempts to re-enter withdrawBond from its receive hook.
/// @dev Used by the adversarial test suite. Never deployed outside tests.
contract ReentrantCarrier {
    CustodyTracker public immutable tracker;
    uint256 public attempts;
    bool public reentryReverted;

    /// @notice Stores the target contract.
    /// @param tracker_ Contract under attack.
    constructor(CustodyTracker tracker_) {
        tracker = tracker_;
    }

    /// @notice Forwards a pickUp call so this contract becomes the bonded carrier.
    /// @param id Consignment identifier.
    /// @param locationRef Location reference.
    function pickUp(uint256 id, bytes32 locationRef) external payable {
        tracker.pickUp{value: msg.value}(id, locationRef);
    }

    /// @notice Starts the withdrawal that the receive hook will try to re-enter.
    function attack() external {
        tracker.withdrawBond();
    }

    /// @notice Re-entry point.
    receive() external payable {
        if (attempts < 1) {
            attempts += 1;
            try tracker.withdrawBond() {
                reentryReverted = false;
            } catch {
                reentryReverted = true;
            }
        }
    }
}
