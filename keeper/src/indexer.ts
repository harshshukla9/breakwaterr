import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import {
  decodeEventLog,
  formatUnits,
  getAddress,
  parseAbi,
  type Address,
  type Log,
  type PublicClient,
} from "viem";
import { guardRouterAbi, planManagerAbi } from "../../sdk/abi.ts";
import { CIRCUITS, decodeDecision, PROFILES, SKIP_REASONS, TRIM_TARGETS, usd } from "../../sdk/decode.ts";

const erc20Abi = parseAbi(["function symbol() view returns (string)", "function decimals() view returns (uint8)"]);

export interface ActivityItem {
  id: string; // `${tx}:${logIndex}`
  block: number;
  time: number; // block timestamp, seconds
  tx: string;
  /** Checksummed account, or "" for market-wide events (breaker). */
  account: string;
  event: string;
  /** Plain-language line for the activity feed (UI-2). */
  text: string;
  circuit?: string; // C1..C4 for guard events
  inputs?: Record<string, unknown>;
  outputs?: Record<string, unknown>;
}

export interface IndexerStats {
  syncedTo: number;
  accounts: number;
  decisions: number;
  decisionsByCircuit: Record<string, number>;
  guardUnavailable: number;
  ticks: number;
  skipped: number;
  trims: number;
  cashOuts: number;
}

interface Persisted {
  version: 1;
  cursor: string;
  items: ActivityItem[];
  tokens: Record<string, { symbol: string; decimals: number }>;
}

/**
 * Activity feed for the app: every PlanManager and GuardRouter event, decoded into one plain line each, with
 * the circuit inputs and outputs of each guard decision. Windowed eth_getLogs over both contracts, adaptive
 * window, optional JSON snapshot so a restart does not rescan from the deploy block.
 */
export class ActivityIndexer {
  readonly items: ActivityItem[] = [];
  private readonly byAccount = new Map<string, ActivityItem[]>();
  private readonly seen = new Set<string>();
  private readonly tokens = new Map<string, { symbol: string; decimals: number }>();
  private readonly blockTime = new Map<bigint, number>();
  private cursor: bigint;
  private window: bigint;
  private readonly maxWindow: bigint;
  private readonly client: PublicClient;
  private readonly planManager: Address;
  private readonly guardRouter: Address;
  private readonly file?: string;

  constructor(opts: {
    client: PublicClient;
    planManager: Address;
    guardRouter: Address;
    startBlock: bigint;
    window: bigint;
    file?: string;
  }) {
    this.client = opts.client;
    this.planManager = getAddress(opts.planManager);
    this.guardRouter = getAddress(opts.guardRouter);
    this.cursor = opts.startBlock;
    this.window = opts.window;
    this.maxWindow = opts.window;
    this.file = opts.file;
    if (this.file && existsSync(this.file)) this.load(this.file);
  }

  get syncedTo(): bigint {
    return this.cursor - 1n;
  }

  /** Indexes up to `head` (inclusive). Returns the number of new items. */
  async sync(head?: bigint): Promise<number> {
    const to = head ?? (await this.client.getBlockNumber({ cacheTime: 0 }));
    let added = 0;
    while (this.cursor <= to) {
      const end = this.cursor + this.window - 1n < to ? this.cursor + this.window - 1n : to;
      let logs: Log[];
      try {
        logs = await this.client.getLogs({ address: [this.planManager, this.guardRouter], fromBlock: this.cursor, toBlock: end });
      } catch (err) {
        if (this.window === 1n) throw err;
        this.window /= 2n;
        continue;
      }
      for (const log of logs) {
        const item = await this.decode(log);
        if (item && !this.seen.has(item.id)) {
          this.add(item);
          added++;
        }
      }
      this.cursor = end + 1n;
      if (this.window < this.maxWindow) this.window = this.window * 2n > this.maxWindow ? this.maxWindow : this.window * 2n;
    }
    this.save();
    return added;
  }

  /** Newest first. `before` is an item id to page from. */
  query(opts: { account?: string; limit?: number; before?: string } = {}): ActivityItem[] {
    const list = opts.account ? (this.byAccount.get(getAddress(opts.account)) ?? []) : this.items;
    let end = list.length;
    if (opts.before) {
      const i = list.findIndex((x) => x.id === opts.before);
      if (i >= 0) end = i;
    }
    const limit = Math.min(opts.limit ?? 50, 500);
    return list.slice(Math.max(0, end - limit), end).reverse();
  }

