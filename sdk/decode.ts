// Shared, dependency-free meaning of Breakwater's on-chain values: circuit metadata, the plain-language
// guard rules shown in the app (UI-1), and decoders for GuardRouter Decision events. Bit layouts mirror
// contracts/src/libraries/Pins.sol and circuits/src/circuits.ts.

export const MARKET_STATES = ["SESSION", "EXTENDED", "CLOSING_SOON", "CLOSED"] as const;
export const MARKET_STATE_TEXT = [
  "US market open",
  "Outside regular hours",
  "Closing soon before a weekend or holiday",
  "Market closed",
] as const;
export const PROFILES = ["Safe", "Balanced", "Boost"] as const;

export const SKIP_REASONS: Record<number, string> = {
  0: "ok",
  1: "over the per-tick cap",
  2: "oracle stale or price worse than allowed slippage",
  3: "breaker paused or market closed",
  4: "not enough cash in the vault",
};

export const TRIM_TARGETS: Record<number, string> = { 0: "none", 1: "25%", 2: "15%", 3: "repay all" };

export interface CircuitInfo {
  index: number;
  label: string; // C1..C4
  name: string;
  kind: "eval" | "step";
  /** Plain-language rule, as shown next to the circuit ID before a plan is confirmed. */
  rule: string;
}

export const CIRCUITS: CircuitInfo[] = [
  {
    index: 0,
    label: "C1",
    name: "TradeGuard",
    kind: "eval",
    rule:
      "A scheduled buy goes ahead only if it is within your per-tick cap, the price feed is fresh, the DEX quote is " +
      "within 0.5% of the oracle, and the breaker is not tripped. Plans set to market hours also wait for the open.",
  },
  {
    index: 1,
    label: "C2",
    name: "SessionClock",
    kind: "eval",
    rule:
      "Reads the US market state from the chain clock and the NYSE calendar: open, outside hours, closing soon " +
      "(the 2 hours before a close that is followed by a weekend or holiday) and closed.",
  },
  {
    index: 2,
    label: "C3",
    name: "LeverageGuard",
    kind: "eval",
    rule:
      "Balanced may borrow up to 35% LTV on weekdays and 25% from closing soon until the next open; Boost 23% and " +
      "15%. Above the cap plus 3 points, above 40% at any time, or above 25% while the price feed is stale, it " +
      "orders a trim back to the target.",
  },
  {
    index: 3,
    label: "C4",
    name: "Breaker",
    kind: "step",
    rule:
      "Latches a pause on new buys and borrows if the DEX and oracle disagree by more than 5% or the guardian " +
      "pulls it. Withdrawals and repayments are never paused.",
  },
];

export const EXIT_RULE =
  "Withdraw, repay and close-all never pass through the guard. They work even if the circuits, the keeper or " +
  "this app are down.";

/** Bits [from, from + n) of a little-endian packed vector given as 0x-hex. Missing bytes read as 0. */
export function field(hex: string, from: number, n: number): number {
  const bytes = hex.startsWith("0x") ? hex.slice(2) : hex;
  let r = 0;
  for (let i = 0; i < n; i++) {
    const k = from + i;
    const byteIndex = Math.floor(k / 8);
    if (byteIndex * 2 >= bytes.length) continue;
    const byte = parseInt(bytes.slice(byteIndex * 2, byteIndex * 2 + 2), 16);
    if ((byte >> k % 8) & 1) r |= 1 << i;
  }
  return r;
}

const yes = (v: number) => v === 1;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export interface DecodedDecision {
  circuit: CircuitInfo;
  inputs: Record<string, number | boolean | string>;
  outputs: Record<string, number | boolean | string>;
  /** One line for an activity feed, e.g. "TradeGuard: allowed" or "LeverageGuard: trim to 25%". */
  summary: string;
}

export function decodeDecision(circuit: number, inputs: string, outputs: string): DecodedDecision {
  const c = CIRCUITS[circuit];
  if (!c) throw new Error(`unknown circuit ${circuit}`);
  switch (circuit) {
    case 0: {
      const allow = yes(field(outputs, 0, 1));
      const reason = field(outputs, 1, 2);
      return {
        circuit: c,
        inputs: {
          amountBucketsOf10: field(inputs, 0, 6),
          capBucketsOf10: field(inputs, 6, 6),
          fresh: yes(field(inputs, 12, 1)),
          slippageOk: yes(field(inputs, 13, 1)),
          paused: yes(field(inputs, 14, 1)),
          marketOpen: yes(field(inputs, 15, 1)),
          hoursOnly: yes(field(inputs, 16, 1)),
        },
        outputs: { allow, reason },
        summary: allow ? "TradeGuard: allowed" : `TradeGuard: denied, ${SKIP_REASONS[reason] ?? `reason ${reason}`}`,
      };
    }
    case 1: {
      const state = field(outputs, 0, 2);
      const slot = field(inputs, 3, 6);
      return {
        circuit: c,
        inputs: {
          day: DAYS[field(inputs, 0, 3)] ?? "invalid",
          utc: `${String(Math.floor(slot / 2)).padStart(2, "0")}:${slot % 2 ? "30" : "00"}`,
          usDst: yes(field(inputs, 9, 1)),
          holidayToday: yes(field(inputs, 10, 1)),
          holidayTomorrow: yes(field(inputs, 11, 1)),
          earlyClose: yes(field(inputs, 12, 1)),
        },
        outputs: { state: MARKET_STATES[state] },
        summary: `SessionClock: ${MARKET_STATES[state]}`,
      };
    }
    case 2: {
      const allow = yes(field(outputs, 0, 1));
      const force = yes(field(outputs, 1, 1));
      const target = field(outputs, 2, 2);
      return {
        circuit: c,
        inputs: {
          currentLtv: field(inputs, 0, 7),
          postLtv: field(inputs, 7, 7),
          profile: PROFILES[field(inputs, 14, 2)] ?? "reserved",
          state: MARKET_STATES[field(inputs, 16, 2)],
          fresh: yes(field(inputs, 18, 1)),
        },
        outputs: { allowBorrow: allow, forceDelever: force, target: TRIM_TARGETS[target] },
        summary: force
          ? `LeverageGuard: FORCE_DELEVER to ${TRIM_TARGETS[target]}`
          : `LeverageGuard: ${allow ? "borrow allowed" : "no new borrowing"}`,
      };
    }
    default: {
      const tripped = yes(field(outputs, 0, 1));
      return {
        circuit: c,
        inputs: {
          deviation: yes(field(inputs, 0, 1)),
          guardian: yes(field(inputs, 1, 1)),
          reset: yes(field(inputs, 2, 1)),
        },
        outputs: { paused: tripped },
        summary: `Breaker: ${tripped ? "tripped" : "clear"}`,
      };
    }
  }
}

/** USDC base units (6 decimals) as a short dollar string. */
export function usd(v: bigint, decimals = 6): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const unit = 10n ** BigInt(decimals);
  const cents = (a * 100n + unit / 2n) / unit;
  const s = `$${(cents / 100n).toLocaleString("en-US")}.${String(cents % 100n).padStart(2, "0")}`;
  return neg ? `-${s}` : s;
}
