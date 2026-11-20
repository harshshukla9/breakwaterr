// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base} from "./Base.t.sol";
import {MockERC20, MockFeed} from "./mocks/Mocks.sol";
import {UniswapV3Adapter, IQuoterV2, ISwapRouter02} from "../src/UniswapV3Adapter.sol";
import {PlanManager} from "../src/PlanManager.sol";
import {GuardRouter} from "../src/GuardRouter.sol";
import {ITapeoutProcessor} from "../src/interfaces/ITapeout.sol";
import {Pins} from "../src/libraries/Pins.sol";
import {IERC4626, IMorpho, ISwapAdapter, IAggregatorV3} from "../src/interfaces/External.sol";

/// @notice Uniswap v3 stand-in: prices each hop off a feed (USDC = $1), minus the fee tier, and mints the output.
contract MockV3 {
    MockERC20 public immutable usdc;
    mapping(address => MockFeed) public feedOf;

    constructor(MockERC20 usdc_) {
        usdc = usdc_;
    }

    function setFeed(address t, MockFeed f) external {
        feedOf[t] = f;
    }

    function _hop(address tin, address tout, uint24 fee, uint256 a) internal view returns (uint256 out) {
        if (tin == address(usdc)) {
            out = a * 10 ** MockERC20(tout).decimals() * 1e8 / (uint256(feedOf[tout].answer()) * 1e6);
        } else {
            out = a * uint256(feedOf[tin].answer()) * 1e6 / (1e8 * 10 ** MockERC20(tin).decimals());
        }
        out = out * (1e6 - fee) / 1e6;
    }

    function _run(bytes memory path, uint256 a) internal view returns (uint256) {
        uint256 hops = (path.length - 20) / 23;
        for (uint256 i; i < hops; ++i) {
            uint256 o = i * 23;
            address tin;
            uint24 fee;
            address tout;
            assembly {
                let p := add(add(path, 32), o)
                tin := shr(96, mload(p))
                fee := shr(232, mload(add(p, 20)))
                tout := shr(96, mload(add(p, 23)))
            }
            a = _hop(tin, tout, fee, a);
        }
        return a;
    }

    function quoteExactInput(bytes memory path, uint256 amountIn)
        external
        view
        returns (uint256, uint160[] memory, uint32[] memory, uint256)
    {
        return (_run(path, amountIn), new uint160[](0), new uint32[](0), 0);
    }

    function exactInput(ISwapRouter02.ExactInputParams calldata p) external payable returns (uint256 out) {
        out = _run(p.path, p.amountIn);
        require(out >= p.amountOutMinimum, "Too little received");
        address tin = address(bytes20(p.path[:20]));
        address tout = address(bytes20(p.path[p.path.length - 20:]));
        MockERC20(tin).transferFrom(msg.sender, address(this), p.amountIn);
        MockERC20(tout).mint(p.recipient, out);
    }
}

contract UniswapV3AdapterTest is Base {
    MockV3 internal v3;
    UniswapV3Adapter internal adapter;

    uint24 internal constant FEE = 500; // 0.05%

    function setUp() public override {
        super.setUp();
        v3 = new MockV3(usdc);
        v3.setFeed(address(nvda), feedN);
        v3.setFeed(address(spy), feedS);
        adapter = new UniswapV3Adapter(owner, IQuoterV2(address(v3)), ISwapRouter02(address(v3)));
        vm.startPrank(owner);
        adapter.setRoute(address(usdc), address(nvda), abi.encodePacked(address(usdc), FEE, address(nvda)));
        adapter.setRoute(address(nvda), address(usdc), abi.encodePacked(address(nvda), FEE, address(usdc)));
        // two hops through NVDAx, to exercise multi-hop paths
        adapter.setRoute(
            address(usdc), address(spy), abi.encodePacked(address(usdc), FEE, address(nvda), FEE, address(spy))
        );
        vm.stopPrank();
    }

    function test_quote_and_swap() public {
        uint256 q = adapter.quote(address(usdc), address(nvda), 100e6);
        assertEq(q, 0.5e18 * (1e6 - 500) / 1e6);
        usdc.mint(address(this), 100e6);
        usdc.approve(address(adapter), 100e6);
        uint256 out = adapter.swap(address(usdc), address(nvda), 100e6, q, alice);
        assertEq(out, q);
        assertEq(nvda.balanceOf(alice), q);
        assertEq(usdc.balanceOf(address(adapter)), 0);
        assertEq(usdc.allowance(address(adapter), address(v3)), 0);
    }

    function test_multiHop() public {
        assertGt(adapter.quote(address(usdc), address(spy), 60e6), 0);
    }

    function test_swap_respectsMinOut() public {
        usdc.mint(address(this), 100e6);
        usdc.approve(address(adapter), 100e6);
        vm.expectRevert();
        adapter.swap(address(usdc), address(nvda), 100e6, 0.5e18, alice); // fee makes 0.5 unreachable
    }

    function test_noRoute_reverts() public {
        vm.expectRevert(abi.encodeWithSelector(UniswapV3Adapter.NoRoute.selector, address(spy), address(usdc)));
        adapter.quote(address(spy), address(usdc), 1e18);
    }

    function test_setRoute_validatesPath() public {
        vm.startPrank(owner);
        vm.expectRevert(UniswapV3Adapter.BadPath.selector);
        adapter.setRoute(address(usdc), address(nvda), abi.encodePacked(address(nvda), FEE, address(usdc)));
        vm.expectRevert(UniswapV3Adapter.BadPath.selector);
        adapter.setRoute(address(usdc), address(nvda), abi.encodePacked(address(usdc), address(nvda)));
        adapter.setRoute(address(usdc), address(nvda), ""); // removal is allowed
        vm.stopPrank();
        vm.expectRevert(UniswapV3Adapter.NotOwner.selector);
        adapter.setRoute(address(usdc), address(nvda), "");
    }

    /// @notice Full tick through PlanManager with the adapter in place of the mock DEX.
    function test_planManager_tickThroughAdapter() public {
        GuardRouter guard2 = new GuardRouter(owner, guardian, cal, ITapeoutProcessor(address(proc)), ids);
        PlanManager pm2 = new PlanManager(
            owner, treasury, IERC4626(address(vault)), IMorpho(address(morpho)), mp, guard2, ISwapAdapter(address(adapter))
        );
        vm.startPrank(owner);
        guard2.setManager(address(pm2));
        pm2.listAsset(address(nvda), IAggregatorV3(address(feedN)), 1 days, 1e6);
        vm.stopPrank();

        usdc.mint(alice, 100e6);
        vm.startPrank(alice);
        usdc.approve(address(pm2), type(uint256).max);
        vault.approve(address(pm2), type(uint256).max);
        pm2.configure(uint64(block.timestamp + 30 days), 100e6, Pins.SAFE);
        pm2.deposit(100e6);
        address[] memory t = new address[](1);
        t[0] = address(nvda);
        uint16[] memory w = new uint16[](1);
        w[0] = 10_000;
        pm2.setPlan(t, w, 50e6, 7 days, 0, false);
        vm.stopPrank();

        pm2.executeTick(alice);
        assertEq(pm2.planOf(alice).ticks, 1);
        assertEq(nvda.balanceOf(alice), 0.25e18 * (1e6 - 500) / 1e6);
    }
}
