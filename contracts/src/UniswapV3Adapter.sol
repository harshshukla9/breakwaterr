// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20, ISwapAdapter} from "./interfaces/External.sol";
import {SafeTransfer} from "./libraries/SafeTransfer.sol";

/// @notice Uniswap v3 QuoterV2 (multi-hop quote by simulation, so not view).
interface IQuoterV2 {
    function quoteExactInput(bytes memory path, uint256 amountIn)
        external
        returns (uint256 amountOut, uint160[] memory, uint32[] memory, uint256 gasEstimate);
}

/// @notice Uniswap SwapRouter02 (IV3SwapRouter: no deadline field).
interface ISwapRouter02 {
    struct ExactInputParams {
        bytes path;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
    }

    function exactInput(ExactInputParams calldata params) external payable returns (uint256 amountOut);
}

/// @title UniswapV3Adapter
/// @notice ISwapAdapter over Uniswap v3 on X Layer. Each direction (tokenIn -> tokenOut) has a route set by the
///         owner: a standard v3 path (token, fee, token[, fee, token]) whose ends must match the pair. The owner
///         picks pools and fee tiers; it cannot touch funds, which only pass through within one swap.
///         PlanManager bounds every swap by an oracle-based minOut, so a bad route costs a skipped tick, not value.
contract UniswapV3Adapter is ISwapAdapter {
    using SafeTransfer for IERC20;

    IQuoterV2 public immutable quoter;
    ISwapRouter02 public immutable router;
    address public owner;

    mapping(address tokenIn => mapping(address tokenOut => bytes path)) internal _route;

    event RouteSet(address indexed tokenIn, address indexed tokenOut, bytes path);
    event OwnerChanged(address owner);

    error NotOwner();
    error NoRoute(address tokenIn, address tokenOut);
    error BadPath();

    constructor(address owner_, IQuoterV2 quoter_, ISwapRouter02 router_) {
        owner = owner_;
        quoter = quoter_;
        router = router_;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    function routeOf(address tokenIn, address tokenOut) external view returns (bytes memory) {
        return _route[tokenIn][tokenOut];
    }

    /// @notice Sets the route for tokenIn -> tokenOut. An empty path removes it.
    function setRoute(address tokenIn, address tokenOut, bytes calldata path) external onlyOwner {
        if (path.length != 0) {
            // 20-byte token, then (3-byte fee, 20-byte token) per hop
            if (path.length < 43 || (path.length - 20) % 23 != 0) revert BadPath();
            if (address(bytes20(path[:20])) != tokenIn) revert BadPath();
            if (address(bytes20(path[path.length - 20:])) != tokenOut) revert BadPath();
        }
        _route[tokenIn][tokenOut] = path;
        emit RouteSet(tokenIn, tokenOut, path);
    }

    function setOwner(address owner_) external onlyOwner {
        owner = owner_;
        emit OwnerChanged(owner_);
    }

    function quote(address tokenIn, address tokenOut, uint256 amountIn) external returns (uint256 amountOut) {
        (amountOut,,,) = quoter.quoteExactInput(_path(tokenIn, tokenOut), amountIn);
    }

    function swap(address tokenIn, address tokenOut, uint256 amountIn, uint256 minOut, address recipient)
        external
        returns (uint256 amountOut)
    {
        bytes memory path = _path(tokenIn, tokenOut);
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        IERC20(tokenIn).forceApprove(address(router), amountIn);
        amountOut = router.exactInput(ISwapRouter02.ExactInputParams(path, recipient, amountIn, minOut));
        IERC20(tokenIn).forceApprove(address(router), 0);
    }

    function _path(address tokenIn, address tokenOut) internal view returns (bytes memory p) {
        p = _route[tokenIn][tokenOut];
        if (p.length == 0) revert NoRoute(tokenIn, tokenOut);
    }
}
