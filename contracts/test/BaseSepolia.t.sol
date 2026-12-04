// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {DeployBaseSepolia} from "../script/DeployBaseSepolia.s.sol";
import {TestnetPriceFeed} from "../src/testnet/TestnetPriceFeed.sol";
import {Pins} from "../src/libraries/Pins.sol";

contract BaseSepoliaDeployment is DeployBaseSepolia {
    function deploy() external returns (Stack memory) {
        return _deploy(address(this), address(this), address(this));
    }
}

contract BaseSepoliaTest is Test {
    DeployBaseSepolia.Stack internal stack;
    address internal user = makeAddr("user");

    function setUp() public {
        vm.chainId(84532);
        BaseSepoliaDeployment deployment = new BaseSepoliaDeployment();
        vm.prank(address(deployment));
        stack = deployment.deploy();
        vm.warp(vm.getBlockTimestamp() + 2 days);
    }

    function test_mockPricesStayFresh() public view {
        (, int256 nvda,, uint256 updatedN,) = stack.feedN.latestRoundData();
        (, int256 spy,, uint256 updatedS,) = stack.feedS.latestRoundData();
        assertEq(nvda, 200e8);
        assertEq(spy, 600e8);
        assertEq(updatedN, block.timestamp);
        assertEq(updatedS, block.timestamp);
    }

    function test_mockPriceOnlySettableByOwner() public {
        vm.prank(user);
        vm.expectRevert(TestnetPriceFeed.NotOwner.selector);
        stack.feedN.set(210e8);

        vm.prank(stack.pm.owner());
        stack.feedN.set(210e8);
        assertEq(stack.feedN.answer(), 210e8);
    }

    function test_mockFeedCannotDeployOnOtherChains() public {
        vm.chainId(196);
        vm.expectRevert(TestnetPriceFeed.NotBaseSepolia.selector);
        new TestnetPriceFeed(address(this), 200e8);
    }

    function test_tickBuysBothAssetsAfterOldHeartbeat() public {
        address[] memory tokens = new address[](2);
        tokens[0] = address(stack.nvda);
        tokens[1] = address(stack.spy);
        uint16[] memory weights = new uint16[](2);
        weights[0] = 6000;
        weights[1] = 4000;

        vm.startPrank(user);
        stack.faucet.claim();
        stack.usdc.approve(address(stack.pm), 50e6);
        stack.vault.approve(address(stack.pm), type(uint256).max);
        stack.pm.configure(uint64(block.timestamp + 30 days), 10e6, Pins.SAFE);
        stack.pm.deposit(50e6);
        stack.pm.setPlan(tokens, weights, 10e6, 1 days, 0, false);
        vm.stopPrank();

        uint256 nvdaBefore = stack.nvda.balanceOf(user);
        uint256 spyBefore = stack.spy.balanceOf(user);
        stack.pm.executeTick(user);
        assertEq(stack.pm.planOf(user).ticks, 1);
        assertGt(stack.nvda.balanceOf(user), nvdaBefore);
        assertGt(stack.spy.balanceOf(user), spyBefore);
    }

    function test_cashOutAfterOldHeartbeat() public {
        vm.startPrank(user);
        stack.faucet.claim();
        uint256 usdcBefore = stack.usdc.balanceOf(user);
        stack.nvda.approve(address(stack.pm), 1e18);
        stack.morpho.setAuthorization(address(stack.pm), true);
        stack.pm.configure(uint64(block.timestamp + 30 days), 10e6, Pins.BALANCED);
        stack.pm.cashOut(1e18, 10e6);
        vm.stopPrank();

        assertEq(stack.usdc.balanceOf(user), usdcBefore + 10e6);
    }
}
