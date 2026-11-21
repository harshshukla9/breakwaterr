"use client";

import { useState } from "react";
import { planManagerAbi } from "@sdk/abi.ts";
import { previewBoost } from "@sdk/position.ts";
import { safeParse } from "./Onboard";
import { TxStatus } from "./ui";
import { cfg } from "@/lib/config";
import type { AccountData, Market, Meta } from "@/lib/data";
import { usd } from "@/lib/format";
import { useTx } from "@/lib/tx";
import { useWallet } from "@/lib/wallet";

/** BRW-2: borrow to buy more of the collateral xStock, up to 1.3x exposure, only while the market is open. */
export function BoostCard({ meta, market, data, onDone }: { meta: Meta; market: Market; data: AccountData; onDone: () => void }) {
  const w = useWallet();
  const [amount, setAmount] = useState("");
  const { tx, run, busy } = useTx(() => {
    setAmount("");
    onDone();
  });
  const v = data.view;
  const units = amount ? safeParse(amount, meta.usdcDecimals) : undefined;
  const p = units ? previewBoost({ debt: v.debt, collateral: v.collateral, oraclePrice: market.oraclePrice, amount: units }) : undefined;
  const open = market.state <= 1;
  const sym = meta.collateral?.symbol ?? "collateral";
  const problem = !open
    ? "Boost runs only while the market is open: TradeGuard refuses it from closing soon until Monday."
    : market.paused
      ? "The breaker is tripped."
      : v.collateral === 0n
        ? `Supply some ${sym} as collateral first (below), then boost.`
        : units && units > v.config.maxPerTick
          ? `Over your per-buy cap of ${usd(v.config.maxPerTick, meta.usdcDecimals)}.`
          : p && p.ltvAfter > 23
            ? `${p.ltvAfter}% is over the 23% Boost cap (1.3x exposure).`
            : undefined;

  return (
    <div className="card stack">
      <h2>Boost</h2>
      <p className="mut">
        Borrow USDC to buy more {sym} and add it to your collateral, in one transaction. TradeGuard checks the purchase and
        LeverageGuard caps the result at 23% LTV, 1.3x exposure. Before weekends it is trimmed back to 15%.
      </p>
      <div className="field">
        <label htmlFor="boost">Borrow to buy (USDC)</label>
        <input id="boost" inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      {p && (
        <p className="small">
          LTV {p.ltvBefore}% → <strong>{p.ltvAfter}%</strong> · exposure <strong>{p.exposure.toFixed(2)}x</strong> · fee{" "}
          {usd(p.fee, meta.usdcDecimals)}
        </p>
      )}
      {problem && units ? <div className="notice warn">{problem}</div> : null}
      <button
        disabled={busy || !units || !!problem}
        onClick={() =>
          run(`Boosting with ${usd(units!, meta.usdcDecimals)}`, () =>
            w.wallet!.writeContract({
              account: w.wallet!.account!,
              chain: w.wallet!.chain,
              address: cfg.planManager,
              abi: planManagerAbi,
              functionName: "boost",
              args: [units!],
            }),
          )
        }
      >
        Boost
      </button>
      <TxStatus tx={tx} />
    </div>
  );
}
