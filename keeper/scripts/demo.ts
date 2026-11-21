// Time-compressed demo for the video (PRD "Demo video script", 0:50 to 2:20), on the local anvil stack.
//
//   anvil --timestamp 1795532400          # Tue 24 Nov 2026, 15:00 UTC
//   cd contracts && forge script script/DeployLocal.s.sol --rpc-url http://127.0.0.1:8545 --broadcast
//   cd keeper && node scripts/demo.ts [--pause 4000]
//
// Keep the app open on alice's dashboard while it runs: every scene lands on chain and shows up in the feed.
// The script runs the keeper itself, so no separate keeper is needed (a running one is harmless: lost races
// are counted, not errors).
import { readFileSync } from "node:fs";
import { createPublicClient, createTestClient, createWalletClient, formatUnits, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { planManagerAbi } from "../../sdk/abi.ts";
import { Keeper } from "../src/keeper.ts";

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(k);
  return i >= 0 ? process.argv[i + 1] : d;
};
const RPC = arg("--rpc", "http://127.0.0.1:8545");
const PAUSE = Number(arg("--pause", "4000"));
const dep = JSON.parse(readFileSync(arg("--deployment", "../deployments/local.json"), "utf8")) as Record<string, string>;

const KEYS = {
  owner: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  alice: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  twin: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  keeper: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
} as const satisfies Record<string, Hex>;

const transport = http(RPC);
const pub = createPublicClient({ chain: foundry, transport });
const testClient = createTestClient({ chain: foundry, mode: "anvil", transport });
const wallet = (k: Hex) => createWalletClient({ chain: foundry, account: privateKeyToAccount(k), transport });
const owner = wallet(KEYS.owner);
const alice = wallet(KEYS.alice);
const twin = wallet(KEYS.twin);

const mockAbi = parseAbi([
  "function set(int256 a)",
  "function approve(address, uint256) returns (bool)",
  "function supplyCollateral((address,address,address,address,uint256) mp, uint256 a, address onBehalf, bytes data)",
  "function borrow((address,address,address,address,uint256) mp, uint256 a, uint256 s, address onBehalf, address r) returns (uint256, uint256)",
  "function isHealthy((address,address,address,address,uint256) mp, address u) view returns (bool)",
  "function debtOf((address,address,address,address,uint256) mp, address u) view returns (uint256)",
]);
const oracleAbi = parseAbi(["function set(uint256 p)"]);

const utc = (y: number, m: number, d: number, h: number, mi = 0) => BigInt(Date.UTC(y, m - 1, d, h, mi) / 1000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (s: string) => console.log(`\n▶ ${s}`);
const note = (s: string) => console.log(`  ${s}`);

async function send(w: ReturnType<typeof wallet>, req: Parameters<typeof w.writeContract>[0]) {
  const hash = await w.writeContract(req);
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`reverted: ${hash}`);
}

async function warp(ts: bigint) {
  await testClient.setNextBlockTimestamp({ timestamp: ts });
  await testClient.mine({ blocks: 1 });
}

/** Re-posts prices after a warp so feeds stay fresh; NVDAx moves feed, DEX and Morpho oracle together. */
async function prices(nvda: bigint, spy = 600n) {
  await send(owner, { address: dep.feedN as Address, abi: mockAbi, functionName: "set", args: [nvda * 10n ** 8n] } as never);
  await send(owner, { address: dep.feedS as Address, abi: mockAbi, functionName: "set", args: [spy * 10n ** 8n] } as never);
  await send(owner, { address: dep.morphoOracle as Address, abi: oracleAbi, functionName: "set", args: [nvda * 10n ** 24n] } as never);
}

const view = (a: string) => pub.readContract({ address: dep.planManager as Address, abi: planManagerAbi, functionName: "accountView", args: [a as Address] });
const usd = (v: bigint) => `$${Number(formatUnits(v, 6)).toFixed(2)}`;

const keeper = new Keeper({
  rpcUrl: RPC,
  privateKey: KEYS.keeper,
  planManager: dep.planManager as Address,
  guardRouter: dep.guardRouter as Address,
  startBlock: 0n,
  logWindow: 5000n,
  tickPollMs: 30_000,
  riskIntervalMs: 300_000,
  riskIntervalClosingMs: 60_000,
  port: 0,
  instance: "demo",
  startDelayMs: 0,
  indexerPort: 0,
  indexerPollMs: 15_000,
});

