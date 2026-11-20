// Pure rules for what the keeper should do. All times are chain time (block.timestamp, seconds), so the
// keeper behaves the same on a time-warped fork as on mainnet.

export const MarketState = { SESSION: 0, EXTENDED: 1, CLOSING_SOON: 2, CLOSED: 3 } as const;
export {
  MARKET_STATES as marketStateName,
  SKIP_REASONS as SkipReason,
  TRIM_TARGETS as TrimTarget,
} from "../../sdk/decode.ts";

/** The subset of PlanManager.accountView the keeper reads. */
export interface AccountSnapshot {
  debt: bigint;
  plan: { n: number; active: boolean; nextTick: bigint };
  config: { expiry: bigint };
}

/** executeTick would not revert with NoPlan, NotDue or SessionExpired. */
export function isTickDue(v: AccountSnapshot, now: bigint): boolean {
  return v.plan.active && v.plan.n > 0 && v.plan.nextTick <= now && v.config.expiry > now;
}

/** checkRisk only does anything for accounts with debt. */
export function needsRiskCheck(v: AccountSnapshot): boolean {
  return v.debt > 0n;
}

/**
 * Delay until the next checkRisk sweep. Fast cadence while CLOSING_SOON, and also when the market will be
 * CLOSING_SOON by the time the slow sweep would run, so the first pre-weekend trim is never up to 5 minutes late.
 */
export function riskDelayMs(
  stateNow: number,
  stateAtNextSlow: number,
  slowMs: number,
  fastMs: number,
): number {
  const closing = stateNow === MarketState.CLOSING_SOON || stateAtNextSlow === MarketState.CLOSING_SOON;
  return closing ? fastMs : slowMs;
}
