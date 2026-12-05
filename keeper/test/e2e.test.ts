// End to end on anvil: deploys the local stack (contracts/script/DeployLocal.s.sol), then drives the keeper
// through a buy, a cash out and a pre-holiday trim. Skipped when Foundry is not installed.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  hexToString,
  http,
  pad,
  parseAbi,
  type Address,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { planManagerAbi } from "../../sdk/abi.ts";
import { Keeper } from "../src/keeper.ts";
import { ActivityIndexer } from "../src/indexer.ts";
import { clockState } from "../../sdk/market.ts";
import { guardRouterAbi } from "../../sdk/abi.ts";

const exe = process.platform === "win32" ? ".exe" : "";
const bin = (name: string) => {
  const dir = process.env.FOUNDRY_BIN ?? join(homedir(), ".foundry", "bin");
  const p = join(dir, name + exe);
  if (existsSync(p)) return p;
  return spawnSync(name, ["--version"]).status === 0 ? name : undefined; // on PATH (CI)
};
const anvilBin = bin("anvil");
const forgeBin = bin("forge");
const skip = !anvilBin || !forgeBin ? "Foundry not found (set FOUNDRY_BIN)" : false;

const PORT = 8600 + Math.floor(Math.random() * 300);
const RPC = `http://127.0.0.1:${PORT}`;
const contractsDir = fileURLToPath(new URL("../../contracts", import.meta.url));
const depFile = fileURLToPath(new URL("../../deployments/e2e.json", import.meta.url));
const mainFile = fileURLToPath(new URL("../src/main.ts", import.meta.url));
// anvil dev keys: 0 owner, 1 alice, 3 keeper
const OWNER_KEY: Hex = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const ALICE_KEY: Hex = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const KEEPER_KEY: Hex = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6";

const utc = (y: number, m: number, d: number, h: number, mi = 0) => BigInt(Date.UTC(y, m - 1, d, h, mi) / 1000);

let anvil: ChildProcess | undefined;
let dep: Record<string, string>;
let keeper: Keeper;
const pub = createPublicClient({ chain: foundry, transport: http(RPC) });
const testClient = createTestClient({ chain: foundry, mode: "anvil", transport: http(RPC) });
const owner = createWalletClient({ chain: foundry, account: privateKeyToAccount(OWNER_KEY), transport: http(RPC) });
const alice = createWalletClient({ chain: foundry, account: privateKeyToAccount(ALICE_KEY), transport: http(RPC) });
const feedAbi = parseAbi(["function set(int256 a)"]);
const oracleAbi = parseAbi(["function set(uint256 p)"]);

async function warp(ts: bigint) {
  await testClient.setNextBlockTimestamp({ timestamp: ts });
  await testClient.mine({ blocks: 1 });
}

/** Re-posts prices so the feeds stay fresh across a time warp. */
async function refreshFeeds(nvdaUsd = 200n) {
  for (const [address, abi, args] of [
    [dep.feedN, feedAbi, [nvdaUsd * 10n ** 8n]],
    [dep.feedS, feedAbi, [600n * 10n ** 8n]],
    [dep.morphoOracle, oracleAbi, [nvdaUsd * 10n ** 8n * 10n ** 16n]],
  ] as const) {
    const hash = await owner.writeContract({ address: address as Address, abi, functionName: "set", args });
    await pub.waitForTransactionReceipt({ hash });
  }
}

const view = (account: string) =>
  pub.readContract({ address: dep.planManager as Address, abi: planManagerAbi, functionName: "accountView", args: [account as Address] });