const start = await view(dep.alice);
if (start.plan.ticks > 1n || start.debt > 0n) {
  console.error("This chain has already run the demo. Restart anvil and run DeployLocal.s.sol again.");
  process.exit(1);
}
const mp = (await pub.readContract({ address: dep.planManager as Address, abi: planManagerAbi, functionName: "market" })) as {
  loanToken: Address; collateralToken: Address; oracle: Address; irm: Address; lltv: bigint;
};
const mpTuple = [mp.loanToken, mp.collateralToken, mp.oracle, mp.irm, mp.lltv] as const;

say("Scene 1: four weekly buys, each approved by TradeGuard (C1)");
for (let week = 0; week < 4; week++) {
  const v = await view(dep.alice);
  if (week > 0) {
    await warp(v.plan.nextTick);
    await prices(200n);
  }
  const r = await keeper.tickRound();
  const after = await view(dep.alice);
  note(`week ${week + 1}: ${r.outcomes.join("; ") || "nothing due"} · vault cash ${usd(after.vaultAssets)}`);
  await sleep(PAUSE / 2);
}

say("Scene 2: cash out $690 at 35% LTV, the Balanced weekday cap. The twin borrows the same, unguarded, straight on Morpho");
await send(alice, { address: dep.planManager as Address, abi: planManagerAbi, functionName: "cashOut", args: [10n * 10n ** 18n, 690_000_000n] });
await send(twin, { address: dep.nvda as Address, abi: mockAbi, functionName: "approve", args: [dep.morpho as Address, 10n * 10n ** 18n] } as never);
await send(twin, { address: dep.morpho as Address, abi: mockAbi, functionName: "supplyCollateral", args: [mpTuple, 10n * 10n ** 18n, dep.twin as Address, "0x"] } as never);
await send(twin, { address: dep.morpho as Address, abi: mockAbi, functionName: "borrow", args: [mpTuple, 691_380_000n, 0n, dep.twin as Address, dep.twin as Address] } as never);
note(`Breakwater: ${(await view(dep.alice)).ltvPct}% LTV · twin: same debt, same collateral`);
await sleep(PAUSE);

say("Scene 3: Friday 19:05 UTC. SessionClock (C2) reads CLOSING_SOON, LeverageGuard (C3) orders FORCE_DELEVER");
const now = Number((await pub.getBlock()).timestamp);
const d = new Date(now * 1000);
const friday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7 || 7), 19, 5));
await warp(BigInt(friday.getTime() / 1000));
await prices(200n);
const trim = await keeper.riskRound();
note(trim.outcomes.join("; ") || "no trim");
note(`Breakwater now ${(await view(dep.alice)).ltvPct}% LTV, repaid from vault cash, no stock sold`);
await sleep(PAUSE);

say("Scene 4: Monday open, NVDAx gaps down 45% ($200 → $110)");
const monday = new Date(friday.getTime() + 3 * 86400_000);
monday.setUTCHours(14, 30, 0, 0);
await warp(BigInt(monday.getTime() / 1000));
await prices(110n);
const [aliceOk, twinOk] = await Promise.all([
  pub.readContract({ address: dep.morpho as Address, abi: mockAbi, functionName: "isHealthy", args: [mpTuple, dep.alice as Address] }),
  pub.readContract({ address: dep.morpho as Address, abi: mockAbi, functionName: "isHealthy", args: [mpTuple, dep.twin as Address] }),
]);
const av = await view(dep.alice);
note(`Breakwater: ${aliceOk ? "healthy" : "LIQUIDATABLE"} at ${av.ltvPct}% LTV`);
note(`Unguarded twin: ${twinOk ? "healthy" : "LIQUIDATABLE"}`);
if (!aliceOk || twinOk) {
  console.error("\nUnexpected outcome: check the LLTV and the gap size.");
  process.exit(1);
}
say(`The rules aren't a promise. They're gates on-chain. Keeper stats: ${JSON.stringify(keeper.status.counts)}`);
