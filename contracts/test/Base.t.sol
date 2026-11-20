// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {MockProcessor} from "./mocks/MockProcessor.sol";
import {MockERC20, MockVault, MockFeed, MockMorphoOracle, MockMorpho, MockSwap} from "./mocks/Mocks.sol";
import {HolidayCalendar} from "../src/HolidayCalendar.sol";
import {GuardRouter} from "../src/GuardRouter.sol";
import {PlanManager} from "../src/PlanManager.sol";
import {ITapeoutProcessor} from "../src/interfaces/ITapeout.sol";
import {IERC4626, IMorpho, ISwapAdapter, IAggregatorV3, MarketParams} from "../src/interfaces/External.sol";
import {MarketTime} from "../src/libraries/MarketTime.sol";

/// @notice Reference semantics of the four circuits, written from the PRD, to check the netlists against.
library Ref {
    function trade(uint8 amt, uint8 cap, bool fresh, bool slip, bool paused, bool open, bool hoursOnly)
        internal
        pure
        returns (bool allow, uint8 reason)
    {
        if (paused || (hoursOnly && !open)) return (false, 3);
        if (!fresh || !slip) return (false, 2);
        if (amt > cap) return (false, 1);
        return (true, 0);
    }

    function clock(uint8 dow, uint8 slot, bool dst, bool holT, bool holTm, bool early) internal pure returns (uint8) {
        if (dow >= 5 || holT || slot >= 48) return 3;
        uint8 open = dst ? 27 : 29;
        uint8 close = early ? (dst ? 34 : 36) : (dst ? 40 : 42);
        if ((dow == 4 || holTm) && slot >= close - 4) return 2;
        if (slot >= open && slot < close) return 0;
        return 1;
    }

    function leverage(uint8 cur, uint8 post, uint8 profile, uint8 state, bool fresh)
        internal
        pure
        returns (bool allow, bool force, uint8 target)
    {
        bool closing = state >= 2;
        uint256 cap = profile == 1 ? (closing ? 25 : 35) : profile == 2 ? (closing ? 15 : 23) : 0;
        bool borrower = profile == 1 || profile == 2;
        allow = fresh && borrower && post <= cap;
        force = cur > cap + 3 || cur > 40 || (!fresh && cur > 25);
        target = !force ? 0 : profile == 1 ? 1 : profile == 2 ? 2 : 3;
    }
}

abstract contract Base is Test {
    MockProcessor internal proc;
    uint256[4] internal ids;
    HolidayCalendar internal cal;
    GuardRouter internal guard;
    PlanManager internal pm;

    MockERC20 internal usdc;
    MockERC20 internal nvda;
    MockERC20 internal spy;
    MockVault internal vault;
    MockFeed internal feedN;
    MockFeed internal feedS;
    MockMorphoOracle internal morphoOracle;
    MockMorpho internal morpho;
    MockSwap internal swap;
    MarketParams internal mp;

    address internal owner = makeAddr("owner");
    address internal guardian = makeAddr("guardian");
    address internal treasury = makeAddr("treasury");
    address internal keeper = makeAddr("keeper");
    address internal alice = makeAddr("alice");
    address internal twin = makeAddr("twin");

    uint256 internal constant LLTV = 0.625e18;

    function ts(uint256 y, uint256 m, uint256 d, uint256 h, uint256 mi) internal pure returns (uint256) {
        return MarketTime.daysFromCivil(y, m, d) * 1 days + h * 1 hours + mi * 1 minutes;
    }

    function setUp() public virtual {
        vm.warp(ts(2026, 11, 24, 15, 0)); // Tuesday, in session

        proc = new MockProcessor();
        string memory json = vm.readFile("../circuits/build/circuits.json");
        string[4] memory keys = ["C1", "C2", "C3", "C4"];
        for (uint256 i; i < 4; ++i) {
            string memory k = string.concat(".", keys[i]);
            bytes memory nl = vm.parseJsonBytes(json, string.concat(k, ".netlist"));
            uint256 nIn = vm.parseJsonUint(json, string.concat(k, ".nIn"));
            uint256 nOut = vm.parseJsonUint(json, string.concat(k, ".nOut"));
            ids[i] = proc.tapeout(nl, uint32(nIn), uint32(nOut));
        }
        cal = new HolidayCalendar(owner);
        guard = new GuardRouter(owner, guardian, cal, ITapeoutProcessor(address(proc)), ids);

        usdc = new MockERC20("USD Coin", "USDC", 6);
        nvda = new MockERC20("NVIDIA xStock", "NVDAx", 18);
        spy = new MockERC20("SP500 xStock", "SPYx", 18);
        vault = new MockVault(usdc);
        feedN = new MockFeed();
        feedS = new MockFeed();
        morphoOracle = new MockMorphoOracle();
        morpho = new MockMorpho();
        swap = new MockSwap(usdc);
        swap.setFeed(address(nvda), feedN);
        swap.setFeed(address(spy), feedS);
        setPriceN(200);
        feedS.set(600e8);

        mp = MarketParams(address(usdc), address(nvda), address(morphoOracle), address(0), LLTV);
        pm = new PlanManager(
            owner,
            treasury,
            IERC4626(address(vault)),
            IMorpho(address(morpho)),
            mp,
            guard,
            ISwapAdapter(address(swap))
        );
        vm.startPrank(owner);
        guard.setManager(address(pm));
        pm.listAsset(address(nvda), IAggregatorV3(address(feedN)), 1 days, 1e6);
        pm.listAsset(address(spy), IAggregatorV3(address(feedS)), 1 days, 1e6);
        vm.stopPrank();
    }

    /// @notice Sets the NVDAx feed and the Morpho oracle together ($ per share).
    function setPriceN(uint256 usd) internal {
        setPriceNExact(int256(usd * 1e8));
    }

    function setPriceNExact(int256 answer) internal {
        feedN.set(answer);
        // 1e36 * (USDC units per NVDAx unit) = answer / 1e8 * 1e6 / 1e18 * 1e36
        morphoOracle.set(uint256(answer) * 1e16);
    }

    /// @notice Onboards `who` the way the 7702 batch does: approvals, authorization, limits, deposit.
    function onboard(address who, uint256 deposit, uint8 profile) internal {
        usdc.mint(who, deposit);
        vm.startPrank(who);
        usdc.approve(address(pm), type(uint256).max);
        vault.approve(address(pm), type(uint256).max);
        nvda.approve(address(pm), type(uint256).max);
        morpho.setAuthorization(address(pm), true);
        pm.configure(uint64(block.timestamp + 90 days), 100e6, profile);
        if (deposit > 0) pm.deposit(deposit);
        vm.stopPrank();
    }
}
