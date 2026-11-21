// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script} from "forge-std/Script.sol";
import {MockProcessor} from "../test/mocks/MockProcessor.sol";
import {
    MockERC20, MockVault, MockFeed, MockMorphoOracle, MockMorpho, MockSwap, MockTapeSend
} from "../test/mocks/Mocks.sol";
import {HolidayCalendar} from "../src/HolidayCalendar.sol";
import {GuardRouter} from "../src/GuardRouter.sol";
import {PlanManager} from "../src/PlanManager.sol";
import {BreakwaterAccount} from "../src/BreakwaterAccount.sol";
import {Pins} from "../src/libraries/Pins.sol";
import {ITapeoutProcessor} from "../src/interfaces/ITapeout.sol";
import {IERC4626, IMorpho, ISwapAdapter, IAggregatorV3, MarketParams} from "../src/interfaces/External.sol";

/// @notice Local stack for the keeper, the app and the time-compressed demo: a TAP-02 mock processor with
///         C1 to C4 taped out from circuits/build, mock USDC / xStocks / vault / Morpho / DEX, and Breakwater.
///         Onboards alice the way the 7702 batch does (Balanced, $50 weekly plan) and funds the twin, the
///         unguarded control for the demo: a plain Morpho user with no Breakwater setup.
///         Writes every address to deployments/local.json.
///
///   anvil --timestamp <ts>
///   forge script script/DeployLocal.s.sol --rpc-url http://127.0.0.1:8545 --broadcast
contract DeployLocal is Script {
    // anvil's well-known dev keys (accounts 0, 1, 2). Never use them anywhere else.
    uint256 internal constant DEV0 = 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80;
    uint256 internal constant DEV1 = 0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d;
    uint256 internal constant DEV2 = 0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a;
    uint256 internal constant LLTV = 0.625e18;

    struct Stack {
        MockProcessor proc;
        uint256[4] ids;
        HolidayCalendar cal;
        GuardRouter guard;
        PlanManager pm;
        BreakwaterAccount account;
        MockERC20 usdc;
        MockERC20 nvda;
        MockERC20 spy;
        MockVault vault;
        MockFeed feedN;
        MockFeed feedS;
        MockMorphoOracle morphoOracle;
        MockMorpho morpho;
        MockSwap swap;
        MockTapeSend tapesend;
    }

    function run() external {
        uint256 ownerKey = vm.envOr("OWNER_KEY", DEV0);
        uint256 aliceKey = vm.envOr("ALICE_KEY", DEV1);
        uint256 twinKey = vm.envOr("TWIN_KEY", DEV2);
        address owner = vm.addr(ownerKey);

        vm.startBroadcast(ownerKey);
        Stack memory s = _deploy(owner);
        vm.stopBroadcast();

        _onboard(s, aliceKey, Pins.BALANCED);
        vm.startBroadcast(twinKey);
        s.usdc.mint(vm.addr(twinKey), 2_000e6);
        s.nvda.mint(vm.addr(twinKey), 10e18);
        vm.stopBroadcast();

        _write(s, owner, vm.addr(aliceKey), vm.addr(twinKey));
    }

    function _deploy(address owner) internal returns (Stack memory s) {
        s.proc = new MockProcessor();
        string memory json = vm.readFile("../circuits/build/circuits.json");
        string[4] memory keys = ["C1", "C2", "C3", "C4"];
        for (uint256 i; i < 4; ++i) {
            string memory k = string.concat(".", keys[i]);
            bytes memory nl = vm.parseJsonBytes(json, string.concat(k, ".netlist"));
            uint256 nIn = vm.parseJsonUint(json, string.concat(k, ".nIn"));
            uint256 nOut = vm.parseJsonUint(json, string.concat(k, ".nOut"));
            s.ids[i] = s.proc.tapeout(nl, uint32(nIn), uint32(nOut));
        }
        s.cal = new HolidayCalendar(owner);
        s.guard = new GuardRouter(owner, owner, s.cal, ITapeoutProcessor(address(s.proc)), s.ids);

        s.usdc = new MockERC20("USD Coin", "USDC", 6);
        s.nvda = new MockERC20("NVIDIA xStock", "NVDAx", 18);
        s.spy = new MockERC20("SP500 xStock", "SPYx", 18);
        s.vault = new MockVault(s.usdc);
        s.feedN = new MockFeed();
        s.feedS = new MockFeed();
        s.morphoOracle = new MockMorphoOracle();
        s.morpho = new MockMorpho();
        s.swap = new MockSwap(s.usdc);
        s.swap.setFeed(address(s.nvda), s.feedN);
        s.swap.setFeed(address(s.spy), s.feedS);
        s.feedN.set(200e8);
        s.morphoOracle.set(200e8 * 1e16);
        s.feedS.set(600e8);

        MarketParams memory mp = MarketParams(address(s.usdc), address(s.nvda), address(s.morphoOracle), address(0), LLTV);
        s.pm = new PlanManager(
            owner, owner, IERC4626(address(s.vault)), IMorpho(address(s.morpho)), mp, s.guard, ISwapAdapter(address(s.swap))
        );
        s.guard.setManager(address(s.pm));
        s.pm.listAsset(address(s.nvda), IAggregatorV3(address(s.feedN)), 1 days, 1e6);
        s.pm.listAsset(address(s.spy), IAggregatorV3(address(s.feedS)), 1 days, 1e6);
        s.account = new BreakwaterAccount();
        s.tapesend = new MockTapeSend();
    }

    /// @dev Same calls as the onboarding batch, then a $50 weekly plan, NVDAx 60 / SPYx 40.
    function _onboard(Stack memory s, uint256 key, uint8 profile) internal {
        address who = vm.addr(key);
        vm.startBroadcast(key);
        s.usdc.mint(who, 2_000e6);
        s.nvda.mint(who, 10e18); // $2,000 of collateral for the cash-out scene
        s.usdc.approve(address(s.pm), type(uint256).max);
        s.vault.approve(address(s.pm), type(uint256).max);
        s.nvda.approve(address(s.pm), type(uint256).max);
        s.morpho.setAuthorization(address(s.pm), true);
        s.pm.configure(uint64(block.timestamp + 90 days), 100e6, profile);
        s.pm.deposit(1_000e6);
        address[] memory tokens = new address[](2);
        tokens[0] = address(s.nvda);
        tokens[1] = address(s.spy);
        uint16[] memory weights = new uint16[](2);
        weights[0] = 6_000;
        weights[1] = 4_000;
        s.pm.setPlan(tokens, weights, 50e6, 7 days, 0, false);
        vm.stopBroadcast();
    }

    function _write(Stack memory s, address owner, address alice, address twin) internal {
        string memory o = "deployment";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "startBlock", block.number);
        vm.serializeAddress(o, "owner", owner);
        vm.serializeAddress(o, "alice", alice);
        vm.serializeAddress(o, "twin", twin);
        vm.serializeAddress(o, "processor", address(s.proc));
        vm.serializeUint(o, "c1", s.ids[0]);
        vm.serializeUint(o, "c2", s.ids[1]);
        vm.serializeUint(o, "c3", s.ids[2]);
        vm.serializeUint(o, "c4", s.ids[3]);
        vm.serializeAddress(o, "calendar", address(s.cal));
        vm.serializeAddress(o, "guardRouter", address(s.guard));
        vm.serializeAddress(o, "planManager", address(s.pm));
        vm.serializeAddress(o, "breakwaterAccount", address(s.account));
        vm.serializeAddress(o, "usdc", address(s.usdc));
        vm.serializeAddress(o, "nvda", address(s.nvda));
        vm.serializeAddress(o, "spy", address(s.spy));
        vm.serializeAddress(o, "vault", address(s.vault));
        vm.serializeAddress(o, "feedN", address(s.feedN));
        vm.serializeAddress(o, "feedS", address(s.feedS));
        vm.serializeAddress(o, "morphoOracle", address(s.morphoOracle));
        vm.serializeAddress(o, "morpho", address(s.morpho));
        vm.serializeAddress(o, "tapesend", address(s.tapesend));
        string memory out = vm.serializeAddress(o, "swap", address(s.swap));
        vm.writeJson(out, vm.envOr("DEPLOYMENT_OUT", string("../deployments/local.json")));
    }
}