before(async () => {
  if (skip) return;
  anvil = spawn(anvilBin!, ["--port", String(PORT), "--timestamp", String(utc(2026, 11, 24, 15)), "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try {
      await pub.getBlockNumber();
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  const r = spawnSync(forgeBin!, ["script", "script/DeployLocal.s.sol", "--rpc-url", RPC, "--broadcast"], {
    cwd: contractsDir,
    env: { ...process.env, DEPLOYMENT_OUT: "../deployments/e2e.json" },
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  dep = JSON.parse(readFileSync(depFile, "utf8"));
  keeper = new Keeper({
    rpcUrl: RPC,
    privateKey: KEEPER_KEY,
    planManager: dep.planManager as Address,
    guardRouter: dep.guardRouter as Address,
    startBlock: 0n,
    logWindow: 3n, // tiny on purpose: exercises the windowed scan
    tickPollMs: 30_000,
    riskIntervalMs: 300_000,
    riskIntervalClosingMs: 60_000,
    port: 0,
    instance: "e2e",
    startDelayMs: 0,
    indexerPort: 0,
    indexerPollMs: 15_000,
    tapesend: { hub: dep.tapesend as Address, processor: dep.processor as Address, circuitId: 2n },
  });
});

after(() => {
  anvil?.kill();
  if (existsSync(depFile)) rmSync(depFile);
});

test("keeper runs the guarded journey", { skip, timeout: 240_000 }, async (t) => {
  await t.test("one-shot keeper exits after the tick and risk rounds", async () => {
    const run = (key: Hex) =>
      promisify(execFile)(process.execPath, [mainFile], {
        env: {
          ...process.env,
          ONCE: "1",
          RPC_URL: RPC,
          DEPLOYMENT: depFile,
          KEEPER_KEY: key,
          INSTANCE: "e2e-once",
          PORT: String(PORT),
          INDEXER_PORT: String(PORT),
        },
        timeout: 15_000,
      });
    const id = await testClient.snapshot();
    try {
      await assert.rejects(run(generatePrivateKey()), {
        code: 1,
        stdout: /tick round[^\n]*send failed[\s\S]*risk round/,
      });
      const { stdout } = await run(KEEPER_KEY);
      assert.match(stdout, /\[e2e-once\] tick round \{ sent: 1/);
      assert.match(stdout, /\[e2e-once\] risk round \{ sent: 0, outcomes: \[\] \}/);
      assert.equal((await view(dep.alice)).plan.ticks, 1n);

      const empty = await run(KEEPER_KEY);
      assert.match(empty.stdout, /\[e2e-once\] tick round \{ sent: 0, outcomes: \[\] \}/);
    } finally {
      await testClient.revert({ id });
    }
  });

  await t.test("finds onboarded accounts from events", async () => {
    await keeper.tickRound();
    assert.ok(keeper.index.accounts.has(dep.alice as Address));
    assert.ok(!keeper.index.accounts.has(dep.twin as Address), "the twin is a plain Morpho user");
  });

  await t.test("the due tick was bought, and is not run twice", async () => {
    const v = await view(dep.alice);
    assert.equal(v.plan.ticks, 1n, "first round already executed alice's due tick");
    assert.equal(keeper.status.counts.ticks, 1);
    const again = await keeper.tickRound();
    assert.equal(again.sent, 0, "nothing due in the same window");
  });

  await t.test("healthy positions cost no gas", async () => {
    // alice borrows $690 against $2,000 of NVDAx: 35% LTV after the 0.20% fee, the Balanced weekday cap
    const hash = await alice.writeContract({
      address: dep.planManager as Address,
      abi: planManagerAbi,
      functionName: "cashOut",
      args: [10n * 10n ** 18n, 690n * 10n ** 6n],
    });
    await pub.waitForTransactionReceipt({ hash });
    assert.equal((await view(dep.alice)).ltvPct, 35);
    const r = await keeper.riskRound();
    assert.equal(r.sent, 0);
    assert.deepEqual(r.outcomes, ["healthy"]);
    assert.equal(await keeper.nextRiskDelay(), 300_000, "Tuesday session: slow cadence");
  });

  await t.test("cadence turns fast just before CLOSING_SOON", async () => {
    // Thanksgiving is Thu Nov 26, so Wednesday's close (21:00 UTC) is followed by a holiday: CLOSING_SOON from 19:00
    await warp(utc(2026, 11, 25, 18, 57));
    await refreshFeeds();
    assert.equal(await keeper.nextRiskDelay(), 60_000);
  });

  await t.test("trims to 25% before the holiday", async () => {
    await warp(utc(2026, 11, 25, 19, 30));
    await refreshFeeds();
    const r = await keeper.riskRound();
    assert.equal(r.sent, 1, r.outcomes.join(", "));
    assert.match(r.outcomes[0], /trimmed to 25%: LTV 35% → 2[0-5]%/);
    const v = await view(dep.alice);
    assert.ok(v.ltvPct <= 25, `LTV ${v.ltvPct}`);
    assert.equal(keeper.status.counts.trims, 1);
    const sent = await pub.getContractEvents({
      address: dep.tapesend as Address,
      abi: parseAbi(["event Sent(uint256 indexed id, address circuits, uint256 tokenId, bytes32 indexed to, bytes32 ref, bytes payload)"]),
      fromBlock: 0n,
    });
    assert.equal(sent.length, 1, "one TapeSend alert for the trim");
    assert.equal(sent[0].args.to, pad(dep.alice as Address).toLowerCase());
    assert.equal(sent[0].args.tokenId, 2n);
    assert.match(hexToString(sent[0].args.payload!), /"kind":"trim".*trimmed to 25%/);
    const again = await keeper.riskRound();
    assert.equal(again.sent, 0, "already at target");
  });

  await t.test("status reports what happened", () => {
    const s = keeper.status.toJSON();
    assert.equal(s.marketState, "CLOSING_SOON");
    assert.equal(s.accounts, 1);
    assert.equal(s.withDebt, 1);
    assert.equal(s.errors.length, 0, JSON.stringify(s.errors));
    assert.ok(s.actions.some((a) => a.kind === "checkRisk" && a.outcome.startsWith("trimmed")));
  });

  await t.test("indexer turns the journey into a plain-language feed", async () => {
    const indexer = new ActivityIndexer({
      client: pub,
      planManager: dep.planManager as Address,
      guardRouter: dep.guardRouter as Address,
      startBlock: 0n,
      window: 5n,
    });
    assert.ok((await indexer.sync()) > 0);
    const feed = indexer.query({ account: dep.alice, limit: 500 });
    const texts = feed.map((x) => x.text);
    const has = (re: RegExp) => assert.ok(texts.some((x) => re.test(x)), `${re} not in:\n${texts.join("\n")}`);
    has(/^Limits set: up to \$100\.00 per buy, Balanced profile/);
    has(/^Deposited \$1,000\.00 into the yield vault$/);
    has(/^Plan set: \$50\.00 weekly into NVDAx 60% \/ SPYx 40%$/);
    has(/^Bought 0\.15 NVDAx for \$30\.00$/);
    has(/^Buy #1 done: spent \$50\.13 including \$0\.13 fee$/);
    has(/^TradeGuard: allowed \(C1 #1\)$/);
    has(/^Borrowed \$690\.00 at 35% LTV/);
    has(/^SessionClock: CLOSING_SOON \(C2 #2\)$/);
    has(/^LeverageGuard: FORCE_DELEVER to 25% \(C3 #3\)$/);
    has(/^Trimmed to 25%: LTV 35% → 2\d%/);
    assert.ok(feed[0].time >= feed[feed.length - 1].time, "newest first");
    const d = feed.find((x) => x.circuit === "C3" && x.event === "Decision" && x.outputs?.forceDelever === true)!;
    assert.deepEqual(d.inputs, { currentLtv: 35, postLtv: 35, profile: "Balanced", state: "CLOSING_SOON", fresh: true });

    const st = indexer.stats();
    assert.equal(st.trims, 1);
    assert.equal(st.ticks, 1);
    assert.equal(st.cashOuts, 1);
    assert.equal(st.guardUnavailable, 0);
    assert.ok(st.decisions >= 5, `decisions ${st.decisions}`);
    assert.equal(st.accounts, 1);
    assert.equal(await indexer.sync(), 0, "resync adds nothing");
    assert.equal(indexer.query({ account: dep.alice, limit: 2 }).length, 2);
  });

  await t.test("sdk clock matches the SessionClock circuit slot by slot", async () => {
    const calAbi = parseAbi(["function lookup(uint256 day) view returns (bool, bool, bool)"]);
    const flags = new Map<number, { holToday: boolean; holTomorrow: boolean; earlyClose: boolean }>();
    const start = Number(utc(2026, 11, 21, 0));
    for (let ts = start; ts < start + 14 * 86400; ts += 1800) {
      const day = Math.floor(ts / 86400);
      if (!flags.has(day)) {
        const [holToday, holTomorrow, earlyClose] = await pub.readContract({ address: dep.calendar as Address, abi: calAbi, functionName: "lookup", args: [BigInt(day)] });
        flags.set(day, { holToday, holTomorrow, earlyClose });
      }
      const [onChain, ok] = await pub.readContract({ address: dep.guardRouter as Address, abi: guardRouterAbi, functionName: "marketStateAt", args: [BigInt(ts)] });
      assert.ok(ok);
      assert.equal(clockState(ts, flags.get(day)!), onChain, new Date(ts * 1000).toISOString());
    }
  });
});
