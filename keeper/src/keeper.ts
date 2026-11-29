import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  defineChain,
  formatEther,
  formatUnits,
  http,
  pad,
  parseAbi,
  parseEventLogs,
  stringToHex,
  type Address,
  type Chain,
  type Hash,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { guardRouterAbi, planManagerAbi } from "../../sdk/abi.ts";
import { AccountIndex } from "./accounts.ts";
import type { KeeperConfig } from "./config.ts";
import {
  isTickDue,
  marketStateName,
  needsRiskCheck,
  riskDelayMs,
  SkipReason,
  TrimTarget,
  type AccountSnapshot,
} from "./schedule.ts";
import { Status } from "./status.ts";

/** Reverts that mean another keeper (or the user) changed the state first. Not an error. */
const RACE_ERRORS = new Set(["NotDue", "NoPlan", "SessionExpired", "Locked"]);
const READ_CONCURRENCY = 8;
/** TapeSend hub (selector checked against the X Layer implementation behind the hub's proxy). */
const tapesendAbi = parseAbi([
  "function send(address circuits, uint256 tokenId, bytes32 to, bytes32 ref, bytes payload) returns (uint256)",
]);
const USDC_DECIMALS = 6;

export interface RoundResult {
  sent: number;
  outcomes: string[];
}

export class Keeper {
  readonly pub: PublicClient;
  readonly wallet: WalletClient;
  readonly account: PrivateKeyAccount;
  readonly index: AccountIndex;
  readonly status: Status;
  private chain?: Chain;
  private timers: NodeJS.Timeout[] = [];
  private running = false;
  /** Serialises sends from both loops so nonces never collide. */
  private queue: Promise<unknown> = Promise.resolve();

  readonly cfg: KeeperConfig;
  /** Optional request handler mounted ahead of status routes (e.g. activity indexer on the same port). */
  httpExtra?: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => boolean;

  constructor(cfg: KeeperConfig) {
    this.cfg = cfg;
    this.pub = createPublicClient({ transport: http(cfg.rpcUrl) });
    this.account = privateKeyToAccount(cfg.privateKey);
    this.wallet = createWalletClient({ account: this.account, transport: http(cfg.rpcUrl) });
    this.index = new AccountIndex(this.pub, cfg.planManager, cfg.startBlock, cfg.logWindow);
    this.status = new Status(
      cfg.instance,
      { PlanManager: cfg.planManager, GuardRouter: cfg.guardRouter },
      3 * Math.max(cfg.tickPollMs, cfg.riskIntervalMs),
    );
    this.status.keeper = this.account.address;
  }

  private async getChain(): Promise<Chain> {
    if (!this.chain) {
      const id = await this.pub.getChainId();
      this.status.chainId = id;
      const native =
        id === 196
          ? { name: "OKB", symbol: "OKB", decimals: 18 }
          : { name: "Ether", symbol: "ETH", decimals: 18 };
      this.chain = defineChain({
        id,
        name: id === 196 ? "X Layer" : id === 84532 ? "Base Sepolia" : id === 31337 ? "Local (anvil)" : `chain ${id}`,
        nativeCurrency: native,
        rpcUrls: { default: { http: [this.cfg.rpcUrl] } },
      });
    }
    return this.chain;
  }

  /** Head block, chain time, account discovery and every account's view, in one pass. */
  private async snapshot() {
    const block = await this.pub.getBlock();
    await this.index.sync(block.number);
    const accounts = [...this.index.accounts];
    const views = new Map<Address, AccountSnapshot>();
    for (let i = 0; i < accounts.length; i += READ_CONCURRENCY) {
      const chunk = accounts.slice(i, i + READ_CONCURRENCY);
      const res = await Promise.all(
        chunk.map((a) =>
          this.pub.readContract({
            address: this.cfg.planManager,
            abi: planManagerAbi,
            functionName: "accountView",
            args: [a],
            blockNumber: block.number,
          }),
        ),
      );
      chunk.forEach((a, j) => views.set(a, res[j]));
    }
    const s = this.status;
    s.head = block.number;
    s.chainTime = Number(block.timestamp);
    s.accounts = accounts.length;
    s.withDebt = [...views.values()].filter(needsRiskCheck).length;
    const g = { address: this.cfg.guardRouter, abi: guardRouterAbi, blockNumber: block.number } as const;
    const [state, paused, balance] = await Promise.all([
      this.pub.readContract({ ...g, functionName: "marketState" }),
      this.pub.readContract({ ...g, functionName: "paused" }),
      this.pub.getBalance({ address: this.account.address }),
    ]);
    s.marketState = marketStateName[state] ?? String(state);
    s.breakerPaused = paused;
    s.balance = formatEther(balance);
    return { now: block.timestamp, views };
  }

