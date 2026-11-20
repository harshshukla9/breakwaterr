// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base} from "./Base.t.sol";
import {Pins} from "../src/libraries/Pins.sol";

/// @notice executeTick and checkRisk are permissionless, so the caller picks the gas limit, and eth_estimateGas
///         searches for the lowest one that does not revert. A limit that starves only an inner call (processor
///         eval, oracle, quote) must make the whole call revert, never land in the fail-closed branch: there a
///         due trim silently does not happen, or someone else's tick is skipped for 30 minutes.
contract GasGriefTest is Base {
    uint256 internal constant FROM = 40_000;
    uint256 internal constant TO = 1_600_000;
    uint256 internal constant STEP = 1_000;

    function setUp() public override {
        super.setUp();
        onboard(alice, 1_000e6, Pins.BALANCED);
    }

    function test_checkRisk_starvedGas_neverSkipsADueTrim() public {
        nvda.mint(alice, 10e18);
        vm.prank(alice);
        pm.cashOut(10e18, 690e6); // 35% on Tuesday
        // Wednesday before Thanksgiving, 19:30 UTC: CLOSING_SOON, so LeverageGuard orders a trim to 25%
        vm.warp(ts(2026, 11, 25, 19, 30));
        setPriceN(200);
        feedS.set(600e8);
        uint256 debt = pm.accountView(alice).debt;

        uint256 succeeded;
        for (uint256 g = FROM; g <= TO; g += STEP) {
            uint256 snap = vm.snapshotState();
            (bool ok,) = address(pm).call{gas: g}(abi.encodeCall(pm.checkRisk, (alice)));
            if (ok) {
                succeeded++;
                assertLt(pm.accountView(alice).debt, debt, string.concat("no trim at gas ", vm.toString(g)));
            }
            vm.revertToState(snap);
        }
        assertGt(succeeded, 0, "sweep never reached enough gas");
    }

    function test_executeTick_starvedGas_neverSkipsADueTick() public {
        address[] memory tokens = new address[](2);
        tokens[0] = address(nvda);
        tokens[1] = address(spy);
        uint16[] memory w = new uint16[](2);
        w[0] = 6_000;
        w[1] = 4_000;
        vm.prank(alice);
        pm.setPlan(tokens, w, 50e6, 7 days, 0, false);

        uint256 succeeded;
        for (uint256 g = FROM; g <= TO; g += STEP) {
            uint256 snap = vm.snapshotState();
            (bool ok,) = address(pm).call{gas: g}(abi.encodeCall(pm.executeTick, (alice)));
            if (ok) {
                succeeded++;
                assertEq(pm.planOf(alice).ticks, 1, string.concat("tick skipped at gas ", vm.toString(g)));
            }
            vm.revertToState(snap);
        }
        assertGt(succeeded, 0, "sweep never reached enough gas");
    }
}
