import { test } from "node:test";
import assert from "node:assert/strict";
import { isTickDue, MarketState, needsRiskCheck, riskDelayMs, type AccountSnapshot } from "../src/schedule.ts";

const snap = (o: { active?: boolean; n?: number; nextTick?: bigint; expiry?: bigint; debt?: bigint } = {}): AccountSnapshot => ({
  debt: o.debt ?? 0n,
  plan: { active: o.active ?? true, n: o.n ?? 2, nextTick: o.nextTick ?? 100n },
  config: { expiry: o.expiry ?? 1_000n },
});

test("tick is due exactly when executeTick would not revert", () => {
  assert.equal(isTickDue(snap(), 100n), true, "due at nextTick");
  assert.equal(isTickDue(snap(), 99n), false, "NotDue before nextTick");
  assert.equal(isTickDue(snap({ active: false }), 200n), false, "paused plan");
  assert.equal(isTickDue(snap({ n: 0 }), 200n), false, "no plan");
  assert.equal(isTickDue(snap({ expiry: 200n }), 200n), false, "SessionExpired at expiry");
  assert.equal(isTickDue(snap({ expiry: 201n }), 200n), true);
});

test("risk checks only for accounts with debt", () => {
  assert.equal(needsRiskCheck(snap()), false);
  assert.equal(needsRiskCheck(snap({ debt: 1n })), true);
});

test("risk cadence is fast in CLOSING_SOON and just before it", () => {
  const { SESSION, EXTENDED, CLOSING_SOON, CLOSED } = MarketState;
  assert.equal(riskDelayMs(SESSION, SESSION, 300_000, 60_000), 300_000);
  assert.equal(riskDelayMs(SESSION, CLOSING_SOON, 300_000, 60_000), 60_000, "entering CLOSING_SOON");
  assert.equal(riskDelayMs(CLOSING_SOON, CLOSING_SOON, 300_000, 60_000), 60_000);
  assert.equal(riskDelayMs(CLOSING_SOON, CLOSED, 300_000, 60_000), 60_000, "last minutes before midnight");
  assert.equal(riskDelayMs(CLOSED, CLOSED, 300_000, 60_000), 300_000);
  assert.equal(riskDelayMs(EXTENDED, SESSION, 300_000, 60_000), 300_000);
});
