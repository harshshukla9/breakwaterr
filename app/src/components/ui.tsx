"use client";

import type { ReactNode } from "react";
import { MARKET_STATES, MARKET_STATE_TEXT } from "@sdk/decode.ts";
import { explorerTx } from "@/lib/config";
import type { TxState } from "@/lib/tx";
import { short } from "@/lib/format";

export function Stat({ k, v, s }: { k: string; v: ReactNode; s?: ReactNode }) {
  return (
    <div className="card stat">
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      {s && <div className="s">{s}</div>}
    </div>
  );
}

export function Pill({ tone, children }: { tone?: "ok" | "warn" | "bad"; children: ReactNode }) {
  return (
    <span className={`pill ${tone ?? ""}`}>
      <span className="dot" />
      {children}
    </span>
  );
}

export function MarketPill({ state, paused }: { state?: number; paused?: boolean }) {
  if (state === undefined) return <Pill>Market: loading</Pill>;
  if (paused) return <Pill tone="bad">Breaker tripped: buys and borrows paused</Pill>;
  const tone = state === 0 ? "ok" : state === 2 ? "warn" : undefined;
  return (
    <span title={MARKET_STATES[state]}>
      <Pill tone={tone}>{MARKET_STATE_TEXT[state]}</Pill>
    </span>
  );
}

export function TxStatus({ tx }: { tx?: TxState }) {
  if (!tx) return null;
  const link = tx.hash && explorerTx(tx.hash);
  const hash = tx.hash && (link ? <a href={link} target="_blank" rel="noreferrer">{short(tx.hash)}</a> : <code>{short(tx.hash)}</code>);
  if (tx.state === "pending") return <div className="notice">{tx.label}… {hash}</div>;
  if (tx.state === "done") return <div className="notice ok">{tx.label}: done {hash}</div>;
  return <div className="notice bad">{tx.label} failed. {tx.error}</div>;
}

export function Bar({ value, max, mark }: { value: number; max: number; mark?: number }) {
  const pct = (v: number) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
  return (
    <div className="bar" aria-hidden>
      <span style={{ width: pct(value) }} />
      {mark !== undefined && <i style={{ left: pct(mark) }} />}
    </div>
  );
}
