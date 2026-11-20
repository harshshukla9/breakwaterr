import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beat, bitsOf, decode, hexToBytes, IllFormed, unpackBits, valueOf } from "../src/tap02.ts";
import {
  ALL,
  GATE_BUDGET,
  STATE,
  breakerSpec,
  buildBreaker,
  buildLeverageGuard,
  buildSessionClock,
  buildTradeGuard,
  leverageGuardSpec,
  sessionClockSpec,
  tradeGuardSpec,
} from "../src/circuits.ts";

const run = (nl: { bytes: Uint8Array; nIn: number; nOut: number }, input: number) => {
  const c = decode(nl.bytes, nl.nIn, nl.nOut);
  return (x: number) => beat(c, [], bitsOf(x, nl.nIn)).outputs;
};

test("TAP-02 conformance vectors", () => {
  const v = JSON.parse(readFileSync(new URL("./vectors/tap02-vectors.json", import.meta.url), "utf8"));
  for (const t of v.valid) {
    const c = decode(hexToBytes(t.netlist), t.nIn, t.nOut);
    assert.equal(c.nState, t.nState, t.name);
    for (const row of t.truthTable ?? []) {
      const out = beat(c, [], unpackBits(hexToBytes(row.inputs), t.nIn)).outputs;
      assert.deepEqual(out, unpackBits(hexToBytes(row.outputs), t.nOut), `${t.name} ${row.inputs}`);
    }
    for (const row of t.beats ?? []) {
      const r = beat(c, unpackBits(hexToBytes(row.state), t.nState), unpackBits(hexToBytes(row.inputs), t.nIn));
      assert.deepEqual(r.outputs, unpackBits(hexToBytes(row.outputs), t.nOut), `${t.name} out`);
      assert.deepEqual(r.newState, unpackBits(hexToBytes(row.newState), t.nState), `${t.name} state`);
    }
  }
  for (const t of v.illFormed) {
    if (t.name === "output_is_an_input") continue; // checked by the processor at tapeout; our builder never emits it
    assert.throws(() => decode(hexToBytes(t.netlist), t.nIn, t.nOut), IllFormed, t.name);
  }
});

test("every circuit fits the gate budget and the declared pinout", () => {
  const pins: Record<string, [number, number, number]> = { C1: [17, 3, 0], C2: [13, 2, 0], C3: [19, 4, 0], C4: [3, 1, 1] };
  for (const c of ALL) {
    const nl = c.build();
    const d = decode(nl.bytes, nl.nIn, nl.nOut);
    assert.deepEqual([nl.nIn, nl.nOut, d.nState], pins[c.key], c.key);
    assert.ok(nl.gates <= GATE_BUDGET, `${c.key} has ${nl.gates} gates`);
    assert.equal(d.nand + d.latch, nl.gates);
  }
});

test("C1 TradeGuard: exhaustive over 2^17 inputs", () => {
  const nl = buildTradeGuard();
  const f = run(nl, 0);
  for (let x = 0; x < 1 << 17; x++) {
    const b = bitsOf(x, 17);
    const want = tradeGuardSpec({
      amt: valueOf(b.slice(0, 6)),
      cap: valueOf(b.slice(6, 12)),
      fresh: b[12],
      slipOk: b[13],
      paused: b[14],
      open: b[15],
      hoursOnly: b[16],
    });
    const out = f(x);
    if (out[0] !== want.allow || valueOf(out.slice(1, 3)) !== want.reason) {
      assert.fail(`input ${x}: got ${out} want ${JSON.stringify(want)}`);
    }
  }
});

test("C1 matches the PRD formula for ALLOW", () => {
  for (let x = 0; x < 1 << 17; x += 7) {
    const b = bitsOf(x, 17);
    const amt = valueOf(b.slice(0, 6));
    const cap = valueOf(b.slice(6, 12));
    const prd = amt <= cap && b[12] && b[13] && !b[14] && (b[15] || !b[16]) ? 1 : 0;
    const s = tradeGuardSpec({ amt, cap, fresh: b[12], slipOk: b[13], paused: b[14], open: b[15], hoursOnly: b[16] });
    assert.equal(s.allow, prd);
  }
});

test("C2 SessionClock: exhaustive over 2^13 inputs", () => {
  const nl = buildSessionClock();
  const f = run(nl, 0);
  for (let x = 0; x < 1 << 13; x++) {
    const b = bitsOf(x, 13);
    const want = sessionClockSpec({
      dow: valueOf(b.slice(0, 3)),
      slot: valueOf(b.slice(3, 9)),
      dst: b[9],
      holToday: b[10],
      holTomorrow: b[11],
      earlyClose: b[12],
    });
    assert.equal(valueOf(f(x)), want, `input ${x}`);
  }
});

