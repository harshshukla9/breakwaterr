// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {ITapeoutProcessor, ITapeoutTransistors} from "../src/interfaces/ITapeout.sol";
import {Circuits} from "./Circuits.sol";
import {XLayer, ITapeoutFactory} from "./XLayer.sol";

/// @notice Mints the transistors C1 to C4 need and tapes them out on a TapeOut processor.
///   forge script script/TapeOut.s.sol --rpc-url xlayer --broadcast --account <keystore>
contract TapeOut is Script {
    function run() external returns (uint256[4] memory ids) {
        ITapeoutProcessor p = ITapeoutProcessor(vm.envOr("PROCESSOR", XLayer.PROCESSOR));
        if (block.chainid == XLayer.CHAIN_ID) {
            require(ITapeoutFactory(XLayer.TAPEOUT_FACTORY).isCPU(address(p)), "not a TapeOut processor");
        }
        Circuits.Netlist[4] memory c = Circuits.load();
        ITapeoutTransistors t = ITapeoutTransistors(p.transistors());

        uint256 nand;
        uint256 latch;
        for (uint256 i; i < 4; ++i) {
            nand += c[i].nand;
            latch += c[i].latch;
        }
        address me = msg.sender;
        uint256 needNand = nand > t.balanceOf(me, 0) ? nand - t.balanceOf(me, 0) : 0;
        uint256 needLatch = latch > t.balanceOf(me, 1) ? latch - t.balanceOf(me, 1) : 0;
        uint256 price = t.mintPrice();
        uint256 pfee = t.protocolFee();
        uint256 tapeFee = p.TAPEOUT_FEE();
        uint256 total = (needNand > 0 ? price * needNand + pfee : 0) + (needLatch > 0 ? price * needLatch + pfee : 0)
            + 4 * tapeFee;
        console.log("NAND needed", nand, "LATCH needed", latch);
        console.log("OKB (wei) excluding gas", total);

        vm.startBroadcast();
        if (needNand > 0) t.mint{value: price * needNand + pfee}(0, needNand);
        if (needLatch > 0) t.mint{value: price * needLatch + pfee}(1, needLatch);
        for (uint256 i; i < 4; ++i) {
            ids[i] = p.tapeout{value: tapeFee}(c[i].netlist, c[i].nIn, c[i].nOut);
            console.log(c[i].key, "circuit id", ids[i]);
        }
        vm.stopBroadcast();
    }
}
