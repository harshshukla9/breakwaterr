"use client";

import Link from "next/link";
import { useState } from "react";
import { formatUnits } from "viem";
import { guardRouterAbi, planManagerAbi } from "@sdk/abi.ts";
import { CAPS, maxBorrow, previewCashOut, priceToUsd, wouldTrim } from "@sdk/position.ts";
import { nextWhere, weekendCaps } from "@sdk/market.ts";
import { safeParse } from "@/components/Onboard";
import { BoostCard } from "@/components/BoostCard";
import { Bar, TxStatus } from "@/components/ui";
import { publicClient } from "@/lib/chain";
import { cfg } from "@/lib/config";
import { dayFlags, useAccountData, useChainNow, useMarket, useMeta, usePoll } from "@/lib/data";
import { duration, usd, when } from "@/lib/format";
import { useTx } from "@/lib/tx";
import { useWallet } from "@/lib/wallet";

export default function BorrowPage() {
  const w = useWallet();
  const { meta } = useMeta();
  const market = useMarket(meta).data;
  const now = useChainNow();
  const acct = useAccountData(w.address, meta);
  const v = acct.data?.view;
  const [add, setAdd] = useState("");
  const [borrow, setBorrow] = useState("");
  const { tx, run, busy } = useTx(() => {
    setAdd("");
    setBorrow("");
    acct.refresh();
  });

  const nextWeekend = usePoll(now !== undefined ? () => nextWhere(now, dayFlags, weekendCaps) : undefined, [now === undefined ? 0 : Math.floor(now / 600)], 60_000).data;

  const collToken = meta?.market.collateralToken.toLowerCase();
  const walletColl: bigint = (collToken ? acct.data?.balances[collToken] : undefined) ?? 0n;
  const addUnits = meta ? (add ? safeParse(add, meta.collateralDecimals) : 0n) : undefined;
  const borrowUnits = meta ? (borrow ? safeParse(borrow, meta.usdcDecimals) : 0n) : undefined;

  const p =
    meta && v && market && addUnits !== undefined && borrowUnits !== undefined
      ? previewCashOut({ debt: v.debt, collateral: v.collateral, oraclePrice: market.oraclePrice, lltv: meta.market.lltv, addCollateral: addUnits, borrow: borrowUnits })
      : undefined;

  // LeverageGuard's own answer for these numbers, in the current market state
  const guard = usePoll(
    p && v && (borrowUnits ?? 0n) > 0n
      ? () =>
          publicClient.readContract({
            address: cfg.guardRouter,
            abi: guardRouterAbi,
            functionName: "previewLeverage",
            args: [p.ltvBefore, p.ltvAfter, v.config.profile, true],
          })
      : undefined,
    [p?.ltvBefore, p?.ltvAfter, v?.config.profile],
    10_000,
  ).data;

  if (!w.address) return <p className="mut">Connect a wallet to cash out.</p>;
  if (!meta || !v || !market) return <p className="mut">Loading…</p>;
  if (v.config.expiry === 0n)
    return (
      <p>
        Set up your account first on the <Link href="/">dashboard</Link>.
      </p>
    );
  if (v.config.profile === 0)
    return (
      <div className="card">
        <h2>Cash out</h2>
        <p className="mut">
          Your profile is Safe, which never borrows. Switch to Balanced under keeper limits on the <Link href="/plan/">plan page</Link>.
        </p>
      </div>
    );

  const sym = meta.collateral?.symbol ?? "collateral";
  const caps = CAPS[v.config.profile];
  const weekendNow = market.state >= 2;
  const capNow = weekendNow ? caps.weekend : caps.weekday;
  const lltvPct = Number(meta.market.lltv) / 1e16;
  const pxUsd = priceToUsd(market.oraclePrice, meta.collateralDecimals, meta.usdcDecimals);
  const most = p ? maxBorrow(v.debt, p.valueAfter, capNow) : 0n;
  const allowed = guard ? guard[0] : undefined;
  const trimLater = p && p.ltvAfter > 0 && !weekendNow && wouldTrim(p.ltvAfter, v.config.profile, true);

  return (
    <div className="grid g2">
      {v.config.profile === 2 && acct.data && <BoostCard meta={meta} market={market} data={acct.data} onDone={acct.refresh} />}
      <div className="card stack">
        <h2>Borrow USDC without selling</h2>
        <p className="mut">
          Supply {sym} as collateral on Morpho and borrow USDC to your wallet. LeverageGuard allows up to {caps.weekday}% LTV on weekdays and{" "}
          {caps.weekend}% from the evening before a weekend or holiday. A 0.20% fee applies to each borrow.
        </p>
        <div className="field">
          <label htmlFor="add">Add {sym} as collateral</label>
          <input id="add" inputMode="decimal" placeholder="0" value={add} onChange={(e) => setAdd(e.target.value)} />
          <div className="small mut">
            Wallet: {Number(formatUnits(walletColl, meta.collateralDecimals)).toLocaleString("en-US", { maximumFractionDigits: 4 })} {sym} ·{" "}
            <button className="ghost small" onClick={() => setAdd(formatUnits(walletColl, meta.collateralDecimals))}>
              use all
            </button>{" "}
            · supplied already: {Number(formatUnits(v.collateral, meta.collateralDecimals)).toLocaleString("en-US", { maximumFractionDigits: 4 })}
          </div>
        </div>
        <div className="field">
          <label htmlFor="b">Borrow (USDC)</label>
          <input id="b" inputMode="decimal" placeholder="0" value={borrow} onChange={(e) => setBorrow(e.target.value)} />
          <div className="small mut">
            Most allowed now: {usd(most, meta.usdcDecimals)} ·{" "}
            <button className="ghost small" onClick={() => setBorrow(formatUnits(most, meta.usdcDecimals))} disabled={most === 0n}>
              use max
            </button>
          </div>
        </div>
        {addUnits !== undefined && addUnits > walletColl && <div className="notice warn">That is more {sym} than your wallet holds.</div>}
        {allowed === false && <div className="notice bad">LeverageGuard would deny this: {p?.ltvAfter}% is over the {capNow}% cap for the current market state.</div>}
        {market.paused && <div className="notice bad">The breaker is tripped, so new borrowing is paused. Repaying still works.</div>}
        <button
          disabled={
            busy || !p || addUnits === undefined || borrowUnits === undefined || (addUnits === 0n && borrowUnits === 0n) || addUnits > walletColl || allowed === false
          }
          onClick={() =>
            run(borrowUnits ? `Borrowing ${usd(borrowUnits, meta.usdcDecimals)}` : `Supplying ${sym}`, () =>
              w.wallet!.writeContract({
                account: w.wallet!.account!,
                chain: w.wallet!.chain,
                address: cfg.planManager,
                abi: planManagerAbi,
                functionName: "cashOut",
                args: [addUnits!, borrowUnits!],
              }),
            )
          }
        >
          Cash out
        </button>
        <TxStatus tx={tx} />
      </div>

      <div className="card stack">
        <h2>After this</h2>
        {p ? (
          <>
            <div className="row between">
              <span>
                LTV {p.ltvBefore}% → <strong>{p.ltvAfter}%</strong>
              </span>
              <span className="small mut">
                cap {capNow}% · liquidation {lltvPct.toFixed(1)}%
              </span>
            </div>
            <Bar value={p.ltvAfter} max={lltvPct} mark={capNow} />
            <table>
              <tbody>
                <tr>
                  <th>Debt</th>
                  <td className="num">
                    {usd(p.debtAfter, meta.usdcDecimals)}
                    {p.fee > 0n && <div className="small mut">incl. {usd(p.fee, meta.usdcDecimals)} fee</div>}
                  </td>
                </tr>
                <tr>
                  <th>Collateral</th>
                  <td className="num">
                    {Number(formatUnits(p.collateralAfter, meta.collateralDecimals)).toLocaleString("en-US", { maximumFractionDigits: 4 })} {sym} ·{" "}
                    {usd(p.valueAfter, meta.usdcDecimals)}
                  </td>
                </tr>
                <tr>
                  <th>Price now</th>
                  <td className="num">{pxUsd.toLocaleString("en-US", { style: "currency", currency: "USD" })}</td>
                </tr>
                <tr>
                  <th>Liquidation price</th>
                  <td className="num">
                    {p.liquidationPrice > 0n
                      ? priceToUsd(p.liquidationPrice, meta.collateralDecimals, meta.usdcDecimals).toLocaleString("en-US", { style: "currency", currency: "USD" })
                      : "–"}
                    {p.liquidationPrice > 0n && <div className="small mut">a {p.dropToLiquidation.toFixed(1)}% fall</div>}
                  </td>
                </tr>
                <tr>
                  <th>Safe until</th>
                  <td>
                    {p.ltvAfter === 0
                      ? "No debt."
                      : weekendNow
                        ? `Weekend caps apply now (${caps.weekend}%).`
                        : nextWeekend
                          ? (
                            <>
                              <strong>{when(nextWeekend.ts)}</strong> {now !== undefined && <span className="mut">(in {duration(nextWeekend.ts - now)})</span>}
                              <div className="small mut">
                                {trimLater
                                  ? `Then SessionClock reads CLOSING_SOON and LeverageGuard trims to ${caps.trimTo}% LTV, repaying from vault cash first.`
                                  : "Under the weekend cap too, so no trim is planned."}
                              </div>
                            </>
                          )
                          : "…"}
                  </td>
                </tr>
              </tbody>
            </table>
          </>
        ) : (
          <p className="mut">Enter amounts to see the result.</p>
        )}
        <p className="small mut">
          Why trim before weekends: tokenized stocks can open Monday well below Friday&apos;s close. At 25% LTV a position survives a fall of
          about {(100 - (25 / lltvPct) * 100).toFixed(0)}%; at 35%, about {(100 - (35 / lltvPct) * 100).toFixed(0)}%.
        </p>
      </div>
    </div>
  );
}
