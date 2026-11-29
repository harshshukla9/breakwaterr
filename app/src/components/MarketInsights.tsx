"use client";

import { useMemo, useState } from "react";
import type { Asset } from "@/lib/config";
import { AssetSymbol } from "@/components/AssetSymbol";
import {
  fetchDca,
  marketApiBase,
  underlyingSymbol,
  useLiveQuotes,
  useMarketOverview,
  type DcaResult,
} from "@/lib/stocks";

const EXTRA = ["AAPL", "MSFT", "GOOGL", "AMZN", "META", "TSLA", "QQQ", "AMD"];

function money(n: number) {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
}

function pct(n: number) {
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(2)}%`;
}

export function MarketInsights({ assets }: { assets: Asset[] }) {
  const baseSymbols = useMemo(() => {
    const fromAssets = assets.map((a) => underlyingSymbol(a.symbol));
    return [...new Set([...fromAssets, ...EXTRA])];
  }, [assets]);

  const defaults = useMemo(() => {
    const first = assets[0] ? underlyingSymbol(assets[0].symbol) : "NVDA";
    return first;
  }, [assets]);

  const [focus, setFocus] = useState(defaults);
  const [amount, setAmount] = useState("100");
  const [cadence, setCadence] = useState<"weekly" | "biweekly" | "monthly">("weekly");
  const [years, setYears] = useState("2");
  const [dca, setDca] = useState<DcaResult>();
  const [dcaBusy, setDcaBusy] = useState(false);
  const [dcaError, setDcaError] = useState<string>();

  const { quotes, error: quoteError, loading: quoteLoading } = useLiveQuotes(
    assets.map((a) => a.symbol).concat(["SPY"]),
  );
  const { data: overview, error: overviewError, loading: overviewLoading } = useMarketOverview(focus);

  if (!marketApiBase()) {
    return (
      <div className="dashboard-card">
        <h2 style={{ marginBottom: 4 }}>Live market &amp; DCA lookback</h2>
        <p className="mut">
          Start the keeper (`npm run dev` from the repo root) to load live Yahoo Finance prices, earnings, and the DCA
          calculator.
        </p>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="dashboard-card stack">
        <div>
          <h2 style={{ margin: 0 }}>Live underlying prices</h2>
          <p className="dashboard-muted small" style={{ margin: "4px 0 0" }}>
            Real market quotes for the stocks behind your xStocks (NVDAx → NVDA). Refreshes about every minute.
          </p>
        </div>
        {quoteLoading && !quotes.length && <p className="mut">Fetching live prices…</p>}
        {quoteError && <div className="notice warn">{quoteError}</div>}
        {quotes.length > 0 && (
          <div className="grid g4">
            {quotes.map((q) => {
              const up = q.changePercent >= 0;
              return (
                <button
                  key={q.symbol}
                  type="button"
                  className="dashboard-card stat"
                  style={{
                    textAlign: "left",
                    cursor: "pointer",
                    borderColor: focus === q.symbol ? "rgba(0,143,170,.55)" : undefined,
                    background: focus === q.symbol ? "rgba(164,223,239,.35)" : undefined,
                  }}
                  onClick={() => setFocus(q.symbol)}
                >
                  <div className="k">
                    <AssetSymbol symbol={q.symbol} size={20} />
                    {q.name ? <span className="small mut" style={{ display: "block", marginTop: 4, fontWeight: 500 }}>{q.name}</span> : null}
                  </div>
                  <div className="v">{money(q.price)}</div>
                  <div className="s" style={{ color: up ? "#08765D" : "#8E343C" }}>
                    {pct(q.changePercent)} today · {q.marketState ?? "—"}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="grid g2">
        <div className="dashboard-card stack">
          <div className="row between">
            <div>
              <h2 style={{ margin: 0, display: "flex", alignItems: "center", gap: 10 }}>
                Earnings for <AssetSymbol symbol={focus} size={24} />
              </h2>
              <p className="dashboard-muted small" style={{ margin: "4px 0 0" }}>
                Recent quarters: actual EPS vs Wall Street estimate, plus the next estimate when available.
              </p>
            </div>
            <div className="row" style={{ gap: 8, alignItems: "center" }}>
              <AssetSymbol symbol={focus} size={20} />
              <select value={focus} onChange={(e) => setFocus(e.target.value)} aria-label="Stock for earnings">
                {baseSymbols.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {overviewLoading && <p className="mut">Loading earnings…</p>}
          {overviewError && <div className="notice warn">{overviewError}</div>}
          {overview && (
            <>
              {overview.earnings.nextEstimate?.eps != null && (
                <div className="notice ok">
                  <strong>Next estimate:</strong> EPS ~{overview.earnings.nextEstimate.eps.toFixed(2)}
                  {overview.earnings.nextEstimate.label ? ` (${overview.earnings.nextEstimate.label})` : ""}
                  {overview.earnings.nextEstimate.earningsDate
                    ? ` · report window around ${overview.earnings.nextEstimate.earningsDate}`
                    : ""}
                  {overview.earnings.nextEstimate.isEstimate ? " (date estimated)" : ""}
                </div>
              )}
              {overview.earnings.recent.length === 0 ? (
                <p className="mut">No quarterly earnings history returned for this symbol.</p>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Quarter</th>
                      <th className="num">Estimate</th>
                      <th className="num">Actual</th>
                      <th className="num">Surprise</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...overview.earnings.recent].reverse().map((q) => (
                      <tr key={`${q.label}-${q.periodEnd ?? ""}`}>
                        <td>
                          {q.label}
                          {q.reported ? <div className="small mut">Reported {q.reported}</div> : null}
                        </td>
                        <td className="num">{q.epsEstimate != null ? q.epsEstimate.toFixed(2) : "—"}</td>
                        <td className="num">{q.epsActual != null ? q.epsActual.toFixed(2) : "—"}</td>
                        <td
                          className="num"
                          style={{
                            color:
                              q.surprisePct == null ? undefined : q.surprisePct >= 0 ? "#08765D" : "#8E343C",
                          }}
                        >
                          {q.surprisePct == null ? "—" : pct(q.surprisePct)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="small mut">{overview.disclaimer}</p>
            </>
          )}
        </div>

        <div className="dashboard-card stack">
          <div>
            <h2 style={{ margin: 0 }}>What if you had DCA’d?</h2>
            <p className="dashboard-muted small" style={{ margin: "4px 0 0" }}>
              Hypothetical: same USDC amount on a schedule into the underlying stock. Shows what that strategy would be
              worth today (fees and xStock tracking ignored).
            </p>
          </div>
          <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
            <div className="field">
              <label htmlFor="dca-sym">Stock</label>
              <div className="row" style={{ gap: 8, alignItems: "center" }}>
                <AssetSymbol symbol={focus} size={22} />
                <select id="dca-sym" value={focus} onChange={(e) => setFocus(e.target.value)}>
                  {baseSymbols.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="field">
              <label htmlFor="dca-amt">USDC each buy</label>
              <input
                id="dca-amt"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="dca-cad">Cadence</label>
              <select
                id="dca-cad"
                value={cadence}
                onChange={(e) => setCadence(e.target.value as typeof cadence)}
              >
                <option value="weekly">Weekly</option>
                <option value="biweekly">Every 2 weeks</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="dca-yrs">Lookback</label>
              <select id="dca-yrs" value={years} onChange={(e) => setYears(e.target.value)}>
                <option value="1">1 year</option>
                <option value="2">2 years</option>
                <option value="3">3 years</option>
                <option value="5">5 years</option>
              </select>
            </div>
          </div>
          <button
            type="button"
            disabled={dcaBusy || !(Number(amount) > 0)}
            onClick={async () => {
              setDcaBusy(true);
              setDcaError(undefined);
              try {
                setDca(
                  await fetchDca({
                    symbol: focus,
                    amount: Number(amount),
                    cadence,
                    years: Number(years),
                  }),
                );
              } catch (e) {
                setDca(undefined);
                setDcaError(e instanceof Error ? e.message : String(e));
              } finally {
                setDcaBusy(false);
              }
            }}
          >
            {dcaBusy ? "Calculating…" : "Show potential return"}
          </button>
          {dcaError && <div className="notice bad">{dcaError}</div>}
          {dca && (
            <>
              <div className="grid g4">
                <div className="stat">
                  <div className="k">Total invested</div>
                  <div className="v" style={{ fontSize: 18 }}>
                    {money(dca.invested)}
                  </div>
                  <div className="s">
                    {dca.buys} buys · {dca.start} → {dca.end}
                  </div>
                </div>
                <div className="stat">
                  <div className="k">Worth today</div>
                  <div className="v" style={{ fontSize: 18 }}>
                    {money(dca.value)}
                  </div>
                  <div className="s">
                    {dca.shares} shares @ {money(dca.lastPrice)}
                  </div>
                </div>
                <div className="stat">
                  <div className="k">Profit / loss</div>
                  <div className="v" style={{ fontSize: 18, color: dca.profit >= 0 ? "#08765D" : "#8E343C" }}>
                    {money(dca.profit)}
                  </div>
                  <div className="s">Avg cost {money(dca.avgCost)}</div>
                </div>
                <div className="stat">
                  <div className="k">Return</div>
                  <div className="v" style={{ fontSize: 18, color: dca.returnPct >= 0 ? "#08765D" : "#8E343C" }}>
                    {pct(dca.returnPct)}
                  </div>
                  <div className="s">{dca.cadence} DCA into {dca.symbol}</div>
                </div>
              </div>
              <p className="small mut">{dca.disclaimer}</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
