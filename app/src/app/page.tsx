"use client";

import Link from "next/link";
import { useState } from "react";
import { formatUnits } from "viem";
import { MARKET_STATE_TEXT, PROFILES } from "@sdk/decode.ts";
import { CAPS, priceToUsd } from "@sdk/position.ts";
import { AssetSymbol } from "@/components/AssetSymbol";
import { Faucet } from "@/components/Faucet";
import { Onboard } from "@/components/Onboard";
import { Icon } from "@/components/site/bits";
import Landing from "@/components/site/Landing";
import { WeekStrip } from "@/components/site/WeekStrip";
import { cfg, explorerTx, isMockStack } from "@/lib/config";
import { type FeedItem, useAccountData, useActivity, useChainNow, useMarket, useMeta } from "@/lib/data";
import { duration, usd, when } from "@/lib/format";
import { useSafeUntil } from "@/lib/safe";
import { useWallet } from "@/lib/wallet";

const CADENCE: Record<number, string> = { 86400: "every day", 604800: "every week", 1209600: "every two weeks" };
const SESSION = ["Market open", "Outside market hours", "Closing soon", "Market closed"];
const SESSION_COLOR = ["var(--ok)", "var(--mu)", "var(--wa)", "var(--mu)"];

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function Dashboard() {
  const w = useWallet();
  const { meta, error } = useMeta();
  const market = useMarket(meta).data;
  const now = useChainNow();
  const acct = useAccountData(w.address, meta);
  const v = acct.data?.view;
  const safe = useSafeUntil(now, v?.ltvPct, v?.config.profile);
  const activity = useActivity(v?.config.expiry ? w.address : undefined);

  if (!w.address) return <Landing />;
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

  const d = meta.usdcDecimals;
  const holdings = meta.assets.map((a) => {
    const bal = acct.data!.balances[a.address.toLowerCase()] ?? 0n;
    const px = market?.prices[a.address.toLowerCase()] ?? 0;
    return { ...a, bal, px, value: Number(formatUnits(bal, a.decimals)) * px };
  });
  const collateralUsd = Number(formatUnits(v.collateralValue, d));
  const collateralPx = v.collateral > 0n ? collateralUsd / Number(formatUnits(v.collateral, meta.collateralDecimals)) : 0;
  const vaultUsd = Number(formatUnits(v.vaultAssets, d));
  const debtUsd = Number(formatUnits(v.debt, d));
  const stocksUsd = holdings.reduce((s, h) => s + h.value, 0) + collateralUsd;
  const netWorth = vaultUsd + stocksUsd - debtUsd;
  const plan = v.plan;
  const lltvPct = Number(meta.market.lltv) / 1e16;
  const caps = CAPS[v.config.profile] ?? CAPS[0];
  const expired = now !== undefined && Number(v.config.expiry) <= now;
  const liqUsd = v.liquidationPrice > 0n ? priceToUsd(v.liquidationPrice, meta.collateralDecimals, meta.usdcDecimals) : 0;
  const profileName = PROFILES[v.config.profile] ?? "Custom";
  const weightOf = (addr: string) => {
    for (let i = 0; i < plan.n; i++) if (plan.tokens[i].toLowerCase() === addr.toLowerCase()) return plan.weights[i] / 100;
    return undefined;
  };

  const rows = holdings
    .filter((h) => h.bal > 0n)
    .map((h) => ({ key: h.address as string, symbol: h.symbol, n: Number(formatUnits(h.bal, h.decimals)), px: h.px, value: h.value, split: weightOf(h.address), note: "" }));
  if (v.collateral > 0n) {
    rows.push({
      key: "collateral",
      symbol: meta.collateral?.symbol ?? "Collateral",
      n: Number(formatUnits(v.collateral, meta.collateralDecimals)),
      px: collateralPx,
      value: collateralUsd,
      split: undefined,
      note: "Collateral on Morpho",
    });
  }

  const state = market?.state;
  return (
    <>
      <div className="bw-dash-head">
        <h1 className="bw-dash-title">Dashboard</h1>
        {state !== undefined && (
          <span className="mono bw-session" title={MARKET_STATE_TEXT[state]}>
            <span aria-hidden="true" className="bw-chip-dot" style={{ background: market?.paused ? "var(--no)" : SESSION_COLOR[state] }} />
            <span style={{ color: "var(--tx)" }}>{market?.paused ? "Breaker tripped" : SESSION[state]}</span>
            {safe?.changeAt && (
              <span>
                · {safe.weekendNow ? "weekend caps until" : "next trim window"} {when(safe.changeAt)}
              </span>
            )}
          </span>
        )}
      </div>

      <div className="bw-dash">
        <div className="bw-dash-main">
          <section id="networth" className="glass bw-card bw-card-lg">
            <h2 className="bw-label">Net worth</h2>
            <div className="mono bw-big">{money(netWorth)}</div>
            <div className="bw-split3">
              <div>
                <div className="mono bw-figure">{money(vaultUsd)}</div>
                <div className="bw-sub">{isMockStack ? "Vault cash (demo vault)" : "Vault cash, earning yield"}</div>
              </div>
              <div>
                <div className="mono bw-figure">
                  <span className="bw-op">+ </span>
                  {money(stocksUsd)}
                </div>
                <div className="bw-sub">Stocks</div>
              </div>
              <div>
                <div className="mono bw-figure">
                  <span className="bw-op">− </span>
                  {money(debtUsd)}
                </div>
                <div className="bw-sub">Loan</div>
              </div>
            </div>
            <div className="bw-actions">
              <Link href="/exit/" className="bw-btn bw-btn-ghost">
                Withdraw
              </Link>
              <Link href="/portfolio/" className="bw-btn bw-btn-ghost">
                Portfolio
              </Link>
            </div>
          </section>

          <section id="loan" className="glass bw-card bw-card-lg">
            <div className="bw-row-between">
              <h2 className="bw-label">Loan health</h2>
              <span className="mono bw-ltv">
                {v.ltvPct}% <span className="bw-sub">LTV</span>
              </span>
            </div>
            <LoanBar ltv={v.ltvPct} weekday={caps.weekday} weekend={caps.weekend} lltv={lltvPct} />
            <div className="bw-legend-row">
              {caps.weekend > 0 && (
                <span>
                  <i style={{ background: "var(--wa)" }} />
                  {caps.weekend}% weekend target
                </span>
              )}
              {caps.weekday > 0 && (
                <span>
                  <i style={{ background: "var(--tx)" }} />
                  {caps.weekday}% weekday cap
                </span>
              )}
              <span>
                <i style={{ background: "var(--no)" }} />
                {+lltvPct.toFixed(1)}% liquidation{isMockStack ? ", simulated" : ""}
              </span>
            </div>
            <p className="bw-p">
              {v.debt === 0n ? (
                v.config.profile === 0 ? (
                  <>No loan. Your {profileName} profile buys only and never borrows.</>
                ) : (
                  <>No open loan. Cash out borrows USDC against your stocks, so you don&apos;t have to sell.</>
                )
              ) : (
                <>
                  {safe?.changeAt && !safe.weekendNow && <>Within limits until {when(safe.changeAt)}{now ? ` (in ${duration(safe.changeAt - now)})` : ""}. </>}
                  {safe?.changeAt && safe.weekendNow && <>Weekend caps apply until {when(safe.changeAt)}. </>}
                  <span className="bw-mu">
                    {usd(v.debt, d)} borrowed against {money(collateralUsd)} of stock.
                    {liqUsd > 0 && ` Liquidation near ${money(liqUsd)} per ${meta.collateral?.symbol ?? "share"}.`}
                  </span>
                </>
              )}
            </p>
            {safe?.text && v.debt > 0n && <p className="bw-fine">{safe.text}</p>}
            <div className="bw-actions">
              {v.debt > 0n && (
                <Link href="/exit/" className="bw-btn bw-btn-solid">
                  Repay
                </Link>
              )}
              {v.config.profile !== 0 && (
                <Link href="/borrow/" className="bw-btn bw-btn-ghost">
                  Cash out
                </Link>
              )}
            </div>
          </section>

          <section className="bw-card bw-card-lg bw-solid">
            <h2 className="bw-label">Positions</h2>
            {rows.length === 0 ? (
              <p className="bw-p bw-mu">No stocks yet. Your first autopilot buy will show up here.</p>
            ) : (
              <>
                <div className="phead mono bw-ptable">
                  <span>Asset</span>
                  <span className="r">Amount</span>
                  <span className="r">Price</span>
                  <span className="r">Value</span>
                  <span className="r">Plan</span>
                </div>
                {rows.map((r) => (
                  <div key={r.key} className="prow mono bw-ptable bw-prow">
                    <span className="bw-asset">
                      <AssetSymbol symbol={r.symbol} size={20} />
                      {r.note && <span className="bw-sub">{r.note}</span>}
                    </span>
                    <span className="r">{r.n.toLocaleString("en-US", { maximumFractionDigits: 4 })}</span>
                    <span className="r bw-mu">× {r.px ? money(r.px) : "–"}</span>
                    <span className="r">{money(r.value)}</span>
                    <span className="r bw-mu">{r.split !== undefined ? `${r.split}%` : "–"}</span>
                  </div>
                ))}
                <div className="mono bw-row-between bw-total">
                  <span className="bw-mu">Total</span>
                  <span>{money(stocksUsd)}</span>
                </div>
              </>
            )}
          </section>
        </div>

        <div className="bw-dash-side">
          <section id="autopilot" className="bw-card bw-solid">
            <div className="bw-row-between">
              <h2 className="bw-label">Autopilot</h2>
              {plan.n > 0 && (
                <span className="mono bw-status" style={{ color: plan.active && !expired ? "var(--ok)" : "var(--wa)" }}>
                  <Icon name={plan.active && !expired ? "play" : "pause"} size={12} />
                  {expired ? "Expired" : plan.active ? "Running" : "Paused"}
                </span>
              )}
            </div>
            {plan.n === 0 ? (
              <p className="bw-p bw-mu">
                No plan yet. Pick up to three xStocks, an amount and a schedule. Each buy waits for TradeGuard to approve it.
              </p>
            ) : (
              <>
                <div className="mono bw-plan-amt">
                  {usd(plan.amount, d).replace(/\.00$/, "")}{" "}
                  <span className="bw-sub">{CADENCE[plan.period] ?? `every ${plan.period / 86400} days`}</span>
                </div>
                <div className="bw-weights" aria-hidden="true">
                  {Array.from({ length: plan.n }, (_, i) => (
                    <div key={i} style={{ flex: plan.weights[i], opacity: 1 - i * 0.28 }} />
                  ))}
                </div>
                <div className="mono bw-weight-labels">
                  {Array.from({ length: plan.n }, (_, i) => {
                    const a = meta.assets.find((x) => x.address.toLowerCase() === plan.tokens[i].toLowerCase());
                    return (
                      <span key={i}>
                        {a?.symbol ?? plan.tokens[i].slice(0, 8)} {plan.weights[i] / 100}%
                      </span>
                    );
                  })}
                </div>
              </>
            )}
            <dl className="bw-dl">
              {plan.n > 0 && (
                <>
                  <dt>Next buy</dt>
                  <dd className="mono">
                    {!plan.active ? "Paused" : now !== undefined && Number(plan.nextTick) <= now ? "Due now" : when(plan.nextTick)}
                  </dd>
                  <dt>Buys so far</dt>
                  <dd className="mono">{plan.ticks.toString()}</dd>
                </>
              )}
              <dt>Limit</dt>
              <dd className="mono">{usd(v.config.maxPerTick, d).replace(/\.00$/, "")} per buy</dd>
              <dt>Profile</dt>
              <dd className="mono">{profileName}</dd>
              <dt>{expired ? "Expired" : "Expires"}</dt>
              <dd className="mono" style={expired ? { color: "var(--wa)" } : undefined}>
                {when(v.config.expiry).split(",")[0]}
              </dd>
              <dt>Fee</dt>
              <dd className="mono">0.25% per buy</dd>
            </dl>
            {plan.n > 0 && v.vaultAssets < plan.amount && (
              <p className="bw-inline-warn">
                <Icon name="trim" color="var(--wa)" />
                Vault cash is below one buy. The next buy will be skipped.
              </p>
            )}
            <div className="bw-actions">
              <Link href="/plan/" className="bw-btn bw-btn-ghost bw-grow-btn">
                {plan.n > 0 ? "Edit or pause plan" : "Create a plan"}
              </Link>
            </div>
          </section>

          <GuardCard
            paused={!!market?.paused}
            state={state}
            ltv={v.ltvPct}
            weekday={caps.weekday}
            weekend={caps.weekend}
            trimTo={caps.trimTo}
            weekendNow={!!safe?.weekendNow}
            now={now}
            lastBuy={activity.data?.items.find((it) => it.event === "Bought" && it.account?.toLowerCase() === w.address?.toLowerCase())?.time}
          />

          <section className="bw-card bw-solid">
            <h2 className="bw-label">Activity</h2>
            <ActivityList data={activity.data} error={activity.error} />
          </section>

          {isMockStack && <Faucet onDone={acct.refresh} />}
        </div>
      </div>
    </>
  );
}

