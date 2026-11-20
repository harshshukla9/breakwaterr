// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base} from "./Base.t.sol";
import {GuardRouter} from "../src/GuardRouter.sol";
import {MarketTime} from "../src/libraries/MarketTime.sol";
import {Pins} from "../src/libraries/Pins.sol";
import {ITapeoutProcessor} from "../src/interfaces/ITapeout.sol";
import {MockProcessor, DeadProcessor} from "./mocks/MockProcessor.sol";

contract MarketTimeTest is Base {
    function test_dowSlotDst() public pure {
        uint256 t = ts(2026, 11, 27, 16, 0); // Friday
        assertEq(MarketTime.dow(MarketTime.dayIndex(t)), 4);
        assertEq(MarketTime.slot(t), 32);
        assertFalse(MarketTime.isUsDst(t));
        assertTrue(MarketTime.isUsDst(ts(2026, 7, 10, 12, 0)));
        // 2026: DST from Sun Mar 8 07:00 UTC to Sun Nov 1 06:00 UTC
        assertFalse(MarketTime.isUsDst(ts(2026, 3, 8, 6, 59)));
        assertTrue(MarketTime.isUsDst(ts(2026, 3, 8, 7, 0)));
        assertTrue(MarketTime.isUsDst(ts(2026, 11, 1, 5, 59)));
        assertFalse(MarketTime.isUsDst(ts(2026, 11, 1, 6, 0)));
        // 2027: Mar 14 and Nov 7
        assertTrue(MarketTime.isUsDst(ts(2027, 3, 14, 7, 0)));
        assertFalse(MarketTime.isUsDst(ts(2027, 11, 7, 6, 0)));
        assertEq(MarketTime.yearOf(MarketTime.dayIndex(ts(2027, 1, 1, 0, 0))), 2027);
        assertEq(MarketTime.yearOf(MarketTime.dayIndex(ts(2026, 12, 31, 23, 59))), 2026);
    }
}

