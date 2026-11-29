"use client";

import Link from "next/link";
import { useMemo } from "react";
import { formatUnits } from "viem";
import { PROFILES } from "@sdk/decode.ts";
import { AssetSymbol } from "@/components/AssetSymbol";
import { LiveYieldBadge, useLiveYieldAccrual } from "@/components/LiveYieldTicker";
import { useAccountData, useMarket, useMeta } from "@/lib/data";
import { useWallet } from "@/lib/wallet";

function money(n: number, digits = 2) {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: digits });
}

export default function PortfolioPage() {
  const w = useWallet();
  const { meta, error } = useMeta();
  const market = useMarket(meta).data;
  const acct = useAccountData(w.address, meta);
  const v = acct.data?.view;

  if (!w.address) {
    return (
      <div className="dashboard-card">
        <h1>Portfolio</h1>
        <p className="mut">Connect a wallet to see holdings, vault yield, and borrow positions.</p>
      </div>
    );
  }
  if (error) return <div className="notice bad">Cannot reach the chain: {error}</div>;
  if (!meta || !acct.data || !v) return <p className="dashboard-muted">Loading portfolio…</p>;
  if (v.config.expiry === 0n) {
    return (
      <div className="dashboard-card stack">
        <h1>Portfolio</h1>
        <p className="mut">Finish account setup on the dashboard to start holding vault cash and xStocks here.</p>
        <Link href="/">Go to setup</Link>
      </div>
    );
  }

  return <PortfolioBody meta={meta} market={market} acct={acct.data} />;
}