  stats(): IndexerStats {
    const s: IndexerStats = {
      syncedTo: Number(this.syncedTo),
      accounts: [...this.byAccount.keys()].filter((k) => k !== "").length,
      decisions: 0,
      decisionsByCircuit: Object.fromEntries(CIRCUITS.map((c) => [c.label, 0])),
      guardUnavailable: 0,
      ticks: 0,
      skipped: 0,
      trims: 0,
      cashOuts: 0,
    };
    for (const it of this.items) {
      if (it.event === "Decision") {
        s.decisions++;
        if (it.circuit) s.decisionsByCircuit[it.circuit]++;
      } else if (it.event === "GuardUnavailable") s.guardUnavailable++;
      else if (it.event === "TickExecuted") s.ticks++;
      else if (it.event === "TickSkipped") s.skipped++;
      else if (it.event === "Trimmed") s.trims++;
      else if (it.event === "CashedOut") s.cashOuts++;
    }
    return s;
  }

  private add(item: ActivityItem) {
    this.seen.add(item.id);
    this.items.push(item);
    const list = this.byAccount.get(item.account) ?? [];
    list.push(item);
    this.byAccount.set(item.account, list);
  }

  private async token(address: string) {
    const key = getAddress(address);
    let t = this.tokens.get(key);
    if (!t) {
      try {
        const [symbol, decimals] = await Promise.all([
          this.client.readContract({ address: key, abi: erc20Abi, functionName: "symbol" }),
          this.client.readContract({ address: key, abi: erc20Abi, functionName: "decimals" }),
        ]);
        t = { symbol, decimals };
      } catch {
        t = { symbol: `${key.slice(0, 6)}…`, decimals: 18 };
      }
      this.tokens.set(key, t);
    }
    return t;
  }

  private async time(block: bigint): Promise<number> {
    let t = this.blockTime.get(block);
    if (t === undefined) {
      t = Number((await this.client.getBlock({ blockNumber: block })).timestamp);
      this.blockTime.set(block, t);
      if (this.blockTime.size > 10_000) this.blockTime.clear();
    }
    return t;
  }

  private async decode(log: Log): Promise<ActivityItem | undefined> {
    const fromGuard = getAddress(log.address) === this.guardRouter;
    let ev;
    try {
      ev = decodeEventLog({ abi: fromGuard ? guardRouterAbi : planManagerAbi, data: log.data, topics: log.topics, strict: true });
    } catch {
      return undefined;
    }
    const a = ev.args as Record<string, unknown>;
    const base = {
      id: `${log.transactionHash}:${log.logIndex}`,
      block: Number(log.blockNumber),
      time: await this.time(log.blockNumber!),
      tx: log.transactionHash!,
      account: typeof a.account === "string" ? getAddress(a.account) : "",
      event: ev.eventName,
    };
    const text = await this.describe(ev.eventName, a);
    if (text === undefined) return undefined;
    if (ev.eventName === "Decision") {
      const d = decodeDecision(Number(a.circuit), a.inputs as string, a.outputs as string);
      return { ...base, text: `${d.summary} (${d.circuit.label} #${a.circuitId})`, circuit: d.circuit.label, inputs: d.inputs, outputs: d.outputs };
    }
    if (ev.eventName === "GuardUnavailable") return { ...base, text, circuit: CIRCUITS[Number(a.circuit)]?.label };
    return { ...base, text };
  }