contract GuardRouterTest is Base {
    function test_marketState_calendar() public view {
        // Wed Nov 25 2026: Thanksgiving tomorrow -> CLOSING_SOON from 19:00 UTC
        assertEq(_stateAt(ts(2026, 11, 25, 18, 30)), Pins.SESSION);
        assertEq(_stateAt(ts(2026, 11, 25, 19, 0)), Pins.CLOSING_SOON);
        assertEq(_stateAt(ts(2026, 11, 26, 15, 0)), Pins.CLOSED); // Thanksgiving
        // Fri Nov 27 2026: half day, closes 18:00 UTC -> CLOSING_SOON from 16:00 UTC
        assertEq(_stateAt(ts(2026, 11, 27, 15, 59)), Pins.SESSION);
        assertEq(_stateAt(ts(2026, 11, 27, 16, 0)), Pins.CLOSING_SOON);
        assertEq(_stateAt(ts(2026, 11, 27, 22, 0)), Pins.CLOSING_SOON);
        assertEq(_stateAt(ts(2026, 11, 28, 12, 0)), Pins.CLOSED);
        assertEq(_stateAt(ts(2026, 11, 30, 8, 0)), Pins.EXTENDED); // Monday pre-market
        assertEq(_stateAt(ts(2026, 11, 30, 14, 30)), Pins.SESSION);
        // summer Friday (dst): CLOSING_SOON from 18:00 UTC
        assertEq(_stateAt(ts(2026, 7, 10, 17, 59)), Pins.SESSION);
        assertEq(_stateAt(ts(2026, 7, 10, 18, 0)), Pins.CLOSING_SOON);
        // Thu Dec 24 2026 early close, Christmas Friday
        assertEq(_stateAt(ts(2026, 12, 24, 16, 0)), Pins.CLOSING_SOON);
        assertEq(_stateAt(ts(2026, 12, 25, 16, 0)), Pins.CLOSED);
    }

    function _stateAt(uint256 t) internal view returns (uint8 s) {
        bool ok;
        (s, ok) = guard.marketStateAt(t);
        assertTrue(ok);
    }

    function test_onlyManagerDecides() public {
        vm.expectRevert(GuardRouter.NotManager.selector);
        guard.tradeCheck(alice, 1, 2, true, true, false, false);
        vm.expectRevert(GuardRouter.NotManager.selector);
        guard.leverageCheck(alice, 0, 10, 1, true);
    }

    function test_tradeCheck_emitsDecisions() public {
        vm.prank(address(pm));
        vm.expectEmit(true, true, false, false, address(guard));
        emit GuardRouter.Decision(alice, 1, ids[1], "", "");
        (bool allow, uint8 reason) = guard.tradeCheck(alice, 5, 10, true, true, false, false);
        assertTrue(allow);
        assertEq(reason, 0);
        vm.prank(address(pm));
        (allow, reason) = guard.tradeCheck(alice, 11, 10, true, true, false, false);
        assertFalse(allow);
        assertEq(reason, 1);
    }

    function test_breaker_deviationTripsAndCooldown() public {
        vm.prank(address(pm));
        (bool allow, uint8 reason) = guard.tradeCheck(alice, 5, 10, true, true, true, false);
        assertFalse(allow);
        assertEq(reason, 3);
        assertTrue(guard.paused());
        // borrowing is blocked while paused, trims are not
        vm.prank(address(pm));
        (bool allowBorrow,,) = guard.leverageCheck(alice, 0, 10, 1, true);
        assertFalse(allowBorrow);
        vm.prank(address(pm));
        (, bool force, uint8 target) = guard.leverageCheck(alice, 45, 45, 1, true);
        assertTrue(force);
        assertEq(target, 1);

        vm.prank(owner);
        vm.expectRevert(GuardRouter.Cooldown.selector);
        guard.resetBreaker();
        vm.warp(block.timestamp + 1 hours);
        vm.prank(owner);
        guard.resetBreaker();
        assertFalse(guard.paused());
    }

    function test_guardianPause() public {
        vm.expectRevert(GuardRouter.NotGuardian.selector);
        guard.guardianPause();
        vm.prank(guardian);
        guard.guardianPause();
        assertTrue(guard.paused());
    }

    function test_deadProcessor_failsClosed() public {
        vm.etch(address(proc), address(new DeadProcessor()).code);
        (uint8 s, bool ok) = guard.marketStateAt(block.timestamp);
        assertEq(s, Pins.CLOSED);
        assertFalse(ok);
        vm.prank(address(pm));
        (bool allow,) = guard.tradeCheck(alice, 1, 10, true, true, false, false);
        assertFalse(allow);
        vm.prank(address(pm));
        (bool allowBorrow, bool force,) = guard.leverageCheck(alice, 0, 10, 1, true);
        assertFalse(allowBorrow);
        assertFalse(force);
    }

    function test_circuitSwitch_timelocked() public {
        MockProcessor p2 = new MockProcessor();
        uint256[4] memory ids2;
        for (uint256 i; i < 4; ++i) {
            (uint32 nIn, uint32 nOut,,) = proc.circuitInfo(ids[i]);
            ids2[i] = p2.tapeout(proc.netlist(ids[i]), nIn, nOut);
        }
        vm.expectRevert(GuardRouter.NotOwner.selector);
        guard.proposeCircuits(ITapeoutProcessor(address(p2)), ids2);
        vm.prank(owner);
        guard.proposeCircuits(ITapeoutProcessor(address(p2)), ids2);
        vm.expectRevert(GuardRouter.NotReady.selector);
        guard.executeCircuits();
        vm.warp(block.timestamp + 24 hours);
        guard.executeCircuits();
        assertEq(address(guard.processor()), address(p2));
    }

    function test_rejectsWrongPinout() public {
        uint256[4] memory bad = ids;
        bad[0] = ids[1]; // SessionClock in the TradeGuard slot
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(GuardRouter.BadCircuit.selector, uint8(0)));
        guard.proposeCircuits(ITapeoutProcessor(address(proc)), bad);
    }
}
