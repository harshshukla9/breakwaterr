// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {MockProcessor} from "../test/mocks/MockProcessor.sol";
import {
    MockERC20, MockVault, MockFeed, MockMorphoOracle, MockMorpho, MockSwap
} from "../test/mocks/Mocks.sol";
import {HolidayCalendar} from "../src/HolidayCalendar.sol";
import {GuardRouter} from "../src/GuardRouter.sol";
import {PlanManager} from "../src/PlanManager.sol";
import {BreakwaterAccount} from "../src/BreakwaterAccount.sol";
import {TestnetFaucet} from "../src/testnet/TestnetFaucet.sol";
import {TestnetPriceFeed} from "../src/testnet/TestnetPriceFeed.sol";
import {ITapeoutProcessor} from "../src/interfaces/ITapeout.sol";
import {IERC4626, IMorpho, ISwapAdapter, IAggregatorV3, MarketParams} from "../src/interfaces/External.sol";

/// @notice Public Base Sepolia (84532) demo stack: MockProcessor with real C1–C4 netlists, mock
///         USDC / xStocks / Morpho / DEX, Breakwater contracts, and a capped TestnetFaucet.
///         Does not onboard Alice with a private key — users claim from the faucet.
///
///   forge script script/DeployBaseSepolia.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast --account <keystore>
contract DeployBaseSepolia is Script {
    uint256 internal constant BASE_SEPOLIA = 84532;
    uint256 internal constant LLTV = 0.625e18;

    /// @dev HTTPS public RPC MetaMask accepts for wallet_addEthereumChain.
    string internal constant DEFAULT_RPC = "https://sepolia.base.org";
    string internal constant DEFAULT_EXPLORER = "https://sepolia.basescan.org";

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
        TestnetPriceFeed feedN;
        TestnetPriceFeed feedS;
        MockMorphoOracle morphoOracle;
        MockMorpho morpho;
        MockSwap swap;
        TestnetFaucet faucet;
    }

    function run() external {
        require(block.chainid == BASE_SEPOLIA, "DeployBaseSepolia: chain must be 84532");

        address owner = vm.envOr("OWNER", msg.sender);
        address guardian = vm.envOr("GUARDIAN", owner);
        address treasury = vm.envOr("TREASURY", owner);

        vm.startBroadcast();
        Stack memory s = _deploy(owner, guardian, treasury);
        vm.stopBroadcast();

        _write(s, owner);
        console.log("GuardRouter    ", address(s.guard));
        console.log("PlanManager    ", address(s.pm));
        console.log("Account (7702) ", address(s.account));
        console.log("Faucet         ", address(s.faucet));
        console.log("Wrote deployments/base-sepolia.json");
    }

    function _deploy(address owner, address guardian, address treasury) internal returns (Stack memory s) {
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
        // Deployer is temporary GuardRouter owner so setManager can run; then ownership moves to OWNER.
        s.guard = new GuardRouter(msg.sender, guardian, s.cal, ITapeoutProcessor(address(s.proc)), s.ids);

        s.usdc = new MockERC20("Breakwater Test USDC", "USDC", 6);
        s.nvda = new MockERC20("Breakwater Test NVDAx", "NVDAx", 18);
        s.spy = new MockERC20("Breakwater Test SPYx", "SPYx", 18);
        s.vault = new MockVault(s.usdc);
        s.feedN = new TestnetPriceFeed(owner, 200e8);
        s.feedS = new TestnetPriceFeed(owner, 600e8);
        s.morphoOracle = new MockMorphoOracle();
        s.morpho = new MockMorpho();
        s.swap = new MockSwap(s.usdc);
        s.swap.setFeed(address(s.nvda), MockFeed(address(s.feedN)));
        s.swap.setFeed(address(s.spy), MockFeed(address(s.feedS)));
        s.morphoOracle.set(200e8 * 1e16);

        MarketParams memory mp =
            MarketParams(address(s.usdc), address(s.nvda), address(s.morphoOracle), address(0), LLTV);
        s.pm = new PlanManager(
            owner,
            treasury,
            IERC4626(address(s.vault)),
            IMorpho(address(s.morpho)),
            mp,
            s.guard,
            ISwapAdapter(address(s.swap))
        );
        s.guard.setManager(address(s.pm));
        if (owner != msg.sender) s.guard.setOwner(owner);

        s.pm.listAsset(address(s.nvda), IAggregatorV3(address(s.feedN)), 1 days, 1e6);
        s.pm.listAsset(address(s.spy), IAggregatorV3(address(s.feedS)), 1 days, 1e6);
        s.account = new BreakwaterAccount();

        // $2,000 USDC, 10 NVDAx (~$2,000), ~3.33 SPYx (~$2,000) every 24h.
        s.faucet = new TestnetFaucet(s.usdc, s.nvda, s.spy, 2_000e6, 10e18, 3_333_333_333_333_333_333, 1 days);
    }

    function _write(Stack memory s, address owner) internal {
        string memory o = "deployment";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "startBlock", block.number);
        vm.serializeString(o, "rpcUrl", vm.envOr("PUBLIC_RPC", DEFAULT_RPC));
        vm.serializeString(o, "explorer", vm.envOr("PUBLIC_EXPLORER", DEFAULT_EXPLORER));
        vm.serializeString(o, "indexerUrl", vm.envOr("INDEXER_URL", string("")));
        vm.serializeString(o, "keeperUrl", vm.envOr("KEEPER_URL", string("")));
        vm.serializeString(o, "dewebUrl", string(""));
        vm.serializeString(o, "mode", string("mock-stack"));
        vm.serializeAddress(o, "owner", owner);
        vm.serializeAddress(o, "processor", address(s.proc));
        vm.serializeUint(o, "c1", s.ids[0]);
        vm.serializeUint(o, "c2", s.ids[1]);
        vm.serializeUint(o, "c3", s.ids[2]);
        vm.serializeUint(o, "c4", s.ids[3]);
        vm.serializeAddress(o, "calendar", address(s.cal));
        vm.serializeAddress(o, "guardRouter", address(s.guard));
        vm.serializeAddress(o, "planManager", address(s.pm));
        vm.serializeAddress(o, "breakwaterAccount", address(s.account));
        vm.serializeAddress(o, "faucet", address(s.faucet));
        vm.serializeAddress(o, "usdc", address(s.usdc));
        vm.serializeAddress(o, "nvda", address(s.nvda));
        vm.serializeAddress(o, "spy", address(s.spy));
        vm.serializeAddress(o, "vault", address(s.vault));
        vm.serializeAddress(o, "feedN", address(s.feedN));
        vm.serializeAddress(o, "feedS", address(s.feedS));
        vm.serializeAddress(o, "morphoOracle", address(s.morphoOracle));
        vm.serializeAddress(o, "morpho", address(s.morpho));
        string memory out = vm.serializeAddress(o, "swap", address(s.swap));
        // assets[] is filled by scripts/write-base-sepolia-assets.mjs after deploy (forge JSON arrays are awkward).
        vm.writeJson(out, vm.envOr("DEPLOYMENT_OUT", string("../deployments/base-sepolia.json")));
    }
}