  /** Plain line per event; undefined drops admin noise from the feed. */
  private async describe(name: string, a: Record<string, unknown>): Promise<string | undefined> {
    const big = (k: string) => a[k] as bigint;
    const date = (s: bigint) => new Date(Number(s) * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
    switch (name) {
      case "Configured":
        return `Limits set: up to ${usd(big("maxPerTick"))} per buy, ${PROFILES[Number(a.profile)] ?? "?"} profile, until ${date(big("expiry"))}`;
      case "Revoked":
        return "Keeper access revoked";
      case "Deposited":
        return `Deposited ${usd(big("assets"))} into the yield vault`;
      case "Withdrawn":
        return `Withdrew ${usd(big("assets"))}`;
      case "PlanSet": {
        const period = Number(a.period) / 86400;
        const cadence = period === 1 ? "daily" : period === 7 ? "weekly" : period === 14 ? "every two weeks" : `every ${period} days`;
        const tokens = (a.tokens as string[]).filter((t) => t !== "0x0000000000000000000000000000000000000000");
        const weights = a.weights as number[];
        const parts = await Promise.all(tokens.map(async (t, i) => `${(await this.token(t)).symbol} ${weights[i] / 100}%`));
        return `Plan set: ${usd(big("amount"))} ${cadence} into ${parts.join(" / ")}${a.hoursOnly ? ", market hours only" : ""}`;
      }
      case "PlanPaused":
        return a.paused ? "Plan paused" : "Plan resumed";
      case "PlanDeleted":
        return "Plan deleted";
      case "TickExecuted":
        return `Buy #${a.tick} done: spent ${usd(big("spent"))} including ${usd(big("fee"))} fee`;
      case "TickSkipped":
        return `Buy skipped: ${SKIP_REASONS[Number(a.reason)] ?? `reason ${a.reason}`}. Next try ${date(big("nextTick"))}`;
      case "Bought": {
        const t = await this.token(a.token as string);
        return `Bought ${trim(formatUnits(big("amountOut"), t.decimals))} ${t.symbol} for ${usd(big("usdcIn"))}`;
      }
      case "LegFailed": {
        const t = await this.token(a.token as string);
        return `Buy of ${t.symbol} failed at the DEX; ${usd(big("usdcIn"))} returned to the vault`;
      }
      case "CashedOut":
        return `Borrowed ${usd(big("borrowed"))} at ${a.postLtv}% LTV (fee ${usd(big("fee"))})`;
      case "Boosted":
        return `Boosted: borrowed ${usd(big("borrowed"))} to buy ${trim(formatUnits(big("collateralBought"), 18))} more collateral, now ${a.postLtv}% LTV`;
      case "Trimmed":
        return (
          `Trimmed to ${TRIM_TARGETS[Number(a.target)]}: LTV ${a.ltvBefore}% → ${a.ltvAfter}%, ` +
          `${usd(big("repaidFromVault"))} repaid from vault cash` +
          (big("collateralSold") > 0n ? `, ${trim(formatUnits(big("collateralSold"), 18))} collateral sold` : "")
        );
      case "TrimIncomplete":
        return "Trim incomplete: the collateral sale failed; the vault repayment stands";
      case "Repaid":
        return `Repaid ${usd(big("assets"))}`;
      case "Closed":
        return `Closed out: ${usd(big("usdcReturned"))} returned`;
      case "Decision":
        return "";
      case "GuardUnavailable":
        return `Guard unavailable: ${CIRCUITS[Number(a.circuit)]?.name ?? "circuit"} did not answer, so the action was denied`;
      case "BreakerTripped":
        return `Breaker tripped (${a.deviation ? "price deviation" : "guardian"}): new buys and borrows paused`;
      case "BreakerReset":
        return "Breaker reset";
      case "CircuitsSet":
        return "Guard circuits set";
      default:
        return undefined;
    }
  }

  private load(file: string) {
    const p = JSON.parse(readFileSync(file, "utf8")) as Persisted;
    if (p.version !== 1) return;
    this.cursor = BigInt(p.cursor);
    for (const [k, v] of Object.entries(p.tokens)) this.tokens.set(k, v);
    for (const it of p.items) this.add(it);
  }

  private save() {
    if (!this.file) return;
    const p: Persisted = { version: 1, cursor: this.cursor.toString(), items: this.items, tokens: Object.fromEntries(this.tokens) };
    writeFileSync(this.file + ".tmp", JSON.stringify(p));
    renameSync(this.file + ".tmp", this.file);
  }

  /**
   * Handle GET /activity and /stats. Returns true when the path was claimed.
   * CORS open: the data is public chain data.
   */
  handle(req: { url?: string }, res: { writeHead: Function; end: Function }): boolean {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname !== "/activity" && url.pathname !== "/stats") return false;
    const json = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json", "access-control-allow-origin": "*" });
      res.end(JSON.stringify(body));
    };
    try {
      if (url.pathname === "/activity") {
        const account = url.searchParams.get("account") ?? undefined;
        json(200, {
          syncedTo: Number(this.syncedTo),
          items: this.query({
            account,
            limit: Number(url.searchParams.get("limit") ?? 50),
            before: url.searchParams.get("before") ?? undefined,
          }),
        });
      } else json(200, this.stats());
    } catch (err) {
      json(400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  /** GET /activity?account=&limit=&before=, GET /stats. */
  serve(port: number): Server {
    const server = createServer((req, res) => {
      if (!this.handle(req, res)) {
        res.writeHead(404, { "content-type": "application/json", "access-control-allow-origin": "*" });
        res.end(JSON.stringify({ error: "not found" }));
      }
    });
    server.listen(port);
    return server;
  }
}

function trim(s: string): string {
  if (!s.includes(".")) return s;
  const [i, f] = s.split(".");
  const t = f.slice(0, 4).replace(/0+$/, "");
  return t ? `${i}.${t}` : i;
}
