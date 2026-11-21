"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { encodeFunctionData, type Address } from "viem";
import { guardRouterAbi, planManagerAbi } from "@sdk/abi.ts";
import { PROFILES, SKIP_REASONS } from "@sdk/decode.ts";
import { DCA_FEE_BPS } from "@sdk/position.ts";
import { GuardRules } from "@/components/GuardRules";
import { safeParse } from "@/components/Onboard";
import { TxStatus } from "@/components/ui";
import { publicClient } from "@/lib/chain";
import { cfg } from "@/lib/config";
import { useAccountData, useChainNow, useMarket, useMeta, usePoll } from "@/lib/data";
import { usd, when } from "@/lib/format";
import { sendCalls, type Call } from "@/lib/onboard";
import { useTx } from "@/lib/tx";
import { useWallet } from "@/lib/wallet";

const PERIODS = [
  [86400, "Daily"],
  [604800, "Weekly"],
  [1209600, "Every two weeks"],
] as const;

interface Leg {
  token: Address | "";
  weight: string;
}

export default function PlanPage() {
  const w = useWallet();
  const { meta } = useMeta();
  const market = useMarket(meta).data;
  const now = useChainNow();
  const acct = useAccountData(w.address, meta);
  const v = acct.data?.view;
  const { tx, run, busy } = useTx(acct.refresh);

  const [legs, setLegs] = useState<Leg[]>([]);
  const [amount, setAmount] = useState("50");
  const [period, setPeriod] = useState<number>(604800);
  const [hoursOnly, setHoursOnly] = useState(false);
  const [profile, setProfile] = useState<number>();
  const [cap, setCap] = useState<string>();
  const [loaded, setLoaded] = useState(false);

  // start from the existing plan, or a 60/40 default
  useEffect(() => {
    if (loaded || !meta || !v) return;
    if (v.plan.n > 0) {
      setLegs(Array.from({ length: v.plan.n }, (_, i) => ({ token: v.plan.tokens[i], weight: String(v.plan.weights[i] / 100) })));
      setAmount(String(Number(v.plan.amount) / 10 ** meta.usdcDecimals));
      setPeriod(v.plan.period);
      setHoursOnly(v.plan.hoursOnly);
    } else {
      const [a, b] = meta.assets;
      setLegs(b ? [{ token: a.address, weight: "60" }, { token: b.address, weight: "40" }] : a ? [{ token: a.address, weight: "100" }] : []);
    }
    setProfile(v.config.profile);
    setCap(String(Number(v.config.maxPerTick) / 10 ** meta.usdcDecimals));
    setLoaded(true);
  }, [meta, v, loaded]);

  const amt = meta && safeParse(amount, meta.usdcDecimals);
  const capUnits = meta && cap !== undefined ? safeParse(cap, meta.usdcDecimals) : undefined;
  const weights = legs.map((l) => Math.round(Number(l.weight) * 100));
  const sum = weights.reduce((s, x) => s + x, 0);
  const tokens = legs.map((l) => l.token);

  const problems = useMemo(() => {
    const p: string[] = [];
    if (!meta) return p;
    if (legs.length === 0) p.push("Pick at least one xStock.");
    if (tokens.some((t) => !t)) p.push("Choose an xStock for every row.");
    if (new Set(tokens).size !== tokens.length) p.push("Each xStock can appear once.");
    if (sum !== 10_000) p.push(`Weights add up to ${sum / 100}%, not 100%.`);
    if (weights.some((x) => !(x > 0))) p.push("Every weight must be above 0%.");
    if (amt === undefined || amt === 0n) p.push("Enter an amount per buy.");
    else if (amt > meta.maxTick) p.push(`The most per buy is ${usd(meta.maxTick, meta.usdcDecimals)}.`);
    if (amt) {
      legs.forEach((l, i) => {
        const a = meta.assets.find((x) => x.address === l.token);
        if (a && (amt * BigInt(weights[i] || 0)) / 10_000n < a.minBuy) p.push(`${a.symbol} needs at least ${usd(a.minBuy, meta.usdcDecimals)} per buy.`);
      });
    }
    return p;
  }, [meta, legs, tokens, sum, weights, amt]);

  // What TradeGuard (C1) would answer for this amount and cap, with a fresh oracle and an in-bounds quote
  const bucket = meta ? 10n * 10n ** BigInt(meta.usdcDecimals) : 1n;
  const amtBucket = amt ? Math.min(Number((amt + bucket - 1n) / bucket), 63) : 0;
  const capBucket = capUnits !== undefined ? Math.min(Number(capUnits / bucket), 62) : 0;
  const preview = usePoll(
    meta && amt
      ? () =>
          publicClient.readContract({
            address: cfg.guardRouter,
            abi: guardRouterAbi,
            functionName: "previewTrade",
            args: [amtBucket, capBucket, true, true, hoursOnly],
          })
      : undefined,
    [amtBucket, capBucket, hoursOnly, !!meta],
    10_000,
  ).data;

  if (!w.address) return <p className="mut">Connect a wallet to create a plan.</p>;
  if (!meta || !v) return <p className="mut">Loading…</p>;
  if (v.config.expiry === 0n)
    return (
      <p>
        Set up your account first on the <Link href="/">dashboard</Link>.
      </p>
    );

  const fee = amt ? (amt * DCA_FEE_BPS) / 10_000n : 0n;
  const limitsChanged =
    profile !== v.config.profile || capUnits !== v.config.maxPerTick || (now !== undefined && Number(v.config.expiry) - now < 30 * 86400);
  const strategy = w.canSign7702 && acct.data?.delegated ? "7702" : w.atomicBatch ? "batch" : "sequential";

  const save = () => {
    const calls: Call[] = [];
    if (limitsChanged && capUnits !== undefined && profile !== undefined && now !== undefined) {
      calls.push({
        to: cfg.planManager,
        data: encodeFunctionData({ abi: planManagerAbi, functionName: "configure", args: [BigInt(now + 89 * 86400), capUnits, profile] }),
        label: "Update keeper limits",
      });
    }
    calls.push({
      to: cfg.planManager,
      data: encodeFunctionData({
        abi: planManagerAbi,
        functionName: "setPlan",
        args: [tokens as Address[], weights, amt!, period, 0n, hoursOnly],
      }),
      label: "Save the plan",
    });
    return run(v.plan.n > 0 ? "Updating your plan" : "Creating your plan", () => sendCalls(w.wallet!, strategy, calls));
  };

  const simple = (label: string, fn: "pausePlan" | "deletePlan" | "revoke", args: readonly unknown[] = []) =>
    run(label, () =>
      w.wallet!.writeContract({
        account: w.wallet!.account!,
        chain: w.wallet!.chain,
        address: cfg.planManager,
        abi: planManagerAbi,
        functionName: fn,
        args: args as never,
      }),
    );

  return (
    <div className="grid g2">
      <div className="card stack">
        <h2>{v.plan.n > 0 ? "Your plan" : "New plan"}</h2>
        {legs.map((l, i) => (
          <div className="row" key={i}>
            <div className="field" style={{ flex: 2 }}>
              <label htmlFor={`t${i}`}>xStock {i + 1}</label>
              <select id={`t${i}`} value={l.token} onChange={(e) => setLegs(legs.map((x, j) => (j === i ? { ...x, token: e.target.value as Address } : x)))}>
                <option value="">Choose…</option>
                {meta.assets.map((a) => (
                  <option key={a.address} value={a.address}>
                    {a.symbol} {market?.prices[a.address.toLowerCase()] ? `($${market.prices[a.address.toLowerCase()].toFixed(2)})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor={`w${i}`}>Weight %</label>
              <input id={`w${i}`} inputMode="decimal" value={l.weight} onChange={(e) => setLegs(legs.map((x, j) => (j === i ? { ...x, weight: e.target.value } : x)))} />
            </div>
            {legs.length > 1 && (
              <button className="ghost small" style={{ marginTop: 20 }} onClick={() => setLegs(legs.filter((_, j) => j !== i))} aria-label="Remove">
                ✕
              </button>
            )}
          </div>
        ))}
        {legs.length < 3 && (
          <button className="ghost small" onClick={() => setLegs([...legs, { token: "", weight: "0" }])}>
            + Add an xStock
          </button>
        )}
        <div className="row">
          <div className="field">
            <label htmlFor="amt">USDC per buy</label>
            <input id="amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="per">Cadence</label>
            <select id="per" value={period} onChange={(e) => setPeriod(Number(e.target.value))}>
              {PERIODS.map(([s, l]) => (
                <option key={s} value={s}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        </div>
        <label className="check">
          <input type="checkbox" checked={hoursOnly} onChange={(e) => setHoursOnly(e.target.checked)} />
          <span>Buy only while the US market is open (otherwise buys run around the clock at the 24/7 price).</span>
        </label>
        <details>
          <summary className="small">Keeper limits and risk profile</summary>
          <div className="stack" style={{ marginTop: 10 }}>
            <div className="field">
              <label htmlFor="cap">Most the keeper may spend per buy</label>
              <input id="cap" inputMode="decimal" value={cap ?? ""} onChange={(e) => setCap(e.target.value)} />
            </div>
            <div className="seg">
              {PROFILES.map((p, i) => (
                <button key={p} className={profile === i ? "on" : ""} disabled={i === 2 || (i === 0 && v.debt > 0n)} onClick={() => setProfile(i)}>
                  {p}
                  {i === 2 ? " (soon)" : ""}
                </button>
              ))}
            </div>
            {v.config.profile === 0 && profile === 1 && (
              <p className="small mut">To cash out later, Balanced also needs the collateral allowance and Morpho authorization from setup.</p>
            )}
          </div>
        </details>
        {problems.length > 0 && (
          <div className="notice warn">
            {problems.map((p) => (
              <div key={p}>{p}</div>
            ))}
          </div>
        )}
        <div className="row">
          <button disabled={problems.length > 0 || busy || !w.wallet} onClick={save}>
            {v.plan.n > 0 ? "Update plan" : "Start autopilot"}
          </button>
          {v.plan.n > 0 && (
            <>
              <button className="ghost" disabled={busy} onClick={() => simple(v.plan.active ? "Pausing" : "Resuming", "pausePlan", [v.plan.active])}>
                {v.plan.active ? "Pause" : "Resume"}
              </button>
              <button className="ghost" disabled={busy} onClick={() => simple("Deleting the plan", "deletePlan")}>
                Delete
              </button>
            </>
          )}
        </div>
        <TxStatus tx={tx} />
        <p className="small mut">
          To stop all keeper activity at once,{" "}
          <button className="ghost small" disabled={busy} onClick={() => simple("Revoking keeper access", "revoke")}>
            revoke keeper access
          </button>
          . Withdrawals keep working either way.
        </p>
      </div>

      <div className="card stack">
        <h2>Preview</h2>
        <table>
          <tbody>
            <tr>
              <th>First buy</th>
              <td>{v.plan.n > 0 && v.plan.active ? `Schedule restarts now` : "As soon as the keeper runs, within a minute"}</td>
            </tr>
            <tr>
              <th>Then</th>
              <td>
                {PERIODS.find(([s]) => s === period)?.[1]} from {when(now)}
              </td>
            </tr>
            <tr>
              <th>Each buy</th>
              <td>
                {amt ? usd(amt, meta.usdcDecimals) : "–"} +{" "}
                {usd(fee, meta.usdcDecimals)} fee (0.25%)
                {legs.map((l, i) => {
                  const a = meta.assets.find((x) => x.address === l.token);
                  return a && amt ? (
                    <div key={i} className="small mut">
                      {a.symbol}: {usd((amt * BigInt(weights[i] || 0)) / 10_000n, meta.usdcDecimals)}
                    </div>
                  ) : null;
                })}
              </td>
            </tr>
            <tr>
              <th>Idle cash</th>
              <td>
                {usd(v.vaultAssets, meta.usdcDecimals)} in the vault keeps earning yield; each buy withdraws only what it spends.
                {amt && amt > 0n ? ` That covers ${(v.vaultAssets / (amt + fee)).toString()} buys.` : ""}
              </td>
            </tr>
            <tr>
              <th>TradeGuard now</th>
              <td>
                {preview ? (
                  preview[0] ? (
                    <span className="pill ok">would allow</span>
                  ) : (
                    <span className="pill warn">would skip: {SKIP_REASONS[preview[1]]}</span>
                  )
                ) : (
                  "…"
                )}
                <div className="small mut">Assuming a fresh price and an in-bounds quote at the time of the buy.</div>
              </td>
            </tr>
          </tbody>
        </table>
        <h3>Rules every buy goes through</h3>
        <GuardRules meta={meta} compact />
      </div>
    </div>
  );
}
