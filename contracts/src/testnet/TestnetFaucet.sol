// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {MockERC20} from "../../test/mocks/Mocks.sol";

/// @notice Public Base Sepolia faucet: capped USDC + mock xStocks per address on a cooldown.
///         Tokens remain MockERC20s (mint is open for Morpho/swap demos); the faucet is the UX path.
contract TestnetFaucet {
    MockERC20 public immutable usdc;
    MockERC20 public immutable nvda;
    MockERC20 public immutable spy;

    uint256 public immutable usdcAmount;
    uint256 public immutable nvdaAmount;
    uint256 public immutable spyAmount;
    uint256 public immutable cooldown;

    mapping(address => uint256) public lastClaim;

    event Claimed(address indexed account, uint256 usdcAmount, uint256 nvdaAmount, uint256 spyAmount);

    error CooldownActive(uint256 readyAt);

    constructor(
        MockERC20 usdc_,
        MockERC20 nvda_,
        MockERC20 spy_,
        uint256 usdcAmount_,
        uint256 nvdaAmount_,
        uint256 spyAmount_,
        uint256 cooldown_
    ) {
        usdc = usdc_;
        nvda = nvda_;
        spy = spy_;
        usdcAmount = usdcAmount_;
        nvdaAmount = nvdaAmount_;
        spyAmount = spyAmount_;
        cooldown = cooldown_;
    }

    function readyAt(address account) public view returns (uint256) {
        uint256 last = lastClaim[account];
        if (last == 0) return 0;
        return last + cooldown;
    }

    function canClaim(address account) external view returns (bool) {
        return block.timestamp >= readyAt(account);
    }

    function claim() external {
        uint256 ready = readyAt(msg.sender);
        if (block.timestamp < ready) revert CooldownActive(ready);
        lastClaim[msg.sender] = block.timestamp;
        usdc.mint(msg.sender, usdcAmount);
        nvda.mint(msg.sender, nvdaAmount);
        spy.mint(msg.sender, spyAmount);
        emit Claimed(msg.sender, usdcAmount, nvdaAmount, spyAmount);
    }
}
