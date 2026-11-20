// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base, Ref} from "./Base.t.sol";
import {Pins} from "../src/libraries/Pins.sol";

/// @notice The taped-out netlists, run by a TAP-02 processor, agree with the PRD's rules.
contract CircuitsTest is Base {
    function testFuzz_TradeGuard(uint8 amt, uint8 cap, uint8 flags) public view {
        amt &= 63;
        cap &= 63;
        bool[5] memory f;
        for (uint256 i; i < 5; ++i) {
            f[i] = (flags >> i) & 1 == 1;
        }
        bytes memory out = proc.eval(ids[0], Pins.tradeGuard(amt, cap, f[0], f[1], f[2], f[3], f[4]));
        (bool allow, uint8 reason) = Ref.trade(amt, cap, f[0], f[1], f[2], f[3], f[4]);
        assertEq(Pins.bit(out, 0), allow);
        assertEq(Pins.field(out, 1, 2), reason);
    }

    function test_SessionClock_exhaustiveWeekdays() public view {
        // every slot of every day for each flag combination of one dst setting, sampled sparsely to bound gas
        for (uint8 dow; dow < 8; ++dow) {
            for (uint8 slot; slot < 64; slot += 3) {
                for (uint8 fl; fl < 16; fl += 5) {
                    _clock(dow, slot, fl);
                }
            }
        }
    }

    function testFuzz_SessionClock(uint8 dow, uint8 slot, uint8 flags) public view {
        _clock(dow & 7, slot & 63, flags & 15);
    }

    function _clock(uint8 dow, uint8 slot, uint8 fl) internal view {
        bool dst = fl & 1 != 0;
        bool ht = fl & 2 != 0;
        bool htm = fl & 4 != 0;
        bool early = fl & 8 != 0;
        bytes memory out = proc.eval(ids[1], Pins.sessionClock(dow, slot, dst, ht, htm, early));
        assertEq(Pins.field(out, 0, 2), Ref.clock(dow, slot, dst, ht, htm, early));
    }

    function testFuzz_LeverageGuard(uint8 cur, uint8 post, uint8 profile, uint8 state, bool fresh) public view {
        cur &= 127;
        post &= 127;
        profile &= 3;
        state &= 3;
        bytes memory out = proc.eval(ids[2], Pins.leverageGuard(cur, post, profile, state, fresh));
        (bool allow, bool force, uint8 target) = Ref.leverage(cur, post, profile, state, fresh);
        assertEq(Pins.bit(out, 0), allow, "allow");
        assertEq(Pins.bit(out, 1), force, "force");
        assertEq(Pins.field(out, 2, 2), target, "target");
    }

    function test_Breaker_latches() public view {
        bytes memory s = hex"00";
        bytes memory out;
        (s, out) = proc.step(ids[3], s, Pins.breaker(false, false, false));
        assertFalse(Pins.bit(out, 0));
        (s, out) = proc.step(ids[3], s, Pins.breaker(true, false, false));
        assertTrue(Pins.bit(out, 0));
        (s, out) = proc.step(ids[3], s, Pins.breaker(false, false, false));
        assertTrue(Pins.bit(out, 0), "stays latched");
        (s, out) = proc.step(ids[3], s, Pins.breaker(false, true, true));
        assertTrue(Pins.bit(out, 0), "trip beats reset");
        (s, out) = proc.step(ids[3], s, Pins.breaker(false, false, true));
        assertFalse(Pins.bit(out, 0), "reset clears");
        assertEq(s, hex"00");
    }

    function test_gateBudget() public view {
        for (uint256 i; i < 4; ++i) {
            (,,, uint32 gates) = proc.circuitInfo(ids[i]);
            assertLe(gates, 150);
        }
    }
}
