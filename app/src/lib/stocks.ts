"use client";

import { useCallback, useEffect, useState } from "react";
import { cfg } from "./config";

/** Strip trailing x from xStock symbols (NVDAx → NVDA). */
export function underlyingSymbol(symbol: string): string {
  const s = symbol.trim().toUpperCase();
  if (s.endsWith("X") && s.length > 1 && !["SPX", "VIX"].includes(s)) return s.slice(0, -1);
  return s;
}

export function marketApiBase(): string {
  return (cfg.keeperUrl || cfg.indexerUrl || "").replace(/\/$/, "");
}

export interface LiveQuote {
  symbol: string;
  name?: string;
  price: number;
  change: number;
  changePercent: number;
  previousClose?: number;
  dayHigh?: number;
  dayLow?: number;
  marketState?: string;
  currency?: string;
  asOf: string;
}

export interface EarningsQuarter {
  label: string;
  periodEnd?: string;
  reported?: string;
  epsActual?: number | null;
  epsEstimate?: number | null;
  surprisePct?: number | null;
}

export interface MarketOverview {
  quote: LiveQuote;
  earnings: {
    recent: EarningsQuarter[];
    nextEstimate?: {
      eps?: number;
      label?: string;
      earningsDate?: string;
      isEstimate?: boolean;
    };
  };
  disclaimer: string;
}

export interface DcaResult {
  symbol: string;
  cadence: "weekly" | "biweekly" | "monthly";
  amountPerBuy: number;
  start: string;
  end: string;
  buys: number;
  invested: number;
  shares: number;
  lastPrice: number;
  value: number;
  profit: number;
  returnPct: number;
  firstBuyPrice: number;
  avgCost: number;
  series: { date: string; invested: number; value: number }[];
  disclaimer: string;
}

async function getJson<T>(path: string): Promise<T> {
  const base = marketApiBase();
  if (!base) throw new Error("Keeper URL is not configured — start the local stack so live market data can load.");
  const res = await fetch(`${base}${path}`);
  const body = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || `Market API ${res.status}`);
  return body;
}

export function useLiveQuotes(symbols: string[], refreshMs = 60_000) {
  const [quotes, setQuotes] = useState<LiveQuote[]>([]);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const uniq = [...new Set(symbols.map(underlyingSymbol).filter(Boolean))];
    if (!uniq.length) {
      setQuotes([]);
      setLoading(false);
      return;
    }
    try {
      const data = await getJson<{ quotes: LiveQuote[] }>(`/market/quotes?symbols=${uniq.join(",")}`);
      setQuotes(data.quotes);
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [symbols.join(",")]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), refreshMs);
    return () => clearInterval(t);
  }, [load, refreshMs]);

  return { quotes, error, loading, refresh: load };
}

export function useMarketOverview(symbol: string) {
  const [data, setData] = useState<MarketOverview>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void getJson<MarketOverview>(`/market/overview?symbol=${encodeURIComponent(underlyingSymbol(symbol))}`)
      .then((d) => {
        if (!cancelled) {
          setData(d);
          setError(undefined);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [symbol]);

  return { data, error, loading };
}

export async function fetchDca(opts: {
  symbol: string;
  amount: number;
  cadence: "weekly" | "biweekly" | "monthly";
  years: number;
}): Promise<DcaResult> {
  const q = new URLSearchParams({
    symbol: underlyingSymbol(opts.symbol),
    amount: String(opts.amount),
    cadence: opts.cadence,
    years: String(opts.years),
  });
  return getJson<DcaResult>(`/market/dca?${q}`);
}