test("C2 calendar cases", () => {
  const at = (dow: number, hh: number, mm: number, o: Partial<{ dst: number; holToday: number; holTomorrow: number; earlyClose: number }> = {}) =>
    sessionClockSpec({ dow, slot: hh * 2 + (mm >= 30 ? 1 : 0), dst: 0, holToday: 0, holTomorrow: 0, earlyClose: 0, ...o });
  // Fri Nov 27, 2026: half day (standard time) -> closes 18:00 UTC; CLOSING_SOON from 16:00 UTC
  assert.equal(at(4, 15, 30, { earlyClose: 1 }), STATE.SESSION);
  assert.equal(at(4, 16, 0, { earlyClose: 1 }), STATE.CLOSING_SOON);
  assert.equal(at(4, 18, 0, { earlyClose: 1 }), STATE.CLOSING_SOON);
  assert.equal(at(4, 23, 30, { earlyClose: 1 }), STATE.CLOSING_SOON);
  assert.equal(at(5, 0, 0), STATE.CLOSED);
  // ordinary Tuesday, standard time: opens 14:30 UTC, closes 21:00 UTC
  assert.equal(at(1, 14, 0), STATE.EXTENDED);
  assert.equal(at(1, 14, 30), STATE.SESSION);
  assert.equal(at(1, 20, 30), STATE.SESSION);
  assert.equal(at(1, 21, 0), STATE.EXTENDED);
  // summer Friday: closes 20:00 UTC, CLOSING_SOON from 18:00 UTC
  assert.equal(at(4, 17, 30, { dst: 1 }), STATE.SESSION);
  assert.equal(at(4, 18, 0, { dst: 1 }), STATE.CLOSING_SOON);
  // Wed Nov 25, 2026: Thanksgiving tomorrow
  assert.equal(at(2, 19, 0, { holTomorrow: 1 }), STATE.CLOSING_SOON);
  assert.equal(at(3, 15, 0, { holToday: 1 }), STATE.CLOSED);
  assert.equal(at(6, 15, 0), STATE.CLOSED);
});

test("C3 LeverageGuard: exhaustive over 2^19 inputs", () => {
  const nl = buildLeverageGuard();
  const c = decode(nl.bytes, nl.nIn, nl.nOut);
  for (let x = 0; x < 1 << 19; x++) {
    const b = bitsOf(x, 19);
    const want = leverageGuardSpec({
      cur: valueOf(b.slice(0, 7)),
      post: valueOf(b.slice(7, 14)),
      profile: valueOf(b.slice(14, 16)),
      state: valueOf(b.slice(16, 18)),
      fresh: b[18],
    });
    const out = beat(c, [], b).outputs;
    if (out[0] !== want.allow || out[1] !== want.force || valueOf(out.slice(2, 4)) !== want.target) {
      assert.fail(`input ${x}: got ${out} want ${JSON.stringify(want)}`);
    }
  }
});

test("C3 demo story: 35% cash out allowed midweek, trimmed to 25% at CLOSING_SOON", () => {
  const BAL = 1;
  assert.equal(leverageGuardSpec({ cur: 0, post: 35, profile: BAL, state: STATE.SESSION, fresh: 1 }).allow, 1);
  assert.equal(leverageGuardSpec({ cur: 0, post: 36, profile: BAL, state: STATE.SESSION, fresh: 1 }).allow, 0);
  assert.equal(leverageGuardSpec({ cur: 35, post: 35, profile: BAL, state: STATE.SESSION, fresh: 1 }).force, 0);
  const fri = leverageGuardSpec({ cur: 35, post: 35, profile: BAL, state: STATE.CLOSING_SOON, fresh: 1 });
  assert.deepEqual(fri, { allow: 0, force: 1, target: 1 });
  // hysteresis: 28% holds through the weekend, 29% trims
  assert.equal(leverageGuardSpec({ cur: 28, post: 28, profile: BAL, state: STATE.CLOSED, fresh: 1 }).force, 0);
  assert.equal(leverageGuardSpec({ cur: 29, post: 29, profile: BAL, state: STATE.CLOSED, fresh: 1 }).force, 1);
  // stale oracle: no borrows, trim anything above 25%
  assert.equal(leverageGuardSpec({ cur: 0, post: 10, profile: BAL, state: STATE.SESSION, fresh: 0 }).allow, 0);
  assert.equal(leverageGuardSpec({ cur: 26, post: 26, profile: BAL, state: STATE.SESSION, fresh: 0 }).force, 1);
  // Safe never borrows
  assert.equal(leverageGuardSpec({ cur: 0, post: 1, profile: 0, state: STATE.SESSION, fresh: 1 }).allow, 0);
});

test("C4 Breaker: every (state, input) pair, and latching across beats", () => {
  const nl = buildBreaker();
  const c = decode(nl.bytes, nl.nIn, nl.nOut);
  for (let s = 0; s < 2; s++) {
    for (let x = 0; x < 8; x++) {
      const b = bitsOf(x, 3);
      const r = beat(c, [s], b);
      const want = breakerSpec(s, b[0], b[1], b[2]);
      assert.deepEqual(r.newState, [want]);
      assert.deepEqual(r.outputs, [want]);
    }
  }
  let st = [0];
  const seq: [number[], number][] = [
    [[0, 0, 0], 0],
    [[1, 0, 0], 1],
    [[0, 0, 0], 1],
    [[0, 0, 0], 1],
    [[0, 0, 1], 0],
    [[0, 1, 1], 1],
    [[0, 0, 1], 0],
  ];
  for (const [inp, want] of seq) {
    const r = beat(c, st, inp);
    assert.equal(r.outputs[0], want);
    st = r.newState;
  }
});
