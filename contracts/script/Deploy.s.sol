// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {HolidayCalendar} from "../src/HolidayCalendar.sol";
import {GuardRouter} from "../src/GuardRouter.sol";
import {PlanManager} from "../src/PlanManager.sol";
import {BreakwaterAccount} from "../src/BreakwaterAccount.sol";
import {UniswapV3Adapter, IQuoterV2, ISwapRouter02} from "../src/UniswapV3Adapter.sol";
import {ITapeoutProcessor} from "../src/interfaces/ITapeout.sol";
import {IERC4626, IMorpho, ISwapAdapter, MarketParams} from "../src/interfaces/External.sol";
import {XLayer} from "./XLayer.sol";

/// @notice Deploys Breakwater against verified X Layer addresses, all read from the environment:
///   PROCESSOR, C1..C4 (circuit ids), OWNER, GUARDIAN, TREASURY, VAULT, MORPHO, SWAP_ADAPTER,
///   MARKET_COLLATERAL, MARKET_ORACLE, MARKET_IRM, MARKET_LLTV
///   Without SWAP_ADAPTER, a UniswapV3Adapter over X Layer's QuoterV2 and SwapRouter02 is deployed; its owner
///   then sets each route (pool path and fee tier) once the pools are verified.
contract Deploy is Script {
    function run() external {
        address owner = vm.envAddress("OWNER");
        uint256[4] memory ids = [vm.envUint("C1"), vm.envUint("C2"), vm.envUint("C3"), vm.envUint("C4")];
        ITapeoutProcessor processor = ITapeoutProcessor(vm.envOr("PROCESSOR", XLayer.PROCESSOR));
        IERC4626 vault = IERC4626(vm.envAddress("VAULT"));
        MarketParams memory mp = MarketParams({
            loanToken: vault.asset(),
            collateralToken: vm.envAddress("MARKET_COLLATERAL"),
            oracle: vm.envAddress("MARKET_ORACLE"),
            irm: vm.envAddress("MARKET_IRM"),
            lltv: vm.envUint("MARKET_LLTV")
        });

        vm.startBroadcast();
        address adapter = vm.envOr("SWAP_ADAPTER", address(0));
        if (adapter == address(0)) {
            adapter = address(
                new UniswapV3Adapter(owner, IQuoterV2(XLayer.UNIV3_QUOTER_V2), ISwapRouter02(XLayer.UNIV3_SWAP_ROUTER_02))
            );
        }
        HolidayCalendar cal = new HolidayCalendar(owner);
        // deployer must be owner here to set the manager once; ownership moves to OWNER afterwards
        GuardRouter guard = new GuardRouter(msg.sender, vm.envAddress("GUARDIAN"), cal, processor, ids);
        PlanManager pm = new PlanManager(
            owner,
            vm.envAddress("TREASURY"),
            vault,
            IMorpho(vm.envAddress("MORPHO")),
            mp,
            guard,
            ISwapAdapter(adapter)
        );
        guard.setManager(address(pm));
        if (owner != msg.sender) guard.setOwner(owner);
        BreakwaterAccount account = new BreakwaterAccount();
        vm.stopBroadcast();

        console.log("HolidayCalendar", address(cal));
        console.log("GuardRouter    ", address(guard));
        console.log("PlanManager    ", address(pm));
        console.log("Account (7702) ", address(account));
        console.log("SwapAdapter    ", adapter);
    }
}
