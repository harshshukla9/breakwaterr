// Read-only check of an X Layer deployment file against the live chain. Needs no key and sends no transaction.
//   npm run check:xlayer                                  # deployments/xlayer.json, or the example if missing
//   npm run check:xlayer -- deployments/xlayer.json [--rpc https://...]
// Exits 1 when something would stop the product working. Run it before spending OKB on a deploy, and again after.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, encodePacked, formatUnits, getAddress, http, isAddress, parseAbi, parseAbiItem, parseUnits, zeroAddress, type Address, type Hex } from "viem";
import { planManagerAbi } from "../../sdk/abi.ts";
import { underlyingSymbol } from "../../sdk/symbols.ts";

interface AssetEntry { address: Address; symbol: string; feed?: Address; heartbeat?: number }
interface Deployment {
  chainId: number; rpcUrl?: string; usdc: Address; vault: Address; morpho: Address; planManager?: Address; guardRouter?: Address;
  market: { id: Hex; collateral: Address; oracle: Address; irm: Address; lltv: string };
  usdt0?: { token: Address };
  assets: AssetEntry[];
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const rpcAt = args.indexOf("--rpc");
const rpcArg = rpcAt >= 0 ? args[rpcAt + 1] : undefined;
const fileArg = args.find((a, i) => !a.startsWith("--") && (rpcAt < 0 || i !== rpcAt + 1));
const real = path.join(root, "deployments", "xlayer.json");
const file = fileArg ? path.resolve(root, fileArg) : existsSync(real) ? real : path.join(root, "deployments", "xlayer.example.json");
const dep = JSON.parse(readFileSync(file, "utf8")) as Deployment;

const UNI_FACTORY: Address = "0x4B2ab38DBF28D31D467aA8993f6c2585981D6804";
const UNI_QUOTER: Address = "0xD1b797D92d87B688193A2B976eFc8D577D204343";
const FEES = [100, 500, 3000, 10000];
// Same limits as PlanManager: MAX_SLIPPAGE_BPS, DEVIATION_TRIP_BPS, ORACLE_GRACE.
const MAX_SLIPPAGE_BPS = 50;
const TRIP_BPS = 500;
const GRACE = 600;

const erc20 = parseAbi(["function symbol() view returns (string)", "function decimals() view returns (uint8)", "function balanceOf(address) view returns (uint256)"]);
const vaultAbi = parseAbi([
  "function asset() view returns (address)",
  "function convertToAssets(uint256) view returns (uint256)",
  "function maxWithdraw(address) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
]);
const feedAbi = parseAbi([
  "function description() view returns (string)",
  "function decimals() view returns (uint8)",
  "function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)",
]);
const morphoAbi = parseAbi([
  "function idToMarketParams(bytes32) view returns (address, address, address, address, uint256)",
  "function market(bytes32) view returns (uint128, uint128, uint128, uint128, uint128, uint128)",
]);
const factoryAbi = parseAbi(["function getPool(address, address, uint24) view returns (address)"]);
const quoterAbi = parseAbi(["function quoteExactInput(bytes, uint256) returns (uint256, uint160[], uint32[], uint256)"]);
const transferEvent = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

const client = createPublicClient({ transport: http(rpcArg ?? dep.rpcUrl ?? "https://rpc.xlayer.tech", { timeout: 20_000, retryCount: 2 }) });

let failures = 0;
let warnings = 0;
const ok = (m: string) => console.log(`  ok    ${m}`);
const warn = (m: string) => (warnings++, console.log(`  WARN  ${m}`));
const fail = (m: string) => (failures++, console.log(`  FAIL  ${m}`));
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const set = (a?: string): a is Address => !!a && isAddress(a, { strict: false }) && !same(a, zeroAddress);
const usd = (v: bigint) => `$${Number(formatUnits(v, 6)).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

async function section(name: string, run: () => Promise<void>) {
  console.log(`\n${name}`);
  try {
    await run();
  } catch (err) {
    fail(err instanceof Error ? ((err as { shortMessage?: string }).shortMessage ?? err.message) : String(err));
  }
}

/** Recent recipients of vault shares who still hold some. Public RPCs cap eth_getLogs at about 100 blocks. */
async function findHolder(vault: Address): Promise<Address | undefined> {
  let to = await client.getBlockNumber();
  for (let i = 0; i < 200; i++) {
    const from = to - 99n;
    try {
      const logs = await client.getLogs({ address: vault, event: transferEvent, fromBlock: from, toBlock: to });
      for (const l of logs) {
        const who = l.args.to;
        if (!who || same(who, zeroAddress)) continue;
        if ((await client.readContract({ address: vault, abi: vaultAbi, functionName: "balanceOf", args: [who] })) > 0n) return who;
      }
    } catch {
      /* rate limited or range refused: move on, this is a sample */
    }
    to = from - 1n;
  }
  return undefined;
}

async function quote(p: Hex, amount: bigint): Promise<bigint> {
  try {
    return (await client.simulateContract({ address: UNI_QUOTER, abi: quoterAbi, functionName: "quoteExactInput", args: [p, amount] })).result[0];
  } catch {
    return 0n; // not enough liquidity on this path
  }
}

const pool = async (a: Address, b: Address, fee: number) =>
  !same(await client.readContract({ address: UNI_FACTORY, abi: factoryAbi, functionName: "getPool", args: [a, b, fee] }), zeroAddress);

console.log(`Checking ${path.relative(root, file)} (read-only)`);

const chainId = await client.getChainId();
if (chainId !== 196 || dep.chainId !== 196) {
  console.error(`expected chain 196, but the RPC is on ${chainId} and the file says ${dep.chainId}`);
  process.exit(1);
}

await section("Vault", async () => {
  const asset = await client.readContract({ address: dep.vault, abi: vaultAbi, functionName: "asset" });
  if (same(asset, dep.usdc)) ok("the vault holds USDC");
  else fail(`the vault holds ${asset}, not USDC`);

  const holder = await findHolder(dep.vault);
  if (!holder) return warn("no recent depositor found, so maxWithdraw could not be checked");
  const shares = await client.readContract({ address: dep.vault, abi: vaultAbi, functionName: "balanceOf", args: [holder] });
  const [worth, max] = await Promise.all([
    client.readContract({ address: dep.vault, abi: vaultAbi, functionName: "convertToAssets", args: [shares] }),
    client.readContract({ address: dep.vault, abi: vaultAbi, functionName: "maxWithdraw", args: [holder] }),
  ]);
  if (worth === 0n) warn("the sampled depositor's balance is too small to check maxWithdraw");
  else if (max === 0n) {
    fail(`maxWithdraw is 0 for a depositor with ${usd(worth)}. Morpho Vault V2 always returns 0.`);
    console.log("        PlanManager reads maxWithdraw as the account's cash, so every buy is skipped (SKIP_FUNDS),");
    console.log("        balances show as $0 and trims never use vault cash. This needs a contract change.");
  } else ok(`maxWithdraw works (${usd(max)} of ${usd(worth)} for a sample depositor)`);
});

await section("Morpho market", async () => {
  const m = dep.market;
  const [loan, coll, oracle, irm, lltv] = await client.readContract({ address: dep.morpho, abi: morphoAbi, functionName: "idToMarketParams", args: [m.id] });
  const match = same(loan, dep.usdc) && same(coll, m.collateral) && same(oracle, m.oracle) && same(irm, m.irm) && lltv === BigInt(m.lltv);
  if (match) ok(`the market ID matches the file, LLTV ${Number(lltv) / 1e16}%`);
  else fail(`the market ID does not match the file: ${JSON.stringify({ loan, coll, oracle, irm, lltv: lltv.toString() })}`);
  if (lltv < 400000000000000000n) fail("the LLTV is below LeverageGuard's 40% hard cap");

  const [supplied, , borrowed] = await client.readContract({ address: dep.morpho, abi: morphoAbi, functionName: "market", args: [m.id] });
  const free = supplied - borrowed;
  if (free < 1_000_000_000n) warn(`only ${usd(free)} can be borrowed from this market in total`);
  else ok(`${usd(free)} can be borrowed from this market`);
  if (dep.assets.some((a) => same(a.address, m.collateral))) ok("the collateral is one of the listed assets");
  else fail("the collateral is not one of the listed assets");
});

for (const a of dep.assets) {
  await section(a.symbol, async () => {
    const [symbol, decimals] = await Promise.all([
      client.readContract({ address: a.address, abi: erc20, functionName: "symbol" }),
      client.readContract({ address: a.address, abi: erc20, functionName: "decimals" }),
    ]);
    if (symbol === a.symbol) ok(`token symbol matches, underlying stock ${underlyingSymbol(symbol)}`);
    else fail(`the token calls itself ${symbol}`);

    if (!set(a.feed) || !a.heartbeat) return fail("no price feed or heartbeat in the file");
    const [description, feedDecimals, round, block] = await Promise.all([
      client.readContract({ address: a.feed, abi: feedAbi, functionName: "description" }),
      client.readContract({ address: a.feed, abi: feedAbi, functionName: "decimals" }),
      client.readContract({ address: a.feed, abi: feedAbi, functionName: "latestRoundData" }),
      client.getBlock(),
    ]);
    // A feed for the plain token would misprice the wrapped one, because a wrapped token is worth more than one share.
    if (description.startsWith(symbol)) ok(`the feed is for this exact token: ${description}`);
    else fail(`the feed is for "${description}", not ${symbol}`);
    const price = Number(formatUnits(round[1], feedDecimals));
    if (!(price > 0)) return fail("the feed has no price");
    const age = Number(block.timestamp) - Number(round[3]);
    if (age <= a.heartbeat + GRACE) ok(`price $${price.toFixed(2)}, ${Math.round(age / 60)} minutes old`);
    else warn(`price $${price.toFixed(2)} is ${(age / 3600).toFixed(1)} hours old, so the guard treats it as stale (expected on weekends)`);

    const paths: [string, Hex][] = [];
    const usdt0 = dep.usdt0?.token;
    const stable: number[] = [];
    if (usdt0) for (const f of FEES) if (await pool(dep.usdc, usdt0, f)) stable.push(f);
    for (const f of FEES) {
      if (await pool(dep.usdc, a.address, f)) paths.push([`USDC-${f}`, encodePacked(["address", "uint24", "address"], [getAddress(dep.usdc), f, getAddress(a.address)])]);
      if (usdt0 && stable.length > 0 && (await pool(usdt0, a.address, f))) {
        for (const g of stable) {
          const p = encodePacked(["address", "uint24", "address", "uint24", "address"], [getAddress(dep.usdc), g, getAddress(usdt0), f, getAddress(a.address)]);
          paths.push([`USDC-${g}-USDT0-${f}`, p]);
        }
      }
    }
    for (const size of [50, 500, 5000]) {
      let best = 0n;
      let via = "";
      for (const [label, p] of paths) {
        const out = await quote(p, parseUnits(String(size), 6));
        if (out > best) [best, via] = [out, label];
      }
      // Only $50 and $500 can be a real buy (the largest tick is $620), so $5,000 is for information.
      const report = size <= 620 ? fail : warn;
      if (best === 0n) {
        report(`$${size} buy: no Uniswap v3 route`);
        continue;
      }
      const bps = Math.round((size / Number(formatUnits(best, decimals)) / price - 1) * 10_000);
      if (bps > TRIP_BPS) report(`$${size} buy costs ${bps / 100}% over the oracle. That passes the 5% limit that pauses EVERYONE's buys and borrows`);
      else if (bps > MAX_SLIPPAGE_BPS) report(`$${size} buy costs ${bps / 100}% over the oracle, so it is skipped (limit 0.5%)`);
      else if (bps < -TRIP_BPS) report(`$${size} buy is ${-bps / 100}% under the oracle, which also trips the breaker`);
      else ok(`$${size} buy: ${bps / 100}% from the oracle price via ${via}`);
    }
  });
}

await section("Breakwater contracts", async () => {
  if (!set(dep.planManager) || !set(dep.guardRouter)) return warn("not deployed yet (the addresses in the file are empty)");
  for (const [name, addr] of [["PlanManager", dep.planManager], ["GuardRouter", dep.guardRouter]] as const) {
    if (await client.getCode({ address: addr })) ok(`${name} has code`);
    else return fail(`${name} has no code at ${addr}`);
  }
  const pm = { address: dep.planManager, abi: planManagerAbi } as const;
  const vault = await client.readContract({ ...pm, functionName: "vault" });
  if (same(vault, dep.vault)) ok("PlanManager uses this vault");
  else fail(`PlanManager uses vault ${vault}`);
  for (const a of dep.assets) {
    const [feed] = await client.readContract({ ...pm, functionName: "assets", args: [a.address] });
    if (a.feed && same(feed, a.feed)) ok(`${a.symbol} is listed with the right feed`);
    else fail(`${a.symbol} is not listed with feed ${a.feed}. Call listAsset`);
  }
});

console.log(`\n${failures} failed, ${warnings} warnings`);
process.exit(failures ? 1 : 0);
