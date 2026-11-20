import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeDecision, field, usd } from "../../sdk/decode.ts";

// Same packing as Pins.pack: low bits first, little-endian bytes.
const pack = (v: number, bits: number) => {
  const n = Math.ceil(bits / 8);
  let h = "0x";
  for (let i = 0; i < n; i++) h += ((v >> (8 * i)) & 0xff).toString(16).padStart(2, "0");
  return h;
};

test("field reads little-endian bit ranges", () => {
  assert.equal(field("0x0102", 0, 8), 1);
  assert.equal(field("0x0102", 8, 8), 2);
  assert.equal(field("0x0102", 9, 1), 1);
  assert.equal(field("0x01", 8, 8), 0, "missing bytes read as 0");
});

test("TradeGuard decision", () => {
  // amt 5, cap 10, fresh, slipOk, not paused, open, not hours-only
  const inp = pack(5 | (10 << 6) | (1 << 12) | (1 << 13) | (1 << 15), 17);
  const d = decodeDecision(0, inp, "0x01");
  assert.equal(d.summary, "TradeGuard: allowed");
  assert.deepEqual(d.inputs, { amountBucketsOf10: 5, capBucketsOf10: 10, fresh: true, slippageOk: true, paused: false, marketOpen: true, hoursOnly: false });
  assert.equal(decodeDecision(0, inp, pack(1 << 1, 3)).summary, "TradeGuard: denied, over the per-tick cap");
});

test("SessionClock and LeverageGuard decisions", () => {
  // Wednesday (2), slot 39 = 19:30, holiday tomorrow
  const c = decodeDecision(1, pack(2 | (39 << 3) | (1 << 11), 13), pack(2, 2));
  assert.equal(c.summary, "SessionClock: CLOSING_SOON");
  assert.equal(c.inputs.day, "Wed");
  assert.equal(c.inputs.utc, "19:30");
  assert.equal(c.inputs.holidayTomorrow, true);
  const l = decodeDecision(2, pack(35 | (35 << 7) | (1 << 14) | (2 << 16) | (1 << 18), 19), pack(0b0110, 4));
  assert.equal(l.summary, "LeverageGuard: FORCE_DELEVER to 25%");
  assert.equal(l.inputs.profile, "Balanced");
  assert.equal(decodeDecision(3, "0x01", "0x01").summary, "Breaker: tripped");
});

test("usd formatting", () => {
  assert.equal(usd(50_125_000n), "$50.13");
  assert.equal(usd(1_000_000_000n), "$1,000.00");
  assert.equal(usd(0n), "$0.00");
  assert.equal(usd(-1_500_000n), "-$1.50");
});
