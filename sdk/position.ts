// Position math exactly as PlanManager computes it, so the app's previews (LTV, liquidation price, safe-until)
// match the contract (UI-3). Prices are Morpho oracle units: loan units per collateral unit, scaled by 1e36.

export const BPS = 10_000n;
export const ORIGINATION_FEE_BPS = 20n; // PlanManager.ORIGINATION_FEE_BPS
export const DCA_FEE_BPS = 25n; // PlanManager.DCA_FEE_BPS
export const HARD_CAP = 40; // LeverageGuard: force a trim above 40% in any state
export const HYSTERESIS = 3; // LeverageGuard: force only above cap + 3

/** LeverageGuard borrow caps by profile (0 Safe, 1 Balanced, 2 Boost): weekday, weekend (CLOSING_SOON / CLOSED). */
export const CAPS: Record<number, { weekday: number; weekend: number; trimTo: number }> = {
  0: { weekday: 0, weekend: 0, trimTo: 0 },
  1: { weekday: 35, weekend: 25, trimTo: 25 },
  2: { weekday: 23, weekend: 15, trimTo: 15 },
};

const ceilDiv = (a: bigint, b: bigint) => (a === 0n ? 0n : (a - 1n) / b + 1n);

/** PlanManager._ltvPct: whole percent rounded up, saturating at 127. */
export function ltvPct(debt: bigint, value: bigint): number {
  if (debt === 0n) return 0;
  if (value === 0n) return 127;
  const p = ceilDiv(debt * 100n, value);
  return p > 127n ? 127 : Number(p);
}

export const collateralValue = (collateral: bigint, oraclePrice: bigint) => (collateral * oraclePrice) / 10n ** 36n;

/** Oracle price (1e36-scaled) at which Morpho can liquidate: debt = collateral * price * lltv. */
export function liquidationPrice(debt: bigint, collateral: bigint, lltv: bigint): bigint {
  if (debt === 0n || collateral === 0n) return 0n;
  return ceilDiv(debt * 10n ** 36n, (collateral * lltv) / 10n ** 18n);
}

/** A 1e36-scaled oracle price as USD per whole collateral token. */
export function priceToUsd(price: bigint, collateralDecimals: number, loanDecimals: number): number {
  const scaled = (price * 10n ** BigInt(collateralDecimals)) / 10n ** 36n; // loan units per whole token
  return Number(scaled) / 10 ** loanDecimals;
}

export interface CashOutPreview {
  fee: bigint;
  debtAfter: bigint;
  collateralAfter: bigint;
  valueAfter: bigint;
  ltvBefore: number;
  ltvAfter: number;
  liquidationPrice: bigint;
  /** Fall in the collateral price, in percent, that would make the position liquidatable. */
  dropToLiquidation: number;
}

export function previewCashOut(p: {
  debt: bigint;
  collateral: bigint;
  oraclePrice: bigint;
  lltv: bigint;
  addCollateral: bigint;
  borrow: bigint;
}): CashOutPreview {
  const valueBefore = collateralValue(p.collateral + p.addCollateral, p.oraclePrice);
  const fee = (p.borrow * ORIGINATION_FEE_BPS) / BPS;
  const debtAfter = p.debt + p.borrow + fee;
  const collateralAfter = p.collateral + p.addCollateral;
  const liq = liquidationPrice(debtAfter, collateralAfter, p.lltv);
  const drop = liq === 0n || p.oraclePrice === 0n ? 100 : Math.max(0, (1 - Number((liq * 1_000_000n) / p.oraclePrice) / 1_000_000) * 100);
  return {
    fee,
    debtAfter,
    collateralAfter,
    valueAfter: valueBefore,
    ltvBefore: ltvPct(p.debt, valueBefore),
    ltvAfter: ltvPct(debtAfter, valueBefore),
    liquidationPrice: liq,
    dropToLiquidation: drop,
  };
}

/** Whether LeverageGuard would order a trim at this LTV (fresh oracle). */
export function wouldTrim(ltv: number, profile: number, weekend: boolean): boolean {
  const c = CAPS[profile] ?? CAPS[0];
  const cap = weekend ? c.weekend : c.weekday;
  return ltv > cap + HYSTERESIS || ltv > HARD_CAP;
}

/** Largest borrow (fee included) that keeps the post-action LTV at or under `cap` percent. */
export function maxBorrow(debt: bigint, value: bigint, cap: number): bigint {
  // ltvPct rounds up, so require debtAfter * 100 <= cap * value
  const room = (value * BigInt(cap)) / 100n - debt;
  if (room <= 0n) return 0n;
  return (room * BPS) / (BPS + ORIGINATION_FEE_BPS);
}

export const MAX_SLIPPAGE_BPS = 50n; // PlanManager.MAX_SLIPPAGE_BPS

/**
 * PlanManager.boost as the guard sees it: the new collateral is valued at the guaranteed minimum (oracle price
 * less max slippage), so the previewed LTV is the worst case LeverageGuard checks.
 */
export function previewBoost(p: { debt: bigint; collateral: bigint; oraclePrice: bigint; amount: bigint }) {
  const fee = (p.amount * ORIGINATION_FEE_BPS) / BPS;
  const value = collateralValue(p.collateral, p.oraclePrice);
  const added = (p.amount * (BPS - MAX_SLIPPAGE_BPS)) / BPS; // USDC value of minOut
  const debtAfter = p.debt + p.amount + fee;
  const valueAfter = value + added;
  const equity = valueAfter > debtAfter ? valueAfter - debtAfter : 0n;
  return {
    fee,
    debtAfter,
    valueAfter,
    ltvBefore: ltvPct(p.debt, value),
    ltvAfter: ltvPct(debtAfter, valueAfter),
    /** Exposure as value / equity, e.g. 1.3 for 1.3x. */
    exposure: equity === 0n ? Infinity : Number((valueAfter * 1000n) / equity) / 1000,
  };
}
