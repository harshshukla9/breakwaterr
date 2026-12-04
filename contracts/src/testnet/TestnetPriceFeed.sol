// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IAggregatorV3} from "../interfaces/External.sol";

/// @notice A manually set mock price that never expires on Base Sepolia.
contract TestnetPriceFeed is IAggregatorV3 {
    uint8 public constant decimals = 8;
    address public immutable owner;
    int256 public answer;

    error NotBaseSepolia();
    error NotOwner();

    constructor(address owner_, int256 answer_) {
        if (block.chainid != 84532) revert NotBaseSepolia();
        owner = owner_;
        answer = answer_;
    }

    function set(int256 answer_) external {
        if (msg.sender != owner) revert NotOwner();
        answer = answer_;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (1, answer, block.timestamp, block.timestamp, 1);
    }
}