  /** Runs executeTick for every due account. */
  async tickRound(): Promise<RoundResult> {
    const { now, views } = await this.snapshot();
    const out: RoundResult = { sent: 0, outcomes: [] };
    for (const [account, v] of views) {
      if (!isTickDue(v, now)) continue;
      const r = await this.send("executeTick", account, false);
      if (r.sent) out.sent++;
      out.outcomes.push(r.outcome);
    }
    this.status.lastTickRound = new Date().toISOString();
    return out;
  }

  /** Runs checkRisk for every account with debt, sending only when LeverageGuard orders a trim. */
  async riskRound(): Promise<RoundResult> {
    const { views } = await this.snapshot();
    const out: RoundResult = { sent: 0, outcomes: [] };
    for (const [account, v] of views) {
      if (!needsRiskCheck(v)) continue;
      const r = await this.send("checkRisk", account, true);
      if (r.sent) out.sent++;
      out.outcomes.push(r.outcome);
    }
    this.status.lastRiskRound = new Date().toISOString();
    return out;
  }

  /** Delay to the next risk sweep, from the SessionClock now and at the time the slow sweep would run. */
  async nextRiskDelay(): Promise<number> {
    const block = await this.pub.getBlock();
    const read = (ts: bigint) =>
      this.pub.readContract({
        address: this.cfg.guardRouter,
        abi: guardRouterAbi,
        functionName: "marketStateAt",
        args: [ts],
      });
    const [[now], [later]] = await Promise.all([
      read(block.timestamp),
      read(block.timestamp + BigInt(Math.ceil(this.cfg.riskIntervalMs / 1000))),
    ]);
    return riskDelayMs(now, later, this.cfg.riskIntervalMs, this.cfg.riskIntervalClosingMs);
  }

  /**
   * Simulates, then sends. For checkRisk, `onlyIfTrue` skips the send when the simulation returns false
   * (no trim ordered), so healthy positions cost no gas.
   */
  private send(fn: "executeTick" | "checkRisk", account: Address, onlyIfTrue: boolean) {
    const job = this.queue.then(() => this.sendNow(fn, account, onlyIfTrue));
    this.queue = job.catch(() => undefined);
    return job;
  }

  private async sendNow(
    fn: "executeTick" | "checkRisk",
    account: Address,
    onlyIfTrue: boolean,
  ): Promise<{ sent: boolean; outcome: string; tx?: Hash }> {
    const chain = await this.getChain();
    const s = this.status;
    let request;
    try {
      const sim = await this.pub.simulateContract({
        account: this.account,
        address: this.cfg.planManager,
        abi: planManagerAbi,
        functionName: fn,
        args: [account],
        chain,
      });
      if (onlyIfTrue && sim.result !== true) return { sent: false, outcome: "healthy" };
      request = sim.request;
    } catch (err) {
      const name = revertName(err);
      if (name && RACE_ERRORS.has(name)) {
        s.counts.raced++;
        return { sent: false, outcome: `raced: ${name}` };
      }
      s.counts.failed++;
      s.error(err);
      s.action({ chainTime: s.chainTime, kind: fn, account, outcome: `simulation failed: ${name ?? "unknown"}` });
      return { sent: false, outcome: `failed: ${name ?? "unknown"}` };
    }

    try {
      // 20% headroom: state can move between the estimate and inclusion (a trim that now needs a sale)
      const gas = await this.pub.estimateContractGas({ ...request, account: this.account });
      const tx = await this.wallet.writeContract({ ...request, account: this.account, chain, gas: (gas * 12n) / 10n });
      const receipt = await this.pub.waitForTransactionReceipt({ hash: tx });
      if (receipt.status !== "success") {
        s.counts.failed++;
        s.action({ chainTime: s.chainTime, kind: fn, account, outcome: "reverted", tx });
        return { sent: true, outcome: "reverted", tx };
      }
      const outcome = this.summarise(receipt.logs, account);
      s.action({ chainTime: s.chainTime, kind: fn, account, outcome, tx });
      console.log(`[${s.instance}] ${fn} ${account}: ${outcome} (${tx})`);
      if (fn === "checkRisk" && outcome.startsWith("trimmed")) await this.alert(account, tx, outcome);
      return { sent: true, outcome, tx };
    } catch (err) {
      const name = revertName(err);
      if (name && RACE_ERRORS.has(name)) {
        s.counts.raced++;
        return { sent: false, outcome: `raced: ${name}` };
      }
      s.counts.failed++;
      s.error(err);
      return { sent: false, outcome: "send failed" };
    }
  }

