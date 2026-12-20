// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title RejectingReceiver
/// @notice Test-only contract that rejects all incoming value, used to exercise the
///         TransferFailed branch of withdrawBond.
contract RejectingReceiver {
    /// @notice Calls withdrawBond on the target.
    /// @param target Contract to withdraw from.
    function withdraw(address target) external {
        (bool ok, bytes memory data) = target.call(abi.encodeWithSignature("withdrawBond()"));
        if (!ok) {
            assembly {
                revert(add(data, 32), mload(data))
            }
        }
    }

    /// @notice Calls pickUp on the target so this contract holds a bond.
    /// @param target Contract to call.
    /// @param id Consignment identifier.
    function pickUp(address target, uint256 id) external payable {
        (bool ok, ) = target.call{value: msg.value}(
            abi.encodeWithSignature("pickUp(uint256,bytes32)", id, bytes32(0))
        );
        require(ok, "pickUp failed");
    }

    // No receive or fallback: all plain value transfers revert.
}
