/**
 * Breakwater guard circuits C1 to C4. Every threshold is hardwired in the gates.
 *
 * Pinouts must match contracts/src/libraries/Pins.sol. Input i is bit (i % 8) of byte (i / 8).
 * Multi-bit fields are little-endian. Output fields are listed in output order.
 */
import { Builder, type Netlist, type Sig } from "./builder.ts";

// ---------------------------------------------------------------------------------------------
// Shared constants (also mirrored in Pins.sol)
// ---------------------------------------------------------------------------------------------

export const STATE = { SESSION: 0, EXTENDED: 1, CLOSING_SOON: 2, CLOSED: 3 } as const;
export const PROFILE = { SAFE: 0, BALANCED: 1, BOOST: 2 } as const;
export const REASON = { OK: 0, OVER_CAP: 1, ORACLE: 2, PAUSED_OR_CLOSED: 3 } as const;
export const TARGET = { NONE: 0, TRIM_25: 1, TRIM_15: 2, REPAY_ALL: 3 } as const;

/** LTV caps in % by profile, [open (SESSION/EXTENDED), closing (CLOSING_SOON/CLOSED)] */
export const CAPS: Record<number, [number, number]> = {
  [PROFILE.SAFE]: [0, 0],
  [PROFILE.BALANCED]: [35, 25],
  [PROFILE.BOOST]: [23, 15],
  3: [0, 0], // reserved profile value: treated as Safe
};
export const HYSTERESIS = 3;
export const HARD_CAP = 40;
export const STALE_CAP = 25;

// ---------------------------------------------------------------------------------------------
// C1 TradeGuard (combinational). 17 inputs, 3 outputs.
// in[0..5] amt, in[6..11] cap, in[12] fresh, in[13] slip_ok, in[14] paused, in[15] open,
// in[16] hours_only. out[0] ALLOW, out[1..2] REASON.
// ---------------------------------------------------------------------------------------------

export interface TradeIn {
  amt: number;
  cap: number;
  fresh: number;
  slipOk: number;
  paused: number;
  open: number;
  hoursOnly: number;
}

export function tradeGuardSpec(x: TradeIn): { allow: number; reason: number } {
  const closedOut = x.paused || (x.hoursOnly && !x.open);
  const oracleBad = !x.fresh || !x.slipOk;
  const overCap = x.amt > x.cap;
  const reason = closedOut ? REASON.PAUSED_OR_CLOSED : oracleBad ? REASON.ORACLE : overCap ? REASON.OVER_CAP : REASON.OK;
  return { allow: reason === REASON.OK ? 1 : 0, reason };
}

export function buildTradeGuard(): Netlist {
  const b = new Builder(17);
  const amt = b.bus(0, 6);
  const cap = b.bus(6, 6);
  const [fresh, slipOk, paused, open, hoursOnly] = [12, 13, 14, 15, 16].map((i) => b.input(i));
  const closedOut = b.or(paused, b.and(hoursOnly, b.not(open)));
  const oracleOk = b.and(fresh, slipOk);
  const capOk = b.leBus(amt, cap);
  // REASON (priority: paused/closed > oracle > cap):
  //   bit1 = closedOut | !oracleOk
  //   bit0 = closedOut | (oracleOk & !capOk)
  const notOracle = b.not(oracleOk);
  const r1 = b.or(closedOut, notOracle);
  const r0 = b.or(closedOut, b.and(oracleOk, b.not(capOk)));
  const allow = b.and(b.not(r1), capOk);
  return b.build("TradeGuard", [allow, r0, r1]);
}

