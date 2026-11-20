// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Vm} from "forge-std/Vm.sol";

/// @notice Reads circuits/build/circuits.json (written by `npm run build` in circuits/).
library Circuits {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    struct Netlist {
        string key;
        bytes netlist;
        uint32 nIn;
        uint32 nOut;
        uint256 nand;
        uint256 latch;
    }

    function load() internal view returns (Netlist[4] memory out) {
        string memory json = vm.readFile("../circuits/build/circuits.json");
        string[4] memory keys = ["C1", "C2", "C3", "C4"];
        for (uint256 i; i < 4; ++i) {
            string memory k = string.concat(".", keys[i]);
            out[i] = Netlist({
                key: keys[i],
                netlist: vm.parseJsonBytes(json, string.concat(k, ".netlist")),
                nIn: uint32(vm.parseJsonUint(json, string.concat(k, ".nIn"))),
                nOut: uint32(vm.parseJsonUint(json, string.concat(k, ".nOut"))),
                nand: vm.parseJsonUint(json, string.concat(k, ".nand")),
                latch: vm.parseJsonUint(json, string.concat(k, ".latch"))
            });
        }
    }
}
