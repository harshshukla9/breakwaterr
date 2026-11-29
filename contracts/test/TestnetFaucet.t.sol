// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {MockERC20} from "./mocks/Mocks.sol";
import {TestnetFaucet} from "../src/testnet/TestnetFaucet.sol";

contract TestnetFaucetTest is Test {
    MockERC20 usdc;
    MockERC20 nvda;
    MockERC20 spy;
    TestnetFaucet faucet;
    address user = address(0xBEEF);

    function setUp() public {
        usdc = new MockERC20("USDC", "USDC", 6);
        nvda = new MockERC20("NVDAx", "NVDAx", 18);
        spy = new MockERC20("SPYx", "SPYx", 18);
        faucet = new TestnetFaucet(usdc, nvda, spy, 2_000e6, 10e18, 3e18, 1 days);
    }

    function test_claimOnce() public {
        vm.prank(user);
        faucet.claim();
        assertEq(usdc.balanceOf(user), 2_000e6);
        assertEq(nvda.balanceOf(user), 10e18);
        assertEq(spy.balanceOf(user), 3e18);
    }

    function test_cooldownBlocksSecondClaim() public {
        vm.prank(user);
        faucet.claim();
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(TestnetFaucet.CooldownActive.selector, block.timestamp + 1 days));
        faucet.claim();
        vm.warp(block.timestamp + 1 days);
        vm.prank(user);
        faucet.claim();
        assertEq(usdc.balanceOf(user), 4_000e6);
    }
}
