// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base} from "../Base.t.sol";
import {PlanManager} from "../../src/PlanManager.sol";
import {IERC20, IERC4626, IMorpho, ISwapAdapter} from "../../src/interfaces/External.sol";
import {XLayer} from "../../script/XLayer.sol";

contract MorphoVaultV2ForkTest is Base {
    IERC4626 internal constant GAUNTLET_USDC_EARN = IERC4626(0x4802f950Ec247bcc9126ADF8e10ea025dEC3BB92);

    function setUp() public override {
        string memory rpc = vm.envOr("XLAYER_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        assertEq(block.chainid, XLayer.CHAIN_ID);
        uint256 forkTimestamp = vm.getBlockTimestamp();
        super.setUp();
        vm.warp(forkTimestamp);
    }

    function test_withdrawAndRedeemFromGauntletVaultV2() public {
        IERC20 realUsdc = IERC20(GAUNTLET_USDC_EARN.asset());
        mp.loanToken = address(realUsdc);
        PlanManager manager = new PlanManager(
            owner, treasury, GAUNTLET_USDC_EARN, IMorpho(address(morpho)), mp, guard, ISwapAdapter(address(swap))
        );

        deal(address(realUsdc), alice, 100e6);
        vm.startPrank(alice);
        realUsdc.approve(address(manager), 100e6);
        GAUNTLET_USDC_EARN.approve(address(manager), type(uint256).max);
        manager.deposit(100e6);
        assertEq(GAUNTLET_USDC_EARN.maxWithdraw(alice), 0);
        assertGt(manager.accountView(alice).vaultAssets, 99e6);

        manager.withdraw(40e6);
        assertEq(realUsdc.balanceOf(alice), 40e6);
        uint256 remaining = manager.accountView(alice).vaultAssets;
        assertGt(remaining, 59e6);

        manager.closeAll(false);
        vm.stopPrank();
        assertEq(GAUNTLET_USDC_EARN.balanceOf(alice), 0);
        assertEq(realUsdc.balanceOf(alice), 40e6 + remaining);
    }
}