// ---------------------------------------------------------------------------------------------
// C2 SessionClock (combinational). 13 inputs, 2 outputs.
// in[0..2] dow (0 = Mon, UTC), in[3..8] slot (30-min slot of the UTC day), in[9] dst,
// in[10] hol_today, in[11] hol_tomorrow, in[12] early_close. out[0..1] STATE.
//
// SESSION      NYSE regular hours: 13:30-20:00 UTC (dst) / 14:30-21:00 UTC (standard);
//              early close at 13:00 ET = 17:00 / 18:00 UTC.
// CLOSING_SOON from 2 hours (4 slots) before a close that is followed by a weekend or a holiday
//              until the end of that UTC day, so the evening after a Friday close never reopens
//              weekday borrowing caps.
// CLOSED       Saturday, Sunday, hol_today, or an out-of-range dow/slot (fail closed).
// EXTENDED     every other weekday slot (24/5 feeds still price the stock).
// ---------------------------------------------------------------------------------------------

export interface ClockIn {
  dow: number;
  slot: number;
  dst: number;
  holToday: number;
  holTomorrow: number;
  earlyClose: number;
}

export function sessionWindow(dst: number, earlyClose: number): { open: number; close: number } {
  const open = dst ? 27 : 29;
  const close = earlyClose ? (dst ? 34 : 36) : dst ? 40 : 42;
  return { open, close };
}

export function sessionClockSpec(x: ClockIn): number {
  if (x.dow >= 5 || x.holToday || x.slot >= 48) return STATE.CLOSED;
  const { open, close } = sessionWindow(x.dst, x.earlyClose);
  const beforeBreak = x.dow === 4 || x.holTomorrow;
  if (beforeBreak && x.slot >= close - 4) return STATE.CLOSING_SOON;
  if (x.slot >= open && x.slot < close) return STATE.SESSION;
  return STATE.EXTENDED;
}

export function buildSessionClock(): Netlist {
  const b = new Builder(13);
  const dow = b.bus(0, 3);
  const slot = b.bus(3, 6);
  const [dst, holToday, holTomorrow, early] = [9, 10, 11, 12].map((i) => b.input(i));

  const closed = b.orAll([b.geConst(dow, 5), holToday, b.geConst(slot, 48)]);
  const beforeBreak = b.or(b.eqConst(dow, 4), holTomorrow);

  // slot >= close - 4, close picked by (dst, early)
  const geSel = (kDstEarly: number, kStdEarly: number, kDst: number, kStd: number) =>
    b.mux(early, b.mux(dst, b.geConst(slot, kDstEarly), b.geConst(slot, kStdEarly)), b.mux(dst, b.geConst(slot, kDst), b.geConst(slot, kStd)));
  const nearClose = geSel(30, 32, 36, 38);
  const afterClose = geSel(34, 36, 40, 42);
  const afterOpen = b.mux(dst, b.geConst(slot, 27), b.geConst(slot, 29));

  const closing = b.and(b.not(closed), b.and(beforeBreak, nearClose));
  const session = b.andAll([b.not(closed), b.not(closing), afterOpen, b.not(afterClose)]);
  // STATE: SESSION 00, EXTENDED 01, CLOSING_SOON 10, CLOSED 11
  const s1 = b.or(closed, closing);
  const s0 = b.or(closed, b.andAll([b.not(closing), b.not(session)]));
  return b.build("SessionClock", [s0, s1]);
}

// ---------------------------------------------------------------------------------------------
// C3 LeverageGuard (combinational). 19 inputs, 4 outputs.
// in[0..6] cur_ltv (%), in[7..13] post_ltv (%), in[14..15] profile, in[16..17] state, in[18] fresh.
// out[0] ALLOW_BORROW, out[1] FORCE_DELEVER, out[2..3] TARGET.
//
// ALLOW_BORROW = fresh AND profile in {Balanced, Boost} AND post_ltv <= cap(profile, state)
// FORCE        = cur > cap + 3  OR  cur > 40  OR  (NOT fresh AND cur > 25)
// TARGET       = none unless FORCE; Balanced -> trim to 25%, Boost -> trim to 15%, else repay fully
// ---------------------------------------------------------------------------------------------

export interface LeverageIn {
  cur: number;
  post: number;
  profile: number;
  state: number;
  fresh: number;
}

