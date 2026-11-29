"use client";

import Link from "next/link";
import { formatUnits } from "viem";
import { PROFILES } from "@sdk/decode.ts";
import { priceToUsd } from "@sdk/position.ts";
import { Activity } from "@/components/Activity";
import { AssetSymbol } from "@/components/AssetSymbol";
import { Faucet } from "@/components/Faucet";
import { GuardRules } from "@/components/GuardRules";
import { MarketInsights } from "@/components/MarketInsights";
import LandingPage from "@/components/landing/LandingPage";
import { Onboard } from "@/components/Onboard";
import { Bar } from "@/components/ui";
import { isMockStack } from "@/lib/config";
import { useAccountData, useChainNow, useMarket, useMeta } from "@/lib/data";
import { duration, usd, when } from "@/lib/format";
import { useSafeUntil } from "@/lib/safe";
import { useWallet } from "@/lib/wallet";

const CADENCE: Record<number, string> = { 86400: "every day", 604800: "every week", 1209600: "every two weeks" };

const PROFILE_BLURB: Record<number, string> = {
  0: "Buys only — never borrows against your stocks",
  1: "You can cash out up to 35% LTV on weekdays; weekends trim to 25%",
  2: "Can borrow to buy more (up to 1.3×) while the market is open",
};

export default function Dashboard() {
  const w = useWallet();
  const { meta, error } = useMeta();
  const market = useMarket(meta).data;
  const now = useChainNow();
  const acct = useAccountData(w.address, meta);
  const v = acct.data?.view;
  const safe = useSafeUntil(now, v?.ltvPct, v?.config.profile);

  if (!w.address) return <LandingPage />;
  if (error) {
    return (
      <div className="notice bad">
        We couldn&apos;t reach the chain right now. Check your connection and try again.
        <div className="small" style={{ marginTop: 6, opacity: 0.85 }}>
          {error}
        </div>
      </div>
    );
  }
  if (!meta || !acct.data || !v) return <p className="dashboard-muted">Loading your portfolio…</p>;
  if (v.config.expiry === 0n) return <Onboard meta={meta} data={acct.data} now={now} onDone={acct.refresh} />;

  const holdings = meta.assets.map((a) => {
    const bal = acct.data!.balances[a.address.toLowerCase()] ?? 0n;
    const px = market?.prices[a.address.toLowerCase()] ?? 0;
    return { ...a, bal, value: Number(formatUnits(bal, a.decimals)) * px };
  });
  const collateralUsd = Number(formatUnits(v.collateralValue, meta.usdcDecimals));
  const stocksUsd = holdings.reduce((s, h) => s + h.value, 0) + collateralUsd;
  const plan = v.plan;
  const expired = now !== undefined && Number(v.config.expiry) <= now;
  const liqUsd = v.liquidationPrice > 0n ? priceToUsd(v.liquidationPrice, meta.collateralDecimals, meta.usdcDecimals) : 0;
  const heldSymbols = holdings.filter((h) => h.bal > 0n).map((h) => h.symbol);
  const profileName = PROFILES[v.config.profile] ?? "Custom";

  return (
    <div className="stack">
      <div className="dashboard-page-heading">
        <div>
          <h1>Your portfolio</h1>
          <p className="dashboard-muted">
            Idle cash earns yield. Autopilot buys on your schedule. Guards check every move before it runs.
          </p>
        </div>
      </div>

      {isMockStack && <Faucet onDone={acct.refresh} />}
      {isMockStack && (
        <div className="notice warn">
          You&apos;re on the <strong>Base Sepolia demo</strong>. Tokens, vault yield, and prices are simulated so you can try the full
          flow safely — nothing here is real money or real stocks.
        </div>
      )}

      <div className="grid g4">
        <div className="dashboard-card stat">
          <div className="k">
            <AssetSymbol symbol="USDC" size={18} /> in vault
          </div>
          <div className="v">{usd(v.vaultAssets, meta.usdcDecimals)}</div>
          <div className="s">
            {isMockStack
              ? "Sitting in the demo vault until your next buy"
              : "Earning Morpho USDC yield until your next buy"}
          </div>
        </div>
        <div className="dashboard-card stat">
          <div className="k">xStocks you hold</div>
          <div className="v">{`$${stocksUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })}`}</div>
          <div className="s" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 6 }}>
            {heldSymbols.length
              ? heldSymbols.map((s) => <AssetSymbol key={s} symbol={s} size={18} showUnderlying />)
              : "No shares yet — create a plan to start buying"}
          </div>
        </div>
        <div className="dashboard-card stat">
          <div className="k">
            <AssetSymbol symbol="USDC" size={18} /> borrowed
          </div>
          <div className="v">{usd(v.debt, meta.usdcDecimals)}</div>
          <div className="s">
            {v.debt > 0n
              ? `${v.ltvPct}% of collateral value (loan-to-value)`
              : "None — you can cash out without selling if your profile allows"}
          </div>
        </div>
        <div className="dashboard-card stat">
          <div className="k">Risk profile</div>
          <div className="v">{profileName}</div>
          <div className="s">
            {expired
              ? "Keeper access expired — renew limits to keep autopilot running"
              : `Autopilot allowed until ${when(v.config.expiry)}`}
          </div>
        </div>
      </div>

      <div className="grid g2">
        <div className="dashboard-card stack">
          <div className="row between">
            <div>
              <h2 style={{ margin: 0 }}>Autopilot plan</h2>
              <p className="dashboard-muted small" style={{ margin: "4px 0 0" }}>
                How often Breakwater buys xStocks for you
              </p>
            </div>
            <Link href="/plan/">{plan.n > 0 ? "Edit plan" : "Create a plan"}</Link>
          </div>
          {plan.n === 0 ? (
            <p className="mut">
              No buy plan yet. Choose up to three xStocks, how much USDC per buy, and a cadence (daily or weekly). The keeper
              pulls from your vault cash and only buys when the circuits approve.
            </p>
          ) : (
            <>
              <p>
                Buys <strong>{usd(plan.amount, meta.usdcDecimals)}</strong>{" "}
                {CADENCE[plan.period] ?? `every ${plan.period / 86400} days`} into
              </p>
              <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
                {Array.from({ length: plan.n }, (_, i) => {
                  const a = meta.assets.find((x) => x.address.toLowerCase() === plan.tokens[i].toLowerCase());
                  const sym = a?.symbol ?? plan.tokens[i].slice(0, 8);
                  return (
                    <span key={sym} className="row" style={{ gap: 6 }}>
                      <AssetSymbol symbol={sym} size={20} showUnderlying />
                      <span className="mut small">({plan.weights[i] / 100}%)</span>
                    </span>
                  );
                })}
                {plan.hoursOnly ? <span className="mut small">Market hours only</span> : null}
              </div>
              <p className="mut">
                {!plan.active
                  ? "Plan is paused — resume it when you want buys to continue."
                  : now !== undefined && Number(plan.nextTick) <= now
                    ? "A buy is due now. The keeper usually runs it within about a minute."
                    : `Next buy ${when(plan.nextTick)}${now ? ` (in ${duration(Number(plan.nextTick) - now)})` : ""}.`}{" "}
                Completed {plan.ticks.toString()} {plan.ticks === 1n ? "buy" : "buys"} so far.
              </p>
              {v.vaultAssets < plan.amount && (
                <div className="notice warn">
                  Vault cash is below one buy amount. Deposit more USDC or the next scheduled buy will be skipped.
                </div>
              )}
            </>
          )}
          {holdings.some((h) => h.bal > 0n) && (
            <>
              <p className="small mut" style={{ marginBottom: 0 }}>
                Current holdings
              </p>
              <table>
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th className="num">Shares</th>
                    <th className="num">Est. value</th>
                  </tr>
                </thead>
                <tbody>
                  {holdings
                    .filter((h) => h.bal > 0n)
                    .map((h) => (
                      <tr key={h.address}>
                        <td>
                          <AssetSymbol symbol={h.symbol} showUnderlying />
                        </td>
                        <td className="num">
                          {Number(formatUnits(h.bal, h.decimals)).toLocaleString("en-US", { maximumFractionDigits: 4 })}
                        </td>
                        <td className="num">${h.value.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                      </tr>
                    ))}
                  {v.collateral > 0n && (
                    <tr>
                      <td>
                        <AssetSymbol symbol={meta.collateral?.symbol ?? "Collateral"} showUnderlying />
                        <span className="small mut" style={{ marginLeft: 8 }}>
                          supplied to Morpho
                        </span>
                      </td>
                      <td className="num">
                        {Number(formatUnits(v.collateral, meta.collateralDecimals)).toLocaleString("en-US", {
                          maximumFractionDigits: 4,
                        })}
                      </td>
                      <td className="num">${collateralUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </>
          )}
        </div>

        <div className="dashboard-card stack">
          <div className="row between">
            <div>
              <h2 style={{ margin: 0 }}>Borrowing &amp; guard</h2>
              <p className="dashboard-muted small" style={{ margin: "4px 0 0" }}>
                Cash out against stocks without selling — circuits cap risk
              </p>
            </div>
            <Link href="/borrow/">Cash out</Link>
          </div>
          <p className="small mut" style={{ marginTop: 0 }}>
            <strong>{profileName}:</strong> {PROFILE_BLURB[v.config.profile] ?? "Custom risk limits apply."}
          </p>
          {v.debt === 0n ? (
            <p className="mut">
              {v.config.profile === 0
                ? "You haven’t borrowed anything. Safe mode never opens a loan — switch profile if you want to cash out later."
                : "No open loan. When you need liquidity, Cash out borrows USDC against your xStocks so you don’t have to sell."}
            </p>
          ) : (
            <>
              <div className="row between">
                <span>
                  Loan-to-value <strong>{v.ltvPct}%</strong>
                </span>
                <span className="mut small">Liquidation starts at {(Number(meta.market.lltv) / 1e16).toFixed(1)}%</span>
              </div>
              <Bar value={v.ltvPct} max={Number(meta.market.lltv) / 1e16} mark={safe?.weekendNow ? 25 : 35} />
              <p>
                {safe?.changeAt && !safe.weekendNow && (
                  <>
                    <strong>Within Safe limits until {when(safe.changeAt)}</strong>
                    {now ? ` (in ${duration(safe.changeAt - now)}). ` : ". "}
                  </>
                )}
                {safe?.weekendNow && safe.changeAt && (
                  <strong>Weekend risk caps are on until {when(safe.changeAt)}. </strong>
                )}
                <span className="mut">{safe?.text}</span>
              </p>
              <p className="small mut">
                Estimated liquidation around{" "}
                {liqUsd.toLocaleString("en-US", { style: "currency", currency: "USD" })} per{" "}
                {meta.collateral?.symbol ?? "share"} — if price falls that far, Morpho can seize collateral.
              </p>
            </>
          )}
          <details>
            <summary className="small">How the guard decides (plain English)</summary>
            <GuardRules meta={meta} compact />
          </details>
        </div>
      </div>

      <MarketInsights assets={meta.assets} />

      <div className="dashboard-card">
        <h2 style={{ marginBottom: 4 }}>Activity</h2>
        <p className="dashboard-muted small" style={{ marginTop: 0, marginBottom: 12 }}>
          Buys, trims, and every guard decision — so you can see why something ran or was blocked.
        </p>
        <Activity address={w.address} />
      </div>
    </div>
  );
}
