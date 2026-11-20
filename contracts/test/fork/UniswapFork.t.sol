// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {XLayer, IPeripheryImmutableState} from "../../script/XLayer.sol";
import {UniswapV3Adapter, IQuoterV2, ISwapRouter02} from "../../src/UniswapV3Adapter.sol";

/// @notice Checks the Uniswap v3 addresses in XLayer.sol against the chain, and that the adapter can reach them.
///   XLAYER_RPC=https://rpc.xlayer.tech forge test --match-path test/fork/*
contract UniswapForkTest is Test {
    function setUp() public {
        string memory rpc = vm.envOr("XLAYER_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        assertEq(block.chainid, XLayer.CHAIN_ID);
    }

    function test_uniswapAddresses() public view {
        assertGt(XLayer.UNIV3_FACTORY.code.length, 0, "factory");
        assertGt(XLayer.WOKB.code.length, 0, "WOKB");
        assertEq(IPeripheryImmutableState(XLayer.UNIV3_QUOTER_V2).factory(), XLayer.UNIV3_FACTORY, "quoter");
        assertEq(IPeripheryImmutableState(XLayer.UNIV3_SWAP_ROUTER_02).factory(), XLayer.UNIV3_FACTORY, "router");
    }

    /// @notice A route to a token with no pool fails as a revert, which PlanManager turns into a skipped tick.
    function test_adapter_quoteWithoutPoolReverts() public {
        UniswapV3Adapter a = new UniswapV3Adapter(
            address(this), IQuoterV2(XLayer.UNIV3_QUOTER_V2), ISwapRouter02(XLayer.UNIV3_SWAP_ROUTER_02)
        );
        address nowhere = makeAddr("no-pool-token");
        a.setRoute(XLayer.WOKB, nowhere, abi.encodePacked(XLayer.WOKB, uint24(3000), nowhere));
        vm.expectRevert();
        a.quote(XLayer.WOKB, nowhere, 1e18);
    }
}