export function leverageGuardSpec(x: LeverageIn): { allow: number; force: number; target: number } {
  const closingOrClosed = x.state >= STATE.CLOSING_SOON ? 1 : 0;
  const cap = CAPS[x.profile][closingOrClosed];
  const borrower = x.profile === PROFILE.BALANCED || x.profile === PROFILE.BOOST;
  const allow = x.fresh && borrower && x.post <= cap ? 1 : 0;
  const force = x.cur > cap + HYSTERESIS || x.cur > HARD_CAP || (!x.fresh && x.cur > STALE_CAP) ? 1 : 0;
  const target = !force
    ? TARGET.NONE
    : x.profile === PROFILE.BALANCED
      ? TARGET.TRIM_25
      : x.profile === PROFILE.BOOST
        ? TARGET.TRIM_15
        : TARGET.REPAY_ALL;
  return { allow, force, target };
}

export function buildLeverageGuard(): Netlist {
  const b = new Builder(19);
  const cur = b.bus(0, 7);
  const post = b.bus(7, 7);
  const [p0, p1] = b.bus(14, 2);
  const closing = b.input(17); // state bit 1: CLOSING_SOON or CLOSED
  const fresh = b.input(18);

  const balanced = b.and(p0, b.not(p1));
  const boost = b.and(p1, b.not(p0));
  const borrower = b.xor(p0, p1);

  const pick = (bal: [number, number], bst: [number, number], f: (k: number) => Sig): Sig =>
    b.or(b.and(balanced, b.mux(closing, f(bal[1]), f(bal[0]))), b.and(boost, b.mux(closing, f(bst[1]), f(bst[0]))));

  const postOk = pick(CAPS[1], CAPS[2], (k) => b.leConst(post, k));
  const allow = b.andAll([fresh, borrower, postOk]);

  // cur > cap + h, where Safe/reserved have cap 0
  const overCapBorrower = pick(
    [CAPS[1][0] + HYSTERESIS, CAPS[1][1] + HYSTERESIS],
    [CAPS[2][0] + HYSTERESIS, CAPS[2][1] + HYSTERESIS],
    (k) => b.gtConst(cur, k),
  );
  const overCapSafe = b.and(b.not(borrower), b.gtConst(cur, HYSTERESIS));
  const force = b.orAll([overCapBorrower, overCapSafe, b.gtConst(cur, HARD_CAP), b.and(b.not(fresh), b.gtConst(cur, STALE_CAP))]);

  // TARGET bits: 01 Balanced, 10 Boost, 11 otherwise (only when force)
  const t0 = b.and(force, b.not(boost));
  const t1 = b.and(force, b.not(balanced));
  return b.build("LeverageGuard", [allow, force, t0, t1]);
}

// ---------------------------------------------------------------------------------------------
// C4 Breaker (sequential, 1 LATCH). 3 inputs, 1 output.
// in[0] trip_dev, in[1] trip_guardian, in[2] reset. out[0] PAUSED.
// next = trip_dev OR trip_guardian OR (state AND NOT reset). A trip in the same beat as a reset wins.
// PAUSED is the new state, so a trip blocks the very action that observed it.
// The 1-hour reset cooldown is enforced by GuardRouter, which owns the reset pin.
// ---------------------------------------------------------------------------------------------

export function breakerSpec(state: number, tripDev: number, tripGuardian: number, reset: number): number {
  return tripDev || tripGuardian || (state && !reset) ? 1 : 0;
}

export function buildBreaker(): Netlist {
  const b = new Builder(3);
  const [dev, guardian, reset] = b.bus(0, 3);
  const q = b.latch();
  const next = b.orAll([dev, guardian, b.and(q, b.not(reset))]);
  b.setD(q, next);
  return b.build("Breaker", [next]);
}

export const ALL = [
  { key: "C1", build: buildTradeGuard, sequential: false },
  { key: "C2", build: buildSessionClock, sequential: false },
  { key: "C3", build: buildLeverageGuard, sequential: false },
  { key: "C4", build: buildBreaker, sequential: true },
] as const;

export const GATE_BUDGET = 150;
