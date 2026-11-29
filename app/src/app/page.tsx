"use client";

import Link from "next/link";
import { formatUnits } from "viem";
import { PROFILES } from "@sdk/decode.ts";
import { priceToUsd } from "@sdk/position.ts";
import { Activity } from "@/components/Activity";
import { Faucet } from "@/components/Faucet";
import { GuardRules } from "@/components/GuardRules";
import LandingPage from "@/components/landing/LandingPage";
import { Onboard } from "@/components/Onboard";
import { Bar } from "@/components/ui";
import { isMockStack } from "@/lib/config";
import { useAccountData, useChainNow, useMarket, useMeta } from "@/lib/data";
import { duration, usd, when } from "@/lib/format";
import { useSafeUntil } from "@/lib/safe";
import { useWallet } from "@/lib/wallet";

const CADENCE: Record<number, string> = { 86400: "daily", 604800: "weekly", 1209600: "every two weeks" };

export default function Dashboard() {
  const w = useWallet();
  const { meta, error } = useMeta();
  const market = useMarket(meta).data;
  const now = useChainNow();
  const acct = useAccountData(w.address, meta);
  const v = acct.data?.view;
  const safe = useSafeUntil(now, v?.ltvPct, v?.config.profile);

  if (!w.address) return <LandingPage />;
  if (error) return <div className="notice bad">Cannot reach the chain: {error}</div>;
  if (!meta || !acct.data || !v) return <p className="dashboard-muted">Loading your account…</p>;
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

  return (
    <div className="stack">
      <div className="dashboard-page-heading">
        <div>
          <h1>Overview</h1>
          <p className="dashboard-muted">Positions, autopilot, and guard state</p>
        </div>
      </div>
      {isMockStack && <Faucet onDone={acct.refresh} />}
      {isMockStack && (
        <div className="notice warn">
          Base Sepolia demo: mock USDC / xStocks / Morpho / DEX and a MockProcessor running the real C1–C4 netlists. Not real yield
          or stocks.
        </div>
      )}
      <div className="grid g4">
        <div className="dashboard-card stat">
          <div className="k">Cash earning yield</div>
          <div className="v">{usd(v.vaultAssets, meta.usdcDecimals)}</div>
          <div className="s">{isMockStack ? "In the demo USDC vault" : "In the Morpho USDC vault"}</div>
        </div>
        <div className="dashboard-card stat">
          <div className="k">Stocks</div>
          <div className="v">{`$${stocksUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })}`}</div>
          <div className="s">{holdings.filter((h) => h.bal > 0n).map((h) => h.symbol).join(", ") || "None yet"}</div>
        </div>
        <div className="dashboard-card stat">
          <div className="k">Borrowed</div>
          <div className="v">{usd(v.debt, meta.usdcDecimals)}</div>
          <div className="s">{v.debt > 0n ? `${v.ltvPct}% LTV` : "Nothing borrowed"}</div>
        </div>
        <div className="dashboard-card stat">
          <div className="k">Profile</div>
          <div className="v">{PROFILES[v.config.profile]}</div>
          <div className="s">{expired ? "Keeper access expired" : `Keeper limits until ${when(v.config.expiry)}`}</div>
        </div>
      </div>

      <div className="grid g2">
        <div className="dashboard-card stack">
          <div className="row between">
            <h2 style={{ margin: 0 }}>Autopilot</h2>
            <Link href="/plan/">{plan.n > 0 ? "Edit plan" : "Create a plan"}</Link>
          </div>
          {plan.n === 0 ? (
            <p className="mut">No plan yet. Pick up to three xStocks and a cadence; the keeper does the rest.</p>
          ) : (
            <>
              <p>
                <strong>{usd(plan.amount, meta.usdcDecimals)}</strong> {CADENCE[plan.period] ?? `every ${plan.period / 86400} days`} into{" "}
                {Array.from({ length: plan.n }, (_, i) => {
                  const a = meta.assets.find((x) => x.address.toLowerCase() === plan.tokens[i].toLowerCase());
                  return `${a?.symbol ?? plan.tokens[i].slice(0, 8)} ${plan.weights[i] / 100}%`;
                }).join(" / ")}
                {plan.hoursOnly ? ", market hours only" : ""}
              </p>
              <p className="mut">
                {!plan.active
                  ? "Paused."
                  : now !== undefined && Number(plan.nextTick) <= now
                    ? "Next buy is due now; the keeper runs it within a minute."
                    : `Next buy ${when(plan.nextTick)}${now ? ` (in ${duration(Number(plan.nextTick) - now)})` : ""}.`}{" "}
                {plan.ticks.toString()} {plan.ticks === 1n ? "buy" : "buys"} so far.
              </p>
              {v.vaultAssets < plan.amount && <div className="notice warn">Vault cash is below one buy. Deposit more or the next buy is skipped.</div>}
            </>
          )}
          {holdings.some((h) => h.bal > 0n) && (
            <table>
              <thead>
                <tr>
                  <th>Holding</th>
                  <th className="num">Shares</th>
                  <th className="num">Value</th>
                </tr>
              </thead>
              <tbody>
                {holdings
                  .filter((h) => h.bal > 0n)
                  .map((h) => (
                    <tr key={h.address}>
                      <td>{h.symbol}</td>
                      <td className="num">{Number(formatUnits(h.bal, h.decimals)).toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
                      <td className="num">${h.value.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                    </tr>
                  ))}
                {v.collateral > 0n && (
                  <tr>
                    <td>{meta.collateral?.symbol ?? "Collateral"} (supplied)</td>
                    <td className="num">{Number(formatUnits(v.collateral, meta.collateralDecimals)).toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
                    <td className="num">${collateralUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        <div className="dashboard-card stack">
          <div className="row between">
            <h2 style={{ margin: 0 }}>Guard</h2>
            <Link href="/borrow/">Cash out</Link>
          </div>
          {v.debt === 0n ? (
            <p className="mut">
              Nothing borrowed. {v.config.profile === 0 ? "Your Safe profile never borrows." : "You can borrow USDC against your xStocks without selling."}
            </p>
          ) : (
            <>
              <div className="row between">
                <span>
                  LTV <strong>{v.ltvPct}%</strong>
                </span>
                <span className="mut small">liquidation at {(Number(meta.market.lltv) / 1e16).toFixed(1)}%</span>
              </div>
              <Bar value={v.ltvPct} max={Number(meta.market.lltv) / 1e16} mark={safe?.weekendNow ? 25 : 35} />
              <p>
                {safe?.changeAt && !safe.weekendNow && (
                  <>
                    <strong>Safe until {when(safe.changeAt)}</strong>
                    {now ? ` (in ${duration(safe.changeAt - now)}). ` : ". "}
                  </>
                )}
                {safe?.weekendNow && safe.changeAt && <strong>Weekend caps until {when(safe.changeAt)}. </strong>}
                <span className="mut">{safe?.text}</span>
              </p>
              <p className="small mut">
                Liquidation price {liqUsd.toLocaleString("en-US", { style: "currency", currency: "USD" })} per {meta.collateral?.symbol ?? "share"}.
              </p>
            </>
          )}
          <details>
            <summary className="small">How the guard decides</summary>
            <GuardRules meta={meta} compact />
          </details>
        </div>
      </div>

      <div className="dashboard-card">
        <h2>Activity</h2>
        <Activity address={w.address} />
      </div>
    </div>
  );
}
