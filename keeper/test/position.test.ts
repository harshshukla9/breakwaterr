import { test } from "node:test";
import assert from "node:assert/strict";
import { ltvPct, maxBorrow, previewCashOut, priceToUsd, wouldTrim } from "../../sdk/position.ts";

const price200 = 200n * 10n ** 8n * 10n ** 16n; // $200 per 1e18 NVDAx unit, in 6-decimal USDC (as DeployLocal)
const LLTV = 625n * 10n ** 15n;

test("cash out preview matches the contract's numbers", () => {
  // the test_cashOut_upToBalancedCap case: $690 against 10 NVDAx at $200
  const p = previewCashOut({ debt: 0n, collateral: 0n, oraclePrice: price200, lltv: LLTV, addCollateral: 10n * 10n ** 18n, borrow: 690_000_000n });
  assert.equal(p.fee, 1_380_000n);
  assert.equal(p.valueAfter, 2_000_000_000n);
  assert.equal(p.ltvAfter, 35, "691.38 / 2000 = 34.57% rounds up to 35");
  assert.equal(priceToUsd(p.liquidationPrice, 18, 6).toFixed(2), "110.62");
  assert.ok(Math.abs(p.dropToLiquidation - 44.69) < 0.01, `drop ${p.dropToLiquidation}`);
});

test("ltv rounding and saturation", () => {
  assert.equal(ltvPct(0n, 0n), 0);
  assert.equal(ltvPct(1n, 0n), 127);
  assert.equal(ltvPct(25n, 100n), 25);
  assert.equal(ltvPct(2501n, 10000n), 26);
});

test("trim rule and max borrow", () => {
  assert.equal(wouldTrim(35, 1, false), false);
  assert.equal(wouldTrim(39, 1, false), true);
  assert.equal(wouldTrim(28, 1, true), false);
  assert.equal(wouldTrim(29, 1, true), true);
  assert.equal(wouldTrim(10, 0, false), true, "Safe profile: any debt is trimmed");
  const m = maxBorrow(0n, 2_000_000_000n, 35);
  const p = previewCashOut({ debt: 0n, collateral: 10n * 10n ** 18n, oraclePrice: price200, lltv: LLTV, addCollateral: 0n, borrow: m });
  assert.ok(p.ltvAfter <= 35);
  assert.equal(maxBorrow(800_000_000n, 2_000_000_000n, 35), 0n);
});

test("boost preview matches the contract test case", async () => {
  const { previewBoost } = await import("../../sdk/position.ts");
  const b = previewBoost({ debt: 0n, collateral: 10n * 10n ** 18n, oraclePrice: price200, amount: 460_000_000n });
  assert.equal(b.fee, 920_000n);
  assert.equal(b.ltvAfter, 19, "the guard's worst-case LTV for test_boost_buysCollateralWithBorrowedUsdc");
  assert.ok(b.exposure > 1.2 && b.exposure < 1.3, `exposure ${b.exposure}`);
});
