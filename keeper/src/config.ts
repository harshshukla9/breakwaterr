import { readFileSync } from "node:fs";
import { getAddress, isHex, type Address, type Hex } from "viem";

export interface KeeperConfig {
  rpcUrl: string;
  privateKey: Hex;
  planManager: Address;
  guardRouter: Address;
  /** First block to scan for accounts (the PlanManager deploy block). */
  startBlock: bigint;
  /** Max blocks per eth_getLogs request; halved automatically when the RPC refuses a range. */
  logWindow: bigint;
  /** How often to look for due ticks. */
  tickPollMs: number;
  /** checkRisk cadence outside CLOSING_SOON (PRD flow E: every 5 minutes). */
  riskIntervalMs: number;
  /** checkRisk cadence in, or just before, CLOSING_SOON (every minute). */
  riskIntervalClosingMs: number;
  /** Status page port; 0 disables the server. */
  port: number;
  /** Label shown on the status page, to tell the two instances apart. */
  instance: string;
  /** Delay before the first round, so two instances don't fire in lockstep. */
  startDelayMs: number;
  /** Activity-feed API port (GET /activity, /stats); 0 runs no indexer in this process. */
  indexerPort: number;
  /** JSON snapshot of the index, so restarts resume instead of rescanning. */
  indexerFile?: string;
  indexerPollMs: number;
  /**
   * Optional TapeSend alert after each trim (NTF-1): the hub, and the circuit (processor + token id) whose
   * container sends it. The keeper key must be allowed to send for that container.
   */
  tapesend?: { hub: Address; processor: Address; circuitId: bigint };
}

type Env = Record<string, string | undefined>;

function req(env: Env, key: string): string {
  const v = env[key];
  if (!v) throw new Error(`missing env ${key}`);
  return v;
}

/**
 * Reads the keeper's settings from the environment. Contract addresses come from PLAN_MANAGER and
 * GUARD_ROUTER, or from a deployment file (DEPLOYMENT=../deployments/local.json) written by the deploy scripts.
 */
export function loadConfig(env: Env = process.env): KeeperConfig {
  let dep: Record<string, unknown> = {};
  if (env.DEPLOYMENT) dep = JSON.parse(readFileSync(env.DEPLOYMENT, "utf8"));
  const pk = req(env, "KEEPER_KEY");
  if (!isHex(pk) || pk.length !== 66) throw new Error("KEEPER_KEY must be a 0x-prefixed 32-byte hex key");
  const addr = (key: string, depKey: string): Address => {
    const v = env[key] ?? (dep[depKey] as string | undefined);
    if (!v) throw new Error(`missing env ${key} (or ${depKey} in DEPLOYMENT)`);
    return getAddress(v);
  };
  const num = (key: string, dflt: number) => (env[key] ? Number(env[key]) : dflt);
  return {
    rpcUrl: env.RPC_URL ?? "http://127.0.0.1:8545",
    privateKey: pk,
    planManager: addr("PLAN_MANAGER", "planManager"),
    guardRouter: addr("GUARD_ROUTER", "guardRouter"),
    startBlock: BigInt(env.START_BLOCK ?? String(dep.startBlock ?? 0)),
    logWindow: BigInt(env.LOG_WINDOW ?? "2000"),
    tickPollMs: num("TICK_POLL_MS", 30_000),
    riskIntervalMs: num("RISK_INTERVAL_MS", 5 * 60_000),
    riskIntervalClosingMs: num("RISK_INTERVAL_CLOSING_MS", 60_000),
    port: num("PORT", 8080),
    instance: env.INSTANCE ?? "keeper-1",
    startDelayMs: num("START_DELAY_MS", 0),
    indexerPort: num("INDEXER_PORT", 0),
    indexerFile: env.INDEXER_FILE,
    indexerPollMs: num("INDEXER_POLL_MS", 15_000),
    tapesend: env.TAPESEND_HUB
      ? {
          hub: getAddress(env.TAPESEND_HUB),
          processor: getAddress(req(env, "TAPESEND_PROCESSOR")),
          circuitId: BigInt(req(env, "TAPESEND_CIRCUIT")),
        }
      : undefined,
  };
}