/** Scale runs 0–70%, or to just past the liquidation line when that is higher. */
function LoanBar({ ltv, weekday, weekend, lltv }: { ltv: number; weekday: number; weekend: number; lltv: number }) {
  const max = Math.max(70, Math.ceil((lltv + 5) / 10) * 10);
  const at = (p: number) => `${Math.min(100, (p / max) * 100)}%`;
  const color = ltv > lltv * 0.9 ? "var(--no)" : weekday && ltv > weekday ? "var(--wa)" : "var(--ac)";
  const marks = [
    weekend ? { p: weekend, c: "var(--wa)" } : undefined,
    weekday ? { p: weekday, c: "var(--tx)" } : undefined,
    { p: lltv, c: "var(--no)" },
  ].filter(Boolean) as { p: number; c: string }[];
  return (
    <>
      <div
        className="bw-loanbar"
        role="meter"
        aria-label="Loan to value"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={ltv}
        aria-valuetext={`${ltv}% LTV, liquidation at ${+lltv.toFixed(1)}%`}
      >
        <div style={{ width: at(ltv), background: color }} />
        {marks.map((m) => (
          <i key={m.p} aria-hidden="true" style={{ left: at(m.p), background: m.c }} />
        ))}
      </div>
      <div className="mono bw-loanbar-scale" aria-hidden="true">
        {marks.map((m) => (
          <span key={m.p} style={{ left: at(m.p) }}>
            {+m.p.toFixed(1)}%
          </span>
        ))}
      </div>
    </>
  );
}

