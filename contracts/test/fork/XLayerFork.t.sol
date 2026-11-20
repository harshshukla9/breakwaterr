// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ITapeoutProcessor, ITapeoutTransistors} from "../../src/interfaces/ITapeout.sol";
import {Pins} from "../../src/libraries/Pins.sol";
import {Ref} from "../Base.t.sol";
import {Circuits} from "../../script/Circuits.sol";
import {XLayer, ITapeoutFactory} from "../../script/XLayer.sol";

/// @notice Tapes C1 to C4 out on the real X Layer processor (on a fork) and checks its answers.
///   XLAYER_RPC=https://rpc.xlayer.tech forge test --match-path test/fork/*
contract XLayerForkTest is Test {
    ITapeoutProcessor internal p;
    uint256[4] internal ids;

    function setUp() public {
        string memory rpc = vm.envOr("XLAYER_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        assertEq(block.chainid, XLayer.CHAIN_ID);
        p = ITapeoutProcessor(XLayer.PROCESSOR);
        assertTrue(ITapeoutFactory(XLayer.TAPEOUT_FACTORY).isCPU(address(p)), "processor not listed by factory");

        Circuits.Netlist[4] memory c = Circuits.load();
        ITapeoutTransistors t = ITapeoutTransistors(p.transistors());
        address me = makeAddr("designer");
        vm.deal(me, 100 ether);
        vm.startPrank(me);
        uint256 nand;
        uint256 latch;
        for (uint256 i; i < 4; ++i) {
            nand += c[i].nand;
            latch += c[i].latch;
        }
        t.mint{value: t.mintPrice() * nand + t.protocolFee()}(0, nand);
        t.mint{value: t.mintPrice() * latch + t.protocolFee()}(1, latch);
        for (uint256 i; i < 4; ++i) {
            ids[i] = p.tapeout{value: p.TAPEOUT_FEE()}(c[i].netlist, c[i].nIn, c[i].nOut);
            (uint32 nIn, uint32 nOut, uint32 nState, uint32 gates) = p.circuitInfo(ids[i]);
            assertEq(nIn, c[i].nIn);
            assertEq(nOut, c[i].nOut);
            assertEq(nState, c[i].latch);
            assertEq(gates, c[i].nand + c[i].latch);
            assertEq(keccak256(p.netlist(ids[i])), keccak256(c[i].netlist));
        }
        vm.stopPrank();
    }

    function testFuzz_realProcessor_TradeGuard(uint8 amt, uint8 cap, uint8 flags) public view {
        amt &= 63;
        cap &= 63;
        bool[5] memory f;
        for (uint256 i; i < 5; ++i) {
            f[i] = (flags >> i) & 1 == 1;
        }
        bytes memory out = p.eval(ids[0], Pins.tradeGuard(amt, cap, f[0], f[1], f[2], f[3], f[4]));
        (bool allow, uint8 reason) = Ref.trade(amt, cap, f[0], f[1], f[2], f[3], f[4]);
        assertEq(Pins.bit(out, 0), allow);
        assertEq(Pins.field(out, 1, 2), reason);
    }

    function testFuzz_realProcessor_SessionClock(uint8 dow, uint8 slot, uint8 fl) public view {
        dow &= 7;
        slot &= 63;
        bool dst = fl & 1 != 0;
        bool ht = fl & 2 != 0;
        bool htm = fl & 4 != 0;
        bool early = fl & 8 != 0;
        bytes memory out = p.eval(ids[1], Pins.sessionClock(dow, slot, dst, ht, htm, early));
        assertEq(Pins.field(out, 0, 2), Ref.clock(dow, slot, dst, ht, htm, early));
    }

    function testFuzz_realProcessor_LeverageGuard(uint8 cur, uint8 post, uint8 profile, uint8 state, bool fresh)
        public
        view
    {
        cur &= 127;
        post &= 127;
        profile &= 3;
        state &= 3;
        bytes memory out = p.eval(ids[2], Pins.leverageGuard(cur, post, profile, state, fresh));
        (bool allow, bool force, uint8 target) = Ref.leverage(cur, post, profile, state, fresh);
        assertEq(Pins.bit(out, 0), allow);
        assertEq(Pins.bit(out, 1), force);
        assertEq(Pins.field(out, 2, 2), target);
    }

    function test_realProcessor_Breaker() public view {
        (bytes memory s, bytes memory out) = p.step(ids[3], hex"00", Pins.breaker(true, false, false));
        assertTrue(Pins.bit(out, 0));
        (s, out) = p.step(ids[3], s, Pins.breaker(false, false, false));
        assertTrue(Pins.bit(out, 0));
        (s, out) = p.step(ids[3], s, Pins.breaker(false, false, true));
        assertFalse(Pins.bit(out, 0));
    }

    function test_realProcessor_gas() public {
        uint256 g = gasleft();
        p.eval(ids[2], Pins.leverageGuard(35, 35, 1, 2, true));
        emit log_named_uint("LeverageGuard eval gas", g - gasleft());
        g = gasleft();
        p.eval(ids[1], Pins.sessionClock(4, 32, false, false, false, true));
        emit log_named_uint("SessionClock eval gas", g - gasleft());
    }
}
