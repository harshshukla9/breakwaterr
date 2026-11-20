// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "../interfaces/External.sol";

/// @notice ERC-20 calls that tolerate tokens returning nothing and revert on failure.
library SafeTransfer {
    error TransferFailed(address token);

    function _call(IERC20 token, bytes memory data) private {
        (bool ok, bytes memory ret) = address(token).call(data);
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool))) || address(token).code.length == 0) {
            revert TransferFailed(address(token));
        }
    }

    function safeTransfer(IERC20 token, address to, uint256 amount) internal {
        _call(token, abi.encodeCall(IERC20.transfer, (to, amount)));
    }

    function safeTransferFrom(IERC20 token, address from, address to, uint256 amount) internal {
        _call(token, abi.encodeCall(IERC20.transferFrom, (from, to, amount)));
    }

    /// @notice Sets an exact allowance, resetting to zero first for tokens that require it.
    function forceApprove(IERC20 token, address spender, uint256 amount) internal {
        (bool ok, bytes memory ret) = address(token).call(abi.encodeCall(IERC20.approve, (spender, amount)));
        if (ok && (ret.length == 0 || abi.decode(ret, (bool)))) return;
        _call(token, abi.encodeCall(IERC20.approve, (spender, 0)));
        _call(token, abi.encodeCall(IERC20.approve, (spender, amount)));
    }
}