type Tone = "k" | "w" | "n";

function GuardCard({
  paused,
  state,
  ltv,
  weekday,
  weekend,
  trimTo,
  weekendNow,
  now,
  lastBuy,
}: {
  paused: boolean;
  state?: number;
  ltv: number;
  weekday: number;
  weekend: number;
  trimTo: number;
  weekendNow: boolean;
  now?: number;
  lastBuy?: number;
}) {
  // What each circuit would say right now, from on-chain state.
  const cap = weekendNow ? weekend : weekday;
  const c3: [Tone, string] = cap === 0 ? ["k", "No borrowing"] : ltv > cap ? ["w", "Trim due"] : ["k", `Under ${cap}% cap`];
  const c2: [Tone, string] =
    state === 0 ? ["k", "Open"] : state === 2 ? ["w", "Closing soon"] : state === 3 ? ["k", "Closed"] : ["k", "After hours"];
  const g: { id: string; name: string; t: Tone; s: string }[] = [
    { id: "C1", name: "TradeGuard", t: paused ? "n" : "k", s: paused ? "Buys paused" : "Buys allowed" },
    { id: "C2", name: "SessionClock", t: c2[0], s: c2[1] },
    { id: "C3", name: "LeverageGuard", t: c3[0], s: c3[1] },
    { id: "C4", name: "Breaker", t: paused ? "n" : "k", s: paused ? "Tripped" : "Clear" },
  ];
  const states = g.map((x) => x.t);
  const worst = states.includes("n") ? "n" : states.includes("w") ? "w" : "k";
  const TONE = { k: ["ok", "var(--ok)"], w: ["trim", "var(--wa)"], n: ["no", "var(--no)"] } as const;
  return (
    <section id="guard" className="bw-card bw-solid">
      <div className="bw-row-between">
        <h2 className="bw-label">Guards</h2>
        <span className="mono bw-status-text" style={{ color: TONE[worst][1] }}>
          <Icon name={TONE[worst][0]} size={12} />
          {worst === "k" ? "All clear" : worst === "w" ? "Attention" : "Paused"}
        </span>
      </div>
      {now !== undefined && cfg.calendar && <WeekStrip now={now} lastBuy={lastBuy} trimTo={trimTo} />}
      {g.map((x) => (
        <div key={x.id} className="bw-guard-row">
          <Icon name={TONE[x.t][0]} color={TONE[x.t][1]} />
          <span>
            <span className="mono bw-mu">{x.id}</span> {x.name}
          </span>
          <span className="mono bw-guard-s">{x.s}</span>
        </div>
      ))}
      <p className="bw-fine">
        Withdraw, repay and close skip the guard. <Link href="/about/">How the guards decide</Link>
      </p>
    </section>
  );
}

