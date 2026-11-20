import type { Address, PublicClient } from "viem";
import { planManagerAbi } from "../../sdk/abi.ts";

/** Events that put an account on the keeper's list. Accounts are never dropped: one view call each is cheap. */
const DISCOVERY = new Set(["Configured", "PlanSet", "CashedOut"]);

/**
 * Finds Breakwater accounts from PlanManager events with windowed eth_getLogs. The window halves when the
 * RPC rejects a range and grows back after successes, so it adapts to whatever limit the provider enforces.
 */
export class AccountIndex {
  readonly accounts = new Set<Address>();
  private cursor: bigint;
  private window: bigint;
  private readonly maxWindow: bigint;
  private readonly client: PublicClient;
  private readonly planManager: Address;

  constructor(client: PublicClient, planManager: Address, startBlock: bigint, window: bigint) {
    this.client = client;
    this.planManager = planManager;
    this.cursor = startBlock;
    this.window = window;
    this.maxWindow = window;
  }

  get syncedTo(): bigint {
    return this.cursor - 1n;
  }

  /** Scans up to `head` (inclusive). Returns the accounts first seen in this call. */
  async sync(head: bigint): Promise<Address[]> {
    const found: Address[] = [];
    while (this.cursor <= head) {
      const to = this.cursor + this.window - 1n < head ? this.cursor + this.window - 1n : head;
      let logs;
      try {
        logs = await this.client.getContractEvents({
          address: this.planManager,
          abi: planManagerAbi,
          fromBlock: this.cursor,
          toBlock: to,
          strict: true,
        });
      } catch (err) {
        if (this.window === 1n) throw err;
        this.window = this.window / 2n;
        continue;
      }
      for (const log of logs) {
        if (!DISCOVERY.has(log.eventName)) continue;
        const account = (log.args as { account?: Address }).account;
        if (account && !this.accounts.has(account)) {
          this.accounts.add(account);
          found.push(account);
        }
      }
      this.cursor = to + 1n;
      if (this.window < this.maxWindow) this.window = this.window * 2n > this.maxWindow ? this.maxWindow : this.window * 2n;
    }
    return found;
  }
}
