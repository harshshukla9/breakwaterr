// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base} from "./Base.t.sol";
import {PlanManager} from "../src/PlanManager.sol";
import {Pins} from "../src/libraries/Pins.sol";

/// @notice BRW-2: Boost buys more of the market's xStock with borrowed USDC, up to 1.3x exposure (23% LTV),
///         only while the market is open, and is trimmed to 15% before weekends.
contract BoostTest is Base {
    function setUp() public override {
        super.setUp();
        onboard(alice, 500e6, Pins.BOOST);
        vm.startPrank(alice);
        pm.configure(uint64(block.timestamp + 90 days), 620e6, Pins.BOOST);
        nvda.mint(alice, 10e18);
        pm.cashOut(10e18, 0); // $2,000 of NVDAx as collateral, no debt
        vm.stopPrank();
    }

    function test_boost_buysCollateralWithBorrowedUsdc() public {
        vm.prank(alice);
        pm.boost(460e6);
        PlanManager.AccountView memory v = pm.accountView(alice);
        assertEq(v.debt, 460.92e6, "borrow plus 0.20% fee");
        assertEq(v.collateral, 12.3e18, "$460 of NVDAx at $200 added");
        assertEq(v.ltvPct, 19);
        assertEq(usdc.balanceOf(treasury), 0.92e6);
        assertEq(usdc.balanceOf(address(pm)), 0);
        assertEq(nvda.balanceOf(address(pm)), 0);
        // exposure: value / equity
        uint256 exposureBps = v.collateralValue * 10_000 / (v.collateralValue - v.debt);
        assertApproxEqAbs(exposureBps, 12_300, 100);
    }

    function test_boost_cappedAt23Percent() public {
        vm.startPrank(alice);
        pm.boost(460e6);
        vm.expectRevert(abi.encodeWithSelector(PlanManager.GuardDenied.selector, 25));
        pm.boost(200e6);
        pm.boost(100e6); // 562 / 2560 = 22% stays under the cap
        vm.stopPrank();
        assertLe(pm.accountView(alice).ltvPct, 23);
    }

    function test_boost_refusedOutsideMarketHours() public {
        vm.warp(ts(2026, 11, 25, 19, 30)); // CLOSING_SOON before Thanksgiving
        setPriceN(200);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PlanManager.GuardDenied.selector, 0));
        pm.boost(100e6);

        vm.warp(ts(2026, 11, 28, 15, 0)); // Saturday
        setPriceN(200);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PlanManager.GuardDenied.selector, 0));
        pm.boost(100e6);
    }

    function test_boost_refusedWhenBreakerTrippedOrOverCap() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PlanManager.GuardDenied.selector, 0));
        pm.boost(630e6); // over the $620 per-tick cap

        vm.prank(guardian);
        guard.guardianPause();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PlanManager.GuardDenied.selector, 0));
        pm.boost(100e6);
    }

    function test_boost_onlyForBoostProfile() public {
        vm.prank(alice);
        pm.configure(uint64(block.timestamp + 90 days), 620e6, Pins.BALANCED);
        vm.prank(alice);
        vm.expectRevert(PlanManager.BadConfig.selector);
        pm.boost(100e6);
    }

    function test_boost_trimmedTo15BeforeTheWeekend() public {
        vm.prank(alice);
        pm.boost(460e6); // 19%: fine on a weekday, over 15 + 3 at the weekend
        vm.warp(ts(2026, 11, 25, 19, 30));
        setPriceN(200);
        feedS.set(600e8);
        assertTrue(pm.checkRisk(alice));
        assertLe(pm.accountView(alice).ltvPct, 15);
    }
}
