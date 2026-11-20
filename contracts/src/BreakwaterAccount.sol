// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title BreakwaterAccount
/// @notice EIP-7702 delegate for an existing EOA. It holds no policy and no storage: it lets the EOA run one
///         atomic batch (approvals, Morpho authorization, PlanManager.configure, deposit, createPlan), so
///         onboarding is one delegation plus one transaction.
/// @dev The "session key" of the PRD is replaced by permissionless keeper calls bounded by the limits the
///      account sets in PlanManager (per-tick cap, expiry, profile). Nothing here can be called by anyone but
///      the EOA itself, so the delegation adds no new signer to the account.
contract BreakwaterAccount {
    struct Call {
        address target;
        uint256 value;
        bytes data;
    }

    error NotSelf();
    error CallFailed(uint256 index, bytes reason);

    event Executed(uint256 calls);

    function execute(Call[] calldata calls) external payable {
        if (msg.sender != address(this)) revert NotSelf();
        for (uint256 i; i < calls.length; ++i) {
            (bool ok, bytes memory ret) = calls[i].target.call{value: calls[i].value}(calls[i].data);
            if (!ok) revert CallFailed(i, ret);
        }
        emit Executed(calls.length);
    }

    receive() external payable {}
}
