// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base} from "./Base.t.sol";
import {PlanManager} from "../src/PlanManager.sol";
import {BreakwaterAccount} from "../src/BreakwaterAccount.sol";
import {Pins} from "../src/libraries/Pins.sol";
import {DeadProcessor} from "./mocks/MockProcessor.sol";

contract PlanManagerTest is Base {
    address[] internal basket;
    uint16[] internal weights;

    function setUp() public override {
        super.setUp();
        basket.push(address(nvda));
        basket.push(address(spy));
        weights.push(6000);
        weights.push(4000);
    }

    function _plan(address who, uint128 amount, bool hoursOnly) internal {
        vm.prank(who);
        pm.setPlan(basket, weights, amount, 7 days, 0, hoursOnly);
    }

    /// @notice Gives `who` NVDAx collateral and borrows `amount` through PlanManager.
    function _cashOut(address who, uint256 shares, uint256 amount) internal {
        nvda.mint(who, shares);
        vm.prank(who);
        pm.cashOut(shares, amount);
    }

    // ---------------------------------------------------------------------------------------------
    // Onboarding
    // ---------------------------------------------------------------------------------------------

    function test_onboard_eip7702_oneBatch() public {
        (address eoa, uint256 pk) = makeAddrAndKey("eoa");
        BreakwaterAccount impl = new BreakwaterAccount();
        vm.signAndAttachDelegation(address(impl), pk);
        assertGt(eoa.code.length, 0);
        usdc.mint(eoa, 500e6);

        BreakwaterAccount.Call[] memory calls = new BreakwaterAccount.Call[](7);
        calls[0] = BreakwaterAccount.Call(address(usdc), 0, abi.encodeCall(usdc.approve, (address(pm), type(uint256).max)));
        calls[1] = BreakwaterAccount.Call(address(vault), 0, abi.encodeCall(vault.approve, (address(pm), type(uint256).max)));
        calls[2] = BreakwaterAccount.Call(address(nvda), 0, abi.encodeCall(nvda.approve, (address(pm), type(uint256).max)));
        calls[3] = BreakwaterAccount.Call(address(morpho), 0, abi.encodeCall(morpho.setAuthorization, (address(pm), true)));
        calls[4] = BreakwaterAccount.Call(
            address(pm), 0, abi.encodeCall(pm.configure, (uint64(block.timestamp + 90 days), 60e6, Pins.BALANCED))
        );
        calls[5] = BreakwaterAccount.Call(address(pm), 0, abi.encodeCall(pm.deposit, (500e6)));
        calls[6] = BreakwaterAccount.Call(
            address(pm), 0, abi.encodeCall(pm.setPlan, (basket, weights, uint128(50e6), uint32(7 days), uint64(0), false))
        );
        vm.prank(eoa);
        BreakwaterAccount(payable(eoa)).execute(calls);

        assertEq(vault.maxWithdraw(eoa), 500e6);
        assertTrue(pm.planOf(eoa).active);
        vm.prank(keeper);
        pm.executeTick(eoa);
        assertGt(nvda.balanceOf(eoa), 0);
    }

    function test_account_onlySelfCanExecute() public {
        (address eoa, uint256 pk) = makeAddrAndKey("eoa2");
        vm.signAndAttachDelegation(address(new BreakwaterAccount()), pk);
        vm.prank(keeper);
        vm.expectRevert(BreakwaterAccount.NotSelf.selector);
        BreakwaterAccount(payable(eoa)).execute(new BreakwaterAccount.Call[](0));
    }

    function test_configure_rejectsLongSessions() public {
        vm.prank(alice);
        vm.expectRevert(PlanManager.BadConfig.selector);
        pm.configure(uint64(block.timestamp + 91 days), 100e6, 1);
    }

    // ---------------------------------------------------------------------------------------------
    // Plans and ticks
    // ---------------------------------------------------------------------------------------------

    function test_setPlan_validation() public {
        onboard(alice, 0, Pins.SAFE);
        uint16[] memory bad = new uint16[](2);
        bad[0] = 5000;
        bad[1] = 4000;
        vm.startPrank(alice);
        vm.expectRevert(PlanManager.BadPlan.selector);
        pm.setPlan(basket, bad, 50e6, 7 days, 0, false); // weights sum to 90%
        vm.expectRevert(PlanManager.BadPlan.selector);
        pm.setPlan(basket, weights, 50e6, 3 days, 0, false); // cadence
        vm.expectRevert(PlanManager.BadPlan.selector);
        pm.setPlan(basket, weights, 621e6, 7 days, 0, false); // above what C1 can express
        vm.expectRevert(PlanManager.BadPlan.selector);
        pm.setPlan(basket, weights, 1e6, 7 days, 0, false); // legs under the minimum buy
        address[] memory dup = new address[](2);
        dup[0] = address(nvda);
        dup[1] = address(nvda);
        vm.expectRevert(PlanManager.BadPlan.selector);
        pm.setPlan(dup, weights, 50e6, 7 days, 0, false);
        vm.stopPrank();
    }

    function test_tick_buysBasket_takesFee_isIdempotent() public {
        onboard(alice, 500e6, Pins.SAFE);
        _plan(alice, 50e6, false);

        vm.prank(keeper);
        pm.executeTick(alice);
        // $30 of NVDAx at $200 and $20 of SPYx at $600
        assertEq(nvda.balanceOf(alice), 0.15e18);
        assertApproxEqAbs(spy.balanceOf(alice), uint256(20e18) / 600, 1);
        assertEq(usdc.balanceOf(treasury), 0.125e6);
        assertEq(vault.maxWithdraw(alice), 500e6 - 50.125e6);
        assertEq(usdc.balanceOf(address(pm)), 0);

        uint64 next = pm.planOf(alice).nextTick;
        assertEq(next, block.timestamp + 7 days);
        vm.expectRevert(abi.encodeWithSelector(PlanManager.NotDue.selector, next));
        pm.executeTick(alice);

        vm.warp(next);
        feedN.set(200e8);
        feedS.set(600e8);
        pm.executeTick(alice);
        assertEq(nvda.balanceOf(alice), 0.3e18);
        assertEq(pm.planOf(alice).ticks, 2);
    }

    function test_tick_overCap_isSkipped() public {
        onboard(alice, 500e6, Pins.SAFE);
        vm.prank(alice);
        pm.configure(uint64(block.timestamp + 30 days), 40e6, Pins.SAFE);
        _plan(alice, 50e6, false);
        vm.expectEmit(true, false, false, true, address(pm));
        emit PlanManager.TickSkipped(alice, Pins.REASON_OVER_CAP, uint64(block.timestamp + 30 minutes));
        pm.executeTick(alice);
        assertEq(nvda.balanceOf(alice), 0);
        assertEq(vault.maxWithdraw(alice), 500e6);
    }

    function test_tick_staleOracle_isSkipped() public {
        onboard(alice, 500e6, Pins.SAFE);
        _plan(alice, 50e6, false);
        feedN.setUpdatedAt(block.timestamp - 1 days - 11 minutes);
        vm.expectEmit(true, false, false, true, address(pm));
        emit PlanManager.TickSkipped(alice, Pins.REASON_ORACLE, uint64(block.timestamp + 30 minutes));
        pm.executeTick(alice);
    }

    function test_tick_thinPool_isSkipped() public {
        onboard(alice, 500e6, Pins.SAFE);
        _plan(alice, 50e6, false);
        swap.setHaircut(80); // 0.8% worse than the oracle: over the 50 bps limit, under the 5% trip
        vm.expectEmit(true, false, false, true, address(pm));
        emit PlanManager.TickSkipped(alice, Pins.REASON_ORACLE, uint64(block.timestamp + 30 minutes));
        pm.executeTick(alice);
        assertFalse(guard.paused());
    }

    function test_tick_hoursOnly_waitsForTheMarket() public {
        vm.warp(ts(2026, 11, 28, 12, 0)); // Saturday
        feedN.set(200e8);
        feedS.set(600e8);
        onboard(alice, 500e6, Pins.SAFE);
        _plan(alice, 50e6, true);
        vm.expectEmit(true, false, false, true, address(pm));
        emit PlanManager.TickSkipped(alice, Pins.REASON_PAUSED_OR_CLOSED, uint64(block.timestamp + 30 minutes));
        pm.executeTick(alice);
        // without hours_only the weekend buy goes through (24/7 feeds)
        vm.warp(block.timestamp + 30 minutes);
        feedN.set(200e8);
        feedS.set(600e8);
        _plan(alice, 50e6, false);
        pm.executeTick(alice);
        assertGt(nvda.balanceOf(alice), 0);
    }

    function test_tick_priceDeviation_tripsBreaker() public {
        onboard(alice, 500e6, Pins.SAFE);
        _plan(alice, 50e6, false);
        swap.setHaircut(600);
        pm.executeTick(alice);
        assertTrue(guard.paused());
        swap.setHaircut(0);
        vm.warp(block.timestamp + 30 minutes);
        feedN.set(200e8);
        feedS.set(600e8);
        vm.expectEmit(true, false, false, false, address(pm));
        emit PlanManager.TickSkipped(alice, Pins.REASON_PAUSED_OR_CLOSED, 0);
        pm.executeTick(alice); // still latched
    }

    function test_tick_insufficientFunds_movesToNextWindow() public {
        onboard(alice, 20e6, Pins.SAFE);
        _plan(alice, 50e6, false);
        pm.executeTick(alice);
        assertEq(pm.planOf(alice).nextTick, block.timestamp + 7 days);
    }

    function test_v2_tick_skipsWhenVaultCannotFundWithdrawal() public {
        onboard(alice, 500e6, Pins.SAFE);
        _plan(alice, 50e6, false);
        vault.setLimits(true, 50e6); // cannot fund the tick plus fees
        uint8 reason = pm.SKIP_FUNDS();
        vm.expectEmit(true, false, false, true);
        emit PlanManager.TickSkipped(alice, reason, uint64(block.timestamp + 7 days));
        pm.executeTick(alice);
        assertEq(pm.planOf(alice).nextTick, block.timestamp + 7 days);
        assertEq(pm.planOf(alice).ticks, 0);
        assertEq(pm.accountView(alice).vaultAssets, 500e6);
        assertEq(usdc.balanceOf(treasury), 0);
    }

    function test_v2_tick_withdrawsExactCost() public {
        onboard(alice, 500e6, Pins.SAFE);
        _plan(alice, 50e6, false);
        vault.setLimits(true, type(uint256).max);
        assertEq(vault.maxWithdraw(alice), 0);
        pm.executeTick(alice);
        assertEq(pm.planOf(alice).ticks, 1);
        assertEq(pm.accountView(alice).vaultAssets, 500e6 - 50.125e6);
        assertEq(usdc.balanceOf(treasury), 0.125e6);
    }

    function test_revoke_stopsTicks() public {
        onboard(alice, 500e6, Pins.SAFE);
        _plan(alice, 50e6, false);
        vm.prank(alice);
        pm.revoke();
        vm.expectRevert(PlanManager.NoPlan.selector);
        pm.executeTick(alice);
    }

    function test_sessionExpiry() public {
        onboard(alice, 500e6, Pins.SAFE);
        _plan(alice, 50e6, false);
        vm.warp(block.timestamp + 91 days);
        feedN.set(200e8);
        feedS.set(600e8);
        vm.expectRevert(PlanManager.SessionExpired.selector);
        pm.executeTick(alice);
    }

    function test_vaultYield_staysWithTheAccount() public {
        onboard(alice, 500e6, Pins.SAFE);
        vault.addYield(25e6);
        assertEq(vault.maxWithdraw(alice), 525e6);
    }

    // ---------------------------------------------------------------------------------------------
    // Cash out
    // ---------------------------------------------------------------------------------------------

    function test_cashOut_upToBalancedCap() public {
        onboard(alice, 0, Pins.BALANCED);
        // 10 NVDAx at $200 = $2,000. 690 + 0.20% fee = 691.38 -> 35% (ceil): allowed
        _cashOut(alice, 10e18, 690e6);
        assertEq(usdc.balanceOf(alice), 690e6);
        assertEq(usdc.balanceOf(treasury), 1.38e6);
        assertEq(pm.accountView(alice).ltvPct, 35);
        // one more dollar would be 36%
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PlanManager.GuardDenied.selector, uint8(36)));
        pm.cashOut(0, 15e6);
    }

    function test_cashOut_weekendCapIs25() public {
        vm.warp(ts(2026, 11, 28, 12, 0));
        setPriceN(200);
        onboard(alice, 0, Pins.BALANCED);
        nvda.mint(alice, 10e18);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PlanManager.GuardDenied.selector, uint8(35)));
        pm.cashOut(10e18, 690e6);
        vm.prank(alice);
        pm.cashOut(10e18, 490e6); // 491 / 2000 = 24.6% -> 25
    }

    function test_cashOut_safeProfileNeverBorrows() public {
        onboard(alice, 0, Pins.SAFE);
        nvda.mint(alice, 10e18);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PlanManager.GuardDenied.selector, uint8(1)));
        pm.cashOut(10e18, 10e6);
    }

    function test_cashOut_blockedWhenPaused() public {
        onboard(alice, 0, Pins.BALANCED);
        vm.prank(guardian);
        guard.guardianPause();
        nvda.mint(alice, 10e18);
        vm.prank(alice);
        vm.expectRevert();
        pm.cashOut(10e18, 100e6);
    }

    // ---------------------------------------------------------------------------------------------
    // Risk checks and trims
    // ---------------------------------------------------------------------------------------------

    function test_checkRisk_holdsMidweek_trimsFridayFromVaultFirst() public {
        onboard(alice, 300e6, Pins.BALANCED);
        _cashOut(alice, 10e18, 690e6);
        assertFalse(pm.checkRisk(alice));

        vm.warp(ts(2026, 11, 27, 16, 5)); // Black Friday, 2 hours before the 13:00 ET close
        setPriceN(200);
        assertEq(guard.marketState(), Pins.CLOSING_SOON);
        vm.prank(keeper);
        assertTrue(pm.checkRisk(alice));
        PlanManager.AccountView memory v = pm.accountView(alice);
        assertLe(v.ltvPct, 25);
        assertEq(v.collateral, 10e18, "vault cash covered it: no stock sold");
        assertFalse(pm.checkRisk(alice), "no churn after the trim");
    }

    function test_checkRisk_sellsSmallestSliceWhenNoCash() public {
        onboard(alice, 0, Pins.BALANCED);
        _cashOut(alice, 10e18, 690e6);
        vm.warp(ts(2026, 11, 27, 16, 5));
        setPriceN(200);
        pm.checkRisk(alice);
        PlanManager.AccountView memory v = pm.accountView(alice);
        assertLe(v.ltvPct, 25);
        assertGe(v.ltvPct, 24);
        // (691.38 - 24% x 2000) / 0.76 = $278 of stock, plus 50 bps slippage room: ~1.40 NVDAx
        assertGt(v.collateral, 8.59e18);
        assertLt(v.collateral, 8.61e18);
        assertEq(usdc.balanceOf(address(pm)), 0);
        assertEq(nvda.balanceOf(address(pm)), 0);
    }

    function test_v2_trim_usesVaultCashFirst() public {
        onboard(alice, 300e6, Pins.BALANCED);
        _cashOut(alice, 10e18, 690e6);
        vault.setLimits(true, type(uint256).max);
        vm.warp(ts(2026, 11, 27, 16, 5));
        setPriceN(200);
        assertTrue(pm.checkRisk(alice));
        PlanManager.AccountView memory v = pm.accountView(alice);
        assertEq(v.debt, 480e6);
        assertEq(v.collateral, 10e18);
        assertEq(v.vaultAssets, 88.62e6);
    }

    function test_v2_trim_sellsCollateralWhenVaultWithdrawalFails() public {
        onboard(alice, 300e6, Pins.BALANCED);
        _cashOut(alice, 10e18, 690e6);
        vault.setLimits(true, 0);
        vm.warp(ts(2026, 11, 27, 16, 5));
        setPriceN(200);
        assertTrue(pm.checkRisk(alice));
        PlanManager.AccountView memory v = pm.accountView(alice);
        assertLe(v.ltvPct, 25);
        assertLt(v.collateral, 10e18);
        assertGe(v.vaultAssets, 300e6);
    }

    function test_checkRisk_staleOracle_trimsAbove25() public {
        onboard(alice, 0, Pins.BALANCED);
        _cashOut(alice, 10e18, 590e6); // ~30%
        feedN.setUpdatedAt(block.timestamp - 2 days);
        assertTrue(pm.checkRisk(alice));
        assertLe(pm.accountView(alice).ltvPct, 25);
    }

    function test_checkRisk_thinLiquidity_keepsVaultRepayment() public {
        onboard(alice, 100e6, Pins.BALANCED);
        _cashOut(alice, 10e18, 690e6);
        vm.warp(ts(2026, 11, 27, 16, 5));
        setPriceN(200);
        swap.setBroken(true);
        pm.checkRisk(alice);
        PlanManager.AccountView memory v = pm.accountView(alice);
        assertEq(v.vaultAssets, 0, "vault cash was used");
        assertEq(v.collateral, 10e18, "sale failed, retried next run");
        assertLt(v.ltvPct, 35);
    }

    /// @notice The demo: guarded and unguarded twins borrow at 35%; the guard trims on Friday; a 45% gap at
    ///         Monday's open liquidates the twin and not the Breakwater account.
    function test_demo_weekendGap() public {
        onboard(alice, 0, Pins.BALANCED);
        _cashOut(alice, 10e18, 690e6);

        nvda.mint(twin, 10e18);
        vm.startPrank(twin);
        nvda.approve(address(morpho), type(uint256).max);
        morpho.supplyCollateral(mp, 10e18, twin, "");
        morpho.borrow(mp, 691.38e6, 0, twin, twin);
        vm.stopPrank();

        vm.warp(ts(2026, 11, 27, 16, 5));
        setPriceN(200);
        vm.prank(keeper);
        pm.checkRisk(alice);

        vm.warp(ts(2026, 11, 30, 14, 30)); // Monday open
        setPriceN(110); // -45%
        assertFalse(morpho.isHealthy(mp, twin), "twin liquidatable");
        assertTrue(morpho.isHealthy(mp, alice), "breakwater survives");
    }

    // ---------------------------------------------------------------------------------------------
    // Exits (GRD-3, GRD-4)
    // ---------------------------------------------------------------------------------------------

    function test_withdraw_v1SucceedsForLiquidPartOfVaultBalance() public {
        _withdrawLiquidPortion(false, 200e6);
    }

    function test_withdraw_v2SucceedsForLiquidPartOfVaultBalance() public {
        _withdrawLiquidPortion(true, 0);
    }

    function _withdrawLiquidPortion(bool v2Limits, uint256 reportedLimit) internal {
        onboard(alice, 500e6, Pins.SAFE);
        vault.setLimits(v2Limits, 200e6);
        uint256 balance = pm.accountView(alice).vaultAssets;
        assertEq(balance, 500e6);
        assertEq(vault.maxWithdraw(alice), reportedLimit);

        vm.startPrank(alice);
        vm.expectRevert();
        pm.withdraw(balance);
        pm.withdraw(200e6);
        vm.stopPrank();

        assertEq(usdc.balanceOf(alice), 200e6);
        assertEq(pm.accountView(alice).vaultAssets, 300e6);
    }

    function test_exits_workWithDeadProcessor() public {
        onboard(alice, 1000e6, Pins.BALANCED);
        _cashOut(alice, 10e18, 300e6);
        vm.etch(address(proc), address(new DeadProcessor()).code);

        // risk-increasing paths are closed
        vm.prank(alice);
        vm.expectRevert();
        pm.cashOut(0, 1e6);

        // exits are open
        vm.startPrank(alice);
        pm.withdraw(100e6);
        usdc.approve(address(pm), type(uint256).max);
        pm.repay(50e6);
        pm.closeAll(false);
        vm.stopPrank();
        PlanManager.AccountView memory v = pm.accountView(alice);
        assertEq(v.debt, 0);
        assertEq(v.collateral, 0);
        assertEq(v.vaultAssets, 0);
        assertEq(nvda.balanceOf(alice), 10e18);
    }

    function test_exits_workWhenBreakerTripped() public {
        onboard(alice, 1000e6, Pins.BALANCED);
        _cashOut(alice, 10e18, 300e6);
        vm.prank(guardian);
        guard.guardianPause();
        vm.prank(alice);
        pm.closeAll(false);
        assertEq(pm.accountView(alice).debt, 0);
    }

    function test_closeAll_sellsCollateralWhenAsked() public {
        onboard(alice, 0, Pins.BALANCED);
        _cashOut(alice, 10e18, 600e6);
        vm.prank(alice);
        vm.expectRevert();
        pm.closeAll(false);
        vm.prank(alice);
        pm.closeAll(true);
        PlanManager.AccountView memory v = pm.accountView(alice);
        assertEq(v.debt, 0);
        assertEq(v.collateral, 0);
        assertGt(nvda.balanceOf(alice), 6.9e18);
    }

    function test_v2_closeAll_repaysFromVaultAndRedeemsTheRest() public {
        onboard(alice, 500e6, Pins.BALANCED);
        _cashOut(alice, 10e18, 300e6);
        vault.setLimits(true, type(uint256).max);
        vm.prank(alice);
        pm.closeAll(false);
        assertEq(pm.accountView(alice).debt, 0);
        assertEq(vault.balanceOf(alice), 0);
        assertEq(nvda.balanceOf(alice), 10e18);
        assertEq(usdc.balanceOf(alice), 499.4e6);
    }

    function test_v2_closeAll_requiresConsentToSellIfVaultWithdrawalFails() public {
        onboard(alice, 500e6, Pins.BALANCED);
        _cashOut(alice, 10e18, 300e6);
        vault.setLimits(true, 0);
        vm.prank(alice);
        vm.expectRevert();
        pm.closeAll(false);
        PlanManager.AccountView memory v = pm.accountView(alice);
        assertEq(v.debt, 300.6e6);
        assertEq(v.collateral, 10e18);
        assertEq(v.vaultAssets, 500e6);
    }

    function test_onlyMorphoCanCallBack() public {
        vm.expectRevert(PlanManager.UnexpectedCallback.selector);
        pm.onMorphoRepay(1, abi.encode(alice, uint256(1)));
        vm.expectRevert(PlanManager.OnlySelf.selector);
        pm.sellAndRepay(alice, 1, 1, false);
    }
}
