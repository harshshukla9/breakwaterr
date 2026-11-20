// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title GasGuard
/// @notice Tells an external call that ran out of gas apart from one that failed on its own.
/// @dev A call forwards at most 63/64 of the remaining gas (EIP-150). If it runs out, the caller resumes with
///      about 1/64 of what it had before the call. Without this check, a caller could pick a gas limit that
///      starves only the inner call and so steer a try/catch into its fallback branch: a SessionClock read as
///      CLOSED, an oracle read as stale, a quote read as missing. That would let anyone force trims or skip
///      ticks on someone else's account. eth_estimateGas also finds exactly such a limit. Reverting instead
///      makes the caller supply enough gas, and genuine failures, which return with gas to spare, still take
///      the fallback.
library GasGuard {
    error InsufficientGas();

    /// @param before gasleft() read just before the external call
    function check(uint256 before) internal view {
        if (gasleft() < before / 63) revert InsufficientGas();
    }
}