function feedIcon(it: FeedItem): ["ok" | "no" | "trim" | "in" | "out" | "dot", string] {
  const t = it.text.toLowerCase();
  if (it.event === "GuardUnavailable" || it.event === "LegFailed" || it.event === "TrimIncomplete" || it.event === "BreakerTripped" || t.includes("denied"))
    return ["no", "var(--no)"];
  if (it.event === "Trimmed" || t.includes("force_delever") || it.event === "TickSkipped") return ["trim", "var(--wa)"];
  if (it.event === "Deposited" || it.event === "Bought" || it.event === "CashedOut") return ["in", "var(--ac)"];
  if (it.event === "Withdrawn" || it.event === "Repaid" || it.event === "Closed") return ["out", "var(--ac)"];
  if (it.event === "Decision") return ["ok", "var(--ok)"];
  return ["dot", "var(--mu)"];
}

function ActivityList({ data, error }: Pick<ReturnType<typeof useActivity>, "data" | "error">) {
  const [all, setAll] = useState(false);
  if (!cfg.indexerUrl) return <p className="bw-p bw-mu">Activity history isn&apos;t connected for this deployment yet.</p>;
  if (error && !data) return <p className="bw-p bw-mu">Couldn&apos;t load activity right now.</p>;
  if (!data) return <p className="bw-p bw-mu">Loading recent activity…</p>;
  if (data.items.length === 0)
    return <p className="bw-p bw-mu">No activity yet. Each buy, cash out and guard decision will show up here.</p>;
  return (
    <ul className="bw-feed">
      {data.items.slice(0, all ? 100 : 8).map((it) => {
        const [icon, color] = feedIcon(it);
        const link = explorerTx(it.tx);
        const guard = it.event === "Decision" || it.event === "GuardUnavailable";
        return (
          <li key={it.id}>
            <Icon name={icon} color={color} />
            <div>
              <div className={guard ? "bw-mu" : undefined}>{it.text}</div>
              <div className="mono bw-feed-t">
                {when(it.time)}
                {link && (
                  <>
                    {" · "}
                    <a href={link} target="_blank" rel="noreferrer">
                      tx
                    </a>
                  </>
                )}
              </div>
            </div>
          </li>
        );
      })}
      {data.items.length > 8 && (
        <li className="bw-feed-more">
          <button type="button" className="bw-btn bw-btn-ghost" onClick={() => setAll((a) => !a)}>
            {all ? "Show less" : `Show all ${data.items.length}`}
          </button>
        </li>
      )}
    </ul>
  );
}
