"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { MARKET_STATES } from "@sdk/decode.ts";
import { chain } from "@/lib/chain";
import { cfg, isBaseSepolia, isLocal } from "@/lib/config";
import { useChainNow, useMarket, useMeta } from "@/lib/data";
import { mountBracketCursor } from "@/lib/fx/bracketCursor";
import { useSafeUntil } from "@/lib/safe";
import { marketApiBase, underlyingSymbol, useLiveQuotes } from "@/lib/stocks";

/** Three stacked blocks and a wave. */
export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <rect x="14" y="4" width="9" height="5" rx="1" fill="var(--tx)" />
      <rect x="14" y="10.5" width="9" height="5" rx="1" fill="var(--tx)" />
      <rect x="14" y="17" width="9" height="5" rx="1" fill="var(--tx)" />
      <path d="M2 19c3 0 3.2-6 6.5-6 2.2 0 2.6 2.4 4.5 2.4" fill="none" stroke="var(--ac)" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

type IconName = "ok" | "no" | "trim" | "go" | "in" | "out" | "clock" | "dot" | "sun" | "moon" | "play" | "pause";

const PATHS: Record<IconName, ReactNode> = {
  ok: <path d="M20 6 9 17l-5-5" />,
  no: <path d="M18 6 6 18M6 6l12 12" />,
  trim: <path d="M12 4v10m-4-4 4 4 4-4M5 20h14" />,
  go: <path d="M5 12h14M13 6l6 6-6 6" />,
  in: <path d="M12 3v12m-4-4 4 4 4-4M4 17v3h16v-3" />,
  out: <path d="M12 15V3m-4 4 4-4 4 4M4 17v3h16v-3" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  dot: <circle cx="12" cy="12" r="3" fill="currentColor" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  moon: <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />,
  play: <path d="M7 4l13 8-13 8z" fill="currentColor" stroke="none" />,
  pause: <path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor" stroke="none" />,
};

export function Icon({ name, size = 14, color, className }: { name: IconName; size?: number; color?: string; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "ok" || name === "no" || name === "trim" ? 2.4 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={color ? { color, flex: "none" } : { flex: "none" }}
    >
      {PATHS[name]}
    </svg>
  );
}

/** Light/dark switch. The inline script in the root layout applies the saved choice before paint. */
export function ThemeToggle() {
  const [light, setLight] = useState(false);
  useEffect(() => setLight(document.documentElement.classList.contains("lt")), []);
  const label = light ? "Switch to dark theme" : "Switch to light theme";
  const toggle = () => {
    const next = !light;
    document.documentElement.classList.toggle("lt", next);
    try {
      localStorage.setItem("bw-theme", next ? "light" : "dark");
    } catch {
      /* private mode: the choice lasts for this page only */
    }
    setLight(next);
  };
  return (
    <button type="button" className="bw-icon-btn" onClick={toggle} aria-label={label} title={label}>
      <Icon name={light ? "moon" : "sun"} size={18} />
    </button>
  );
}

/** Network banner: test networks say so plainly; mainnet carries the unaudited notice. */
export function NetworkBanner() {
  const text = isBaseSepolia
    ? "Testnet · Base Sepolia · Test tokens, no real money"
    : isLocal
      ? "Local chain · Mock tokens, no real money"
      : `${chain.name} · Unaudited · Use small amounts`;
  return (
    <div className="bw-banner mono">
      <span aria-hidden="true" className="bw-banner-dot" />
      <span>{text}</span>
    </div>
  );
}

const SESSION_SHORT = ["Open", "After hours", "Closing soon", "Closed"];

interface TickItem {
  k: string;
  v: string;
  d?: string;
  tone?: "ok" | "no" | "mu";
}

function pct(n: number) {
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
}

function utc(ts: number) {
  return new Date(ts * 1000).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";
}

/** Live prices from the keeper's market API, plus the guard's own state read from the chain.
 *  Prices are never faked: while they load, or when the keeper can't be reached, the ticker says so. */
export function Ticker() {
  const deployed = !!cfg.planManager;
  const { meta } = useMeta();
  const market = useMarket(deployed ? meta : undefined).data;
  const now = useChainNow();
  const weekend = useSafeUntil(deployed && cfg.calendar ? now : undefined, 1, 1);
  const { quotes } = useLiveQuotes(cfg.assets.map((a) => a.symbol));

  const items: TickItem[] = [];
  for (const a of cfg.assets) {
    const q = quotes.find((x) => x.symbol === underlyingSymbol(a.symbol));
    if (q) items.push({ k: a.symbol, v: `$${q.price.toFixed(2)}`, d: pct(q.changePercent), tone: q.changePercent >= 0 ? "ok" : "no" });
  }
  if (!items.length) items.push({ k: "Prices unavailable", v: "", tone: "mu" });
  if (market) {
    items.push({ k: "US market", v: SESSION_SHORT[market.state] ?? MARKET_STATES[market.state] ?? "" });
    items.push({ k: "Breaker", v: market.paused ? "Tripped" : "Clear", tone: market.paused ? "no" : undefined });
  }
  if (weekend?.changeAt) items.push({ k: weekend.weekendNow ? "Weekend caps until" : "Next trim", v: utc(weekend.changeAt) });

  const set = (copy: number) =>
    items.map((t, i) => (
      <span key={`${copy}-${i}`} className="bw-tick-item" aria-hidden={copy > 0 ? true : undefined}>
        <span className="bw-tick-k" style={t.tone === "mu" ? { color: "var(--mu)" } : undefined}>
          {t.k}
        </span>
        {t.v && <span>{t.v}</span>}
        {t.d && <span style={{ color: t.tone === "no" ? "var(--no)" : "var(--ok)" }}>{t.d}</span>}
      </span>
    ));
  return (
    <div className="bw-ticker" aria-label={marketApiBase() ? "Live prices and market state" : "Market state"}>
      <div className="tick mono bw-tick-track">
        {set(0)}
        {set(1)}
        {set(2)}
        {set(3)}
      </div>
    </div>
  );
}

/** Dot plus corner brackets that wrap links and buttons. Mouse devices only; touch keeps the system cursor.
 *  Also drives the pointer spotlight on glowing panels. */
export function BracketCursor() {
  const box = useRef<HTMLDivElement>(null);
  const dot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const c = mountBracketCursor(box.current, dot.current);
    if (c.fine) document.documentElement.classList.add("fine");
    // Glowing outlines: a spotlight follows the pointer inside the nearest .gl panel.
    const spot = (e: MouseEvent) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>(".gl") : null;
      if (!el) return;
      const b = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${e.clientX - b.left}px`);
      el.style.setProperty("--my", `${e.clientY - b.top}px`);
    };
    window.addEventListener("mousemove", spot, { passive: true });
    return () => {
      c.stop();
      window.removeEventListener("mousemove", spot);
      document.documentElement.classList.remove("fine");
    };
  }, []);
  return (
    <>
      <div ref={box} className="cur" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <div ref={dot} className="cdot" aria-hidden="true" />
    </>
  );
}