function PortfolioBody({
  meta,
  market,
  acct,
}: {
  meta: NonNullable<ReturnType<typeof useMeta>["meta"]>;
  market: ReturnType<typeof useMarket>["data"];
  acct: NonNullable<ReturnType<typeof useAccountData>["data"]>;
}) {
  const v = acct.view;
  const vaultUsd = Number(formatUnits(v.vaultAssets, meta.usdcDecimals));
  const walletUsdc = Number(formatUnits(acct.usdcBalance, meta.usdcDecimals));
  const debtUsd = Number(formatUnits(v.debt, meta.usdcDecimals));
  const collateralUsd = Number(formatUnits(v.collateralValue, meta.usdcDecimals));
  const collShares = Number(formatUnits(v.collateral, meta.collateralDecimals));

  const holdings = useMemo(
    () =>
      meta.assets.map((a) => {
        const bal = acct.balances[a.address.toLowerCase()] ?? 0n;
        const px = market?.prices[a.address.toLowerCase()] ?? 0;
        const shares = Number(formatUnits(bal, a.decimals));
        return { ...a, bal, shares, px, value: shares * px };
      }),
    [meta.assets, acct.balances, market?.prices],
  );

  const stocksWalletUsd = holdings.reduce((s, h) => s + h.value, 0);
  const stocksTotalUsd = stocksWalletUsd + collateralUsd;

  const yieldLive = useLiveYieldAccrual(vaultUsd, vaultUsd > 0);
  const borrowLive = useLiveYieldAccrual(debtUsd > 0 ? debtUsd * 0.0000001 : 0, debtUsd > 0);

  const totalPortfolio = walletUsdc + yieldLive.displayed + stocksTotalUsd - debtUsd;

  return (
    <div className="stack portfolio-page">
      <div className="dashboard-page-heading">
        <div>
          <h1>Portfolio</h1>
          <p className="dashboard-muted">
            Everything you hold — wallet USDC, vault cash earning yield, xStocks, and any borrow against collateral.
          </p>
        </div>
      </div>

      <div className="grid g4">
        <div className="dashboard-card stat">
          <div className="k">Total net worth</div>
          <div className="v">{money(totalPortfolio)}</div>
          <div className="s">Assets minus borrowed USDC</div>
        </div>
        <div className="dashboard-card stat">
          <div className="k">Vault cash + live yield</div>
          <div className="v portfolio-yield-value">
            {money(yieldLive.displayed, 6)}
            <LiveYieldBadge lastTick={yieldLive.lastTick} />
          </div>
          <div className="s">
            Base {money(vaultUsd)} · accrued +{yieldLive.extra.toFixed(8)} · {yieldLive.apyLabel}
          </div>
        </div>
        <div className="dashboard-card stat">
          <div className="k">xStocks position</div>
          <div className="v">{money(stocksTotalUsd)}</div>
          <div className="s">
            {stocksWalletUsd > 0 || collateralUsd > 0
              ? `Wallet ${money(stocksWalletUsd)} · collateral ${money(collateralUsd)}`
              : "No shares yet"}
          </div>
        </div>
        <div className="dashboard-card stat">
          <div className="k">Borrow position</div>
          <div className="v">{money(debtUsd)}</div>
          <div className="s">
            {debtUsd > 0
              ? `${v.ltvPct}% LTV · demo interest drip +${borrowLive.lastTick.toFixed(8)}`
              : "Nothing borrowed"}
          </div>
        </div>
      </div>

      <div className="grid g2">
        <div className="dashboard-card stack">
          <div className="row between">
            <div>
              <h2 style={{ margin: 0 }}>Holdings</h2>
              <p className="dashboard-muted small" style={{ margin: "4px 0 0" }}>
                USDC and xStocks in your wallet, plus cash parked in the yield vault.
              </p>
            </div>
            <Link href="/exit/">Withdraw</Link>
          </div>

          <table>
            <thead>
              <tr>
                <th>Asset</th>
                <th>Where</th>
                <th className="num">Amount</th>
                <th className="num">Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <AssetSymbol symbol="USDC" />
                </td>
                <td className="mut">Wallet</td>
                <td className="num">{walletUsdc.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
                <td className="num">{money(walletUsdc)}</td>
              </tr>
              <tr className="portfolio-yield-row">
                <td>
                  <AssetSymbol symbol="USDC" />
                  <div className="small" style={{ color: "#08765D", marginTop: 4, marginLeft: 30 }}>
                    Earning · {yieldLive.apyLabel}
                  </div>
                </td>
                <td className="mut">Yield vault</td>
                <td className="num">
                  {yieldLive.displayed.toLocaleString("en-US", { maximumFractionDigits: 8 })}
                  <div className="small" style={{ color: "#08765D" }}>
                    +{yieldLive.lastTick.toFixed(8)} / sec
                  </div>
                </td>
                <td className="num">{money(yieldLive.displayed, 6)}</td>
              </tr>
              {holdings
                .filter((h) => h.bal > 0n)
                .map((h) => (
                  <tr key={h.address}>
                    <td>
                      <AssetSymbol symbol={h.symbol} showUnderlying />
                    </td>
                    <td className="mut">Wallet</td>
                    <td className="num">{h.shares.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
                    <td className="num">{money(h.value)}</td>
                  </tr>
                ))}
              {v.collateral > 0n && (
                <tr>
                  <td>
                    <AssetSymbol symbol={meta.collateral?.symbol ?? "Collateral"} showUnderlying />
                  </td>
                  <td className="mut">Supplied (Morpho)</td>
                  <td className="num">{collShares.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
                  <td className="num">{money(collateralUsd)}</td>
                </tr>
              )}
              {!holdings.some((h) => h.bal > 0n) && v.collateral === 0n && vaultUsd === 0 && walletUsdc === 0 && (
                <tr>
                  <td colSpan={4} className="mut">
                    Empty for now — claim faucet tokens and deposit from the dashboard.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="dashboard-card stack">
          <div className="row between">
            <div>
              <h2 style={{ margin: 0 }}>Borrow &amp; yield</h2>
              <p className="dashboard-muted small" style={{ margin: "4px 0 0" }}>
                Loan against collateral, and the soft live yield drip on vault cash.
              </p>
            </div>
            <Link href="/borrow/">Cash out</Link>
          </div>

          <div className="portfolio-position-grid">
            <div className="portfolio-position">
              <div className="k">Yield position</div>
              <div className="v">{money(yieldLive.displayed, 6)}</div>
              <p className="s">
                Idle USDC in the {meta ? "vault" : "vault"} earns demo yield while waiting for autopilot buys. Profile:{" "}
                <strong>{PROFILES[v.config.profile]}</strong>.
              </p>
              <div className="dashboard-yield-change" data-direction="up">
                Live +{yieldLive.lastTick.toFixed(8)} USDC this second · session +{yieldLive.extra.toFixed(8)}
              </div>
            </div>
            <div className="portfolio-position">
              <div className="k">Borrow position</div>
              <div className="v">{money(debtUsd)}</div>
              {debtUsd > 0 ? (
                <>
                  <p className="s">
                    {v.ltvPct}% loan-to-value against {meta.collateral?.symbol ?? "collateral"} (
                    {collShares.toLocaleString("en-US", { maximumFractionDigits: 4 })} shares · {money(collateralUsd)}).
                  </p>
                  <div className="dashboard-yield-change" data-direction="down">
                    Demo interest tick +{borrowLive.lastTick.toFixed(8)} USDC / sec (illustrative only)
                  </div>
                </>
              ) : (
                <p className="s">
                  No open loan. Cash out borrows USDC against xStocks without selling — if your risk profile allows.
                </p>
              )}
            </div>
          </div>

          <div>
            <h3 style={{ margin: "8px 0 6px", fontSize: 15 }}>Live yield events</h3>
            <p className="small mut" style={{ marginTop: 0 }}>
              Mirrored micro-credits ({`0.000003`}–{`0.00001`} USDC) every second for demo feel — not on-chain until a
              real vault harvest.
            </p>
            <ul className="portfolio-yield-feed">
              {yieldLive.events.length === 0 && <li className="mut">Waiting for vault cash to start the drip…</li>}
              {yieldLive.events.map((e) => (
                <li key={e.id}>
                  <span className="t">{new Date(e.at).toLocaleTimeString()}</span>
                  <span>{e.label}</span>
                  <span className="amt">+{e.amount.toFixed(8)} USDC</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      <div className="notice warn">
        Live yield ticks and interest drips are <strong>UI demos</strong> for impression only. On-chain vault balances
        update when you deposit, withdraw, or the keeper buys — not every second.
      </div>
    </div>
  );
}
