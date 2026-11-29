"use client";

import { useEffect, useState } from "react";
import { GuardRules } from "@/components/GuardRules";
import { cfg, explorerAddr } from "@/lib/config";
import { useMeta } from "@/lib/data";

function Addr({ a }: { a?: string }) {
  if (!a) return <span className="mut">–</span>;
  const link = explorerAddr(a);
  return link ? (
    <a href={link} target="_blank" rel="noreferrer">
      <code>{a}</code>
    </a>
  ) : (
    <code>{a}</code>
  );
}

interface Stats {
  decisions: number;
  decisionsByCircuit: Record<string, number>;
  trims: number;
  ticks: number;
  skipped: number;
  accounts: number;
}

export default function About() {
  const { meta } = useMeta();
  const [stats, setStats] = useState<Stats>();
  useEffect(() => {
    if (!cfg.indexerUrl) return;
    fetch(`${cfg.indexerUrl}/stats`)
      .then((r) => r.json())
      .then(setStats)
      .catch(() => undefined);
  }, []);

  return (
    <div className="stack">
      <div className="card">
        <h2>Guard rules</h2>
        <GuardRules meta={meta} />
      </div>

      <div className="grid g2">
        <div className="card">
          <h2>Contracts</h2>
          <table>
            <tbody>
              <tr><th>TapeOut processor</th><td><Addr a={meta?.processor} /></td></tr>
              {meta?.circuitIds.map((id, i) => (
                <tr key={i}>
                  <th>C{i + 1} circuit ID</th>
                  <td>
                    <code>{id.toString()}</code>
                    <div className="small mut">netlist <code>{meta.netlistHashes[i].slice(0, 18)}…</code></div>
                  </td>
                </tr>
              ))}
              <tr><th>GuardRouter</th><td><Addr a={cfg.guardRouter} /></td></tr>
              <tr><th>PlanManager</th><td><Addr a={cfg.planManager} /></td></tr>
              <tr><th>HolidayCalendar</th><td><Addr a={cfg.calendar} /></td></tr>
              <tr><th>BreakwaterAccount (7702)</th><td><Addr a={cfg.account} /></td></tr>
              {cfg.faucet && (
                <tr><th>Testnet faucet</th><td><Addr a={cfg.faucet} /></td></tr>
              )}
              <tr><th>Morpho vault</th><td><Addr a={meta?.vault} /></td></tr>
              <tr><th>Borrow market collateral</th><td><Addr a={meta?.market.collateralToken} /></td></tr>
            </tbody>
          </table>
        </div>

        <div className="stack">
          <div className="card">
            <h2>Fees</h2>
            <table>
              <tbody>
                <tr><th>Each scheduled buy</th><td className="num">0.25%</td></tr>
                <tr><th>Each borrow</th><td className="num">0.20%</td></tr>
                <tr><th>Withdraw, repay, close</th><td className="num">free</td></tr>
              </tbody>
            </table>
            <p className="small mut">Fees go to the treasury <code>{meta?.treasury}</code>. Gas is paid by the keeper for scheduled buys and trims.</p>
          </div>
          {stats && (
            <div className="card">
              <h2>On-chain record</h2>
              <table>
                <tbody>
                  <tr><th>Guard decisions</th><td className="num">{stats.decisions}</td></tr>
                  {Object.entries(stats.decisionsByCircuit).map(([k, n]) => (
                    <tr key={k}><td className="mut">{k}</td><td className="num">{n}</td></tr>
                  ))}
                  <tr><th>Buys run</th><td className="num">{stats.ticks}</td></tr>
                  <tr><th>Buys skipped by the guard</th><td className="num">{stats.skipped}</td></tr>
                  <tr><th>Pre-weekend trims</th><td className="num">{stats.trims}</td></tr>
                  <tr><th>Accounts</th><td className="num">{stats.accounts}</td></tr>
                </tbody>
              </table>
            </div>
          )}
          <div className="card">
            <h2>Keepers</h2>
            <p className="mut">
              Scheduled buys and risk checks are permissionless calls, so anyone can run them. Ours report their health
              {cfg.keeperUrl ? (
                <>
                  {" "}on a <a href={cfg.keeperUrl}>status page</a>
                </>
              ) : null}
              .
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