  /** Sends a TapeSend message to the trimmed account, if configured. Failures are recorded, never fatal. */
  private async alert(account: Address, tx: Hash, outcome: string): Promise<void> {
    const t = this.cfg.tapesend;
    if (!t) return;
    try {
      const payload = stringToHex(JSON.stringify({ app: "breakwater", kind: "trim", account, tx, text: `Breakwater ${outcome} before the market closes.` }));
      const { request } = await this.pub.simulateContract({
        account: this.account,
        address: t.hub,
        abi: tapesendAbi,
        functionName: "send",
        args: [t.processor, t.circuitId, pad(account), tx, payload],
        chain: await this.getChain(),
      });
      const hash = await this.wallet.writeContract({ ...request, account: this.account, chain: await this.getChain() });
      this.status.action({ chainTime: this.status.chainTime, kind: "checkRisk", account, outcome: "TapeSend alert sent", tx: hash });
    } catch (err) {
      this.status.error(err);
    }
  }

  private summarise(logs: Parameters<typeof parseEventLogs>[0]["logs"], account: Address): string {
    const events = parseEventLogs({ abi: planManagerAbi, logs }).filter(
      (e) => (e.args as { account?: Address }).account === account,
    );
    const parts: string[] = [];
    const usd = (v: bigint) => formatUnits(v, USDC_DECIMALS);
    for (const e of events) {
      switch (e.eventName) {
        case "TickExecuted":
          this.status.counts.ticks++;
          parts.push(`bought, spent ${usd(e.args.spent)} USDC incl. ${usd(e.args.fee)} fee`);
          break;
        case "TickSkipped":
          this.status.counts.skipped++;
          parts.push(`skipped: ${SkipReason[e.args.reason] ?? `reason ${e.args.reason}`}`);
          break;
        case "LegFailed":
          parts.push(`leg failed for ${e.args.token}`);
          break;
        case "Trimmed":
          this.status.counts.trims++;
          parts.push(
            `trimmed to ${TrimTarget[e.args.target]}: LTV ${e.args.ltvBefore}% → ${e.args.ltvAfter}%, ` +
              `${usd(e.args.repaidFromVault)} USDC repaid from vault`,
          );
          break;
        case "TrimIncomplete":
          parts.push("trim incomplete");
          break;
      }
    }
    return parts.join("; ") || "no events";
  }

  /** Starts both loops and the status server. Errors are recorded and never stop the loops. */
  start(): void {
    this.running = true;
    if (this.cfg.port > 0) this.status.serve(this.cfg.port, this.httpExtra);
    const loop = (name: string, run: () => Promise<number>) => {
      const tick = async () => {
        if (!this.running) return;
        let delay: number;
        try {
          delay = await run();
        } catch (err) {
          this.status.error(err);
          delay = this.cfg.riskIntervalClosingMs;
        }
        if (!this.running) return;
        const t = setTimeout(tick, delay);
        this.timers.push(t);
        if (name === "risk") this.status.nextRiskRound = new Date(Date.now() + delay).toISOString();
      };
      this.timers.push(setTimeout(tick, this.cfg.startDelayMs));
    };
    loop("tick", async () => {
      await this.tickRound();
      return this.cfg.tickPollMs;
    });
    loop("risk", async () => {
      await this.riskRound();
      return this.nextRiskDelay();
    });
  }

  stop(): void {
    this.running = false;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }
}

/** The custom error name of a contract revert, if the error carries one. */
export function revertName(err: unknown): string | undefined {
  if (!(err instanceof BaseError)) return undefined;
  const r = err.walk((e) => e instanceof ContractFunctionRevertedError);
  if (r instanceof ContractFunctionRevertedError) return r.data?.errorName ?? r.reason;
  return undefined;
}
