import type { IncomingMessage, ServerResponse } from "node:http";
import YahooFinance from "yahoo-finance2";
import { underlyingSymbol } from "../../sdk/symbols.ts";

const yf = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

const ALLOWED = new Set([
  "NVDA",
  "SPY",
  "AAPL",
  "MSFT",
  "GOOGL",
  "GOOG",
  "AMZN",
  "META",
  "TSLA",
  "QQQ",
  "AMD",
  "AVGO",
  "NFLX",
  "COST",
  "JPM",
  "BRK-B",
]);

function assertSymbol(raw: string): string {
  const sym = underlyingSymbol(raw);
  if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(sym)) throw new Error(`Invalid symbol: ${raw}`);
  if (!ALLOWED.has(sym)) throw new Error(`Symbol not supported yet: ${sym}. Try NVDA, SPY, AAPL, MSFT…`);
  return sym;
}

type CacheEntry<T> = { at: number; value: T };
const quoteCache = new Map<string, CacheEntry<QuotePayload>>();
const overviewCache = new Map<string, CacheEntry<OverviewPayload>>();
const chartCache = new Map<string, CacheEntry<{ date: string; close: number }[]>>();

const QUOTE_TTL_MS = 45_000;
const OVERVIEW_TTL_MS = 5 * 60_000;
const CHART_TTL_MS = 30 * 60_000;

export interface QuotePayload {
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

export interface OverviewPayload {
  quote: QuotePayload;
  earnings: {
    recent: EarningsQuarter[];
    nextEstimate?: {
      eps?: number;
      label?: string;
      earningsDate?: string;
      isEstimate?: boolean;
    };
  };
  source: "yahoo-finance";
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

function json(res: ServerResponse, code: number, body: unknown) {
  res.writeHead(code, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, OPTIONS",
    "cache-control": "public, max-age=30",
  });
  res.end(JSON.stringify(body));
}

function getCached<T>(map: Map<string, CacheEntry<T>>, key: string, ttl: number): T | undefined {
  const hit = map.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  return undefined;
}

function setCached<T>(map: Map<string, CacheEntry<T>>, key: string, value: T): T {
  map.set(key, { at: Date.now(), value });
  return value;
}

async function fetchQuote(symbol: string): Promise<QuotePayload> {
  const cached = getCached(quoteCache, symbol, QUOTE_TTL_MS);
  if (cached) return cached;
  const q = await yf.quote(symbol);
  const price = Number(q.regularMarketPrice ?? q.postMarketPrice ?? q.preMarketPrice ?? 0);
  if (!price) throw new Error(`No live price for ${symbol}`);
  return setCached(quoteCache, symbol, {
    symbol,
    name: q.shortName ?? q.longName ?? undefined,
    price,
    change: Number(q.regularMarketChange ?? 0),
    changePercent: Number(q.regularMarketChangePercent ?? 0),
    previousClose: q.regularMarketPreviousClose != null ? Number(q.regularMarketPreviousClose) : undefined,
    dayHigh: q.regularMarketDayHigh != null ? Number(q.regularMarketDayHigh) : undefined,
    dayLow: q.regularMarketDayLow != null ? Number(q.regularMarketDayLow) : undefined,
    marketState: q.marketState,
    currency: q.currency,
    asOf: new Date().toISOString(),
  });
}

async function fetchOverview(symbol: string): Promise<OverviewPayload> {
  const cached = getCached(overviewCache, symbol, OVERVIEW_TTL_MS);
  if (cached) return cached;
  const [quote, summary] = await Promise.all([
    fetchQuote(symbol),
    // ETFs such as SPY and QQQ have no earnings, and Yahoo answers with an error. Still show their price.
    yf.quoteSummary(symbol, { modules: ["earnings", "earningsHistory", "calendarEvents"] }).catch((err: unknown) => {
      if (err instanceof Error && /no fundamentals data/i.test(err.message)) return undefined;
      throw err;
    }),
  ]);

  const chartQs = summary?.earnings?.earningsChart?.quarterly ?? [];
  const hist = summary?.earningsHistory?.history ?? [];
  const recent: EarningsQuarter[] = (chartQs.length ? chartQs : hist.map((h) => ({
    date: h.period,
    actual: h.epsActual ?? undefined,
    estimate: h.epsEstimate ?? undefined,
    surprisePct: h.surprisePercent != null ? String(Number(h.surprisePercent) * 100) : undefined,
    periodEndDate: h.quarter ?? undefined,
    reportedDate: undefined,
  }))).slice(-4).map((q) => {
    const any = q as {
      date?: string;
      actual?: number;
      estimate?: number;
      surprisePct?: string | number;
      periodEndDate?: Date;
      reportedDate?: Date;
      period?: string;
    };
    const surprise =
      any.surprisePct == null ? null : typeof any.surprisePct === "number" ? any.surprisePct : Number(any.surprisePct);
    return {
      label: any.date ?? any.period ?? "—",
      periodEnd: any.periodEndDate ? new Date(any.periodEndDate).toISOString().slice(0, 10) : undefined,
      reported: any.reportedDate ? new Date(any.reportedDate).toISOString().slice(0, 10) : undefined,
      epsActual: any.actual ?? null,
      epsEstimate: any.estimate ?? null,
      surprisePct: Number.isFinite(surprise) ? surprise : null,
    };
  });

  const cal = summary?.calendarEvents?.earnings;
  const earnDate = cal?.earningsDate?.[0] ? new Date(cal.earningsDate[0]).toISOString().slice(0, 10) : undefined;
  const nextEstimate = {
    eps: summary?.earnings?.earningsChart?.currentQuarterEstimate ?? cal?.earningsAverage,
    label:
      summary?.earnings?.earningsChart?.currentQuarterEstimateDate &&
      summary?.earnings?.earningsChart?.currentQuarterEstimateYear
        ? `${summary.earnings.earningsChart.currentQuarterEstimateDate}${summary.earnings.earningsChart.currentQuarterEstimateYear}`
        : summary?.earnings?.earningsChart?.currentCalendarQuarter,
    earningsDate: earnDate,
    isEstimate: cal?.isEarningsDateEstimate,
  };

  return setCached(overviewCache, symbol, {
    quote,
    earnings: { recent, nextEstimate },
    source: "yahoo-finance",
    disclaimer:
      "Market data via Yahoo Finance (unofficial). Delayed or end-of-day possible. Not investment advice.",
  });
}

async function fetchDailyCloses(symbol: string, period1: string): Promise<{ date: string; close: number }[]> {
  const key = `${symbol}:${period1}`;
  const cached = getCached(chartCache, key, CHART_TTL_MS);
  if (cached) return cached;
  const chart = await yf.chart(symbol, { period1, interval: "1d" });
  const bars = (chart.quotes ?? [])
    .filter((b) => b.date && b.close != null && Number(b.close) > 0)
    .map((b) => ({
      date: new Date(b.date).toISOString().slice(0, 10),
      close: Number(b.close),
    }));
  if (bars.length < 2) throw new Error(`Not enough history for ${symbol}`);
  return setCached(chartCache, key, bars);
}

function addCadence(d: Date, cadence: DcaResult["cadence"]): Date {
  const n = new Date(d);
  if (cadence === "weekly") n.setUTCDate(n.getUTCDate() + 7);
  else if (cadence === "biweekly") n.setUTCDate(n.getUTCDate() + 14);
  else n.setUTCMonth(n.getUTCMonth() + 1);
  return n;
}

function closestOnOrAfter(bars: { date: string; close: number }[], iso: string): { date: string; close: number } | undefined {
  let lo = 0;
  let hi = bars.length - 1;
  let ans: { date: string; close: number } | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].date >= iso) {
      ans = bars[mid];
      hi = mid - 1;
    } else lo = mid + 1;
  }
  return ans;
}

export async function simulateDca(opts: {
  symbol: string;
  amountPerBuy: number;
  cadence: DcaResult["cadence"];
  years: number;
}): Promise<DcaResult> {
  const { symbol, amountPerBuy, cadence, years } = opts;
  if (!(amountPerBuy > 0) || amountPerBuy > 1_000_000) throw new Error("amountPerBuy must be between 0 and 1,000,000");
  if (![0.5, 1, 2, 3, 5].includes(years) && !(years >= 0.25 && years <= 10)) {
    throw new Error("years must be between 0.25 and 10");
  }

  const end = new Date();
  const start = new Date(end);
  start.setUTCFullYear(start.getUTCFullYear() - Math.floor(years));
  start.setUTCMonth(start.getUTCMonth() - Math.round((years % 1) * 12));
  const period1 = start.toISOString().slice(0, 10);

  const bars = await fetchDailyCloses(symbol, period1);
  const last = bars[bars.length - 1];

  let cursor = new Date(bars[0].date + "T00:00:00Z");
  let shares = 0;
  let invested = 0;
  let buys = 0;
  let firstBuyPrice = 0;
  const series: DcaResult["series"] = [];
  const endMs = Date.parse(last.date + "T00:00:00Z");

  while (cursor.getTime() <= endMs) {
    const iso = cursor.toISOString().slice(0, 10);
    const bar = closestOnOrAfter(bars, iso);
    if (!bar) break;
    const px = bar.close;
    if (!firstBuyPrice) firstBuyPrice = px;
    shares += amountPerBuy / px;
    invested += amountPerBuy;
    buys += 1;
    if (buys === 1 || buys % 4 === 0 || bar.date === last.date) {
      series.push({ date: bar.date, invested: round2(invested), value: round2(shares * px) });
    }
    cursor = addCadence(cursor, cadence);
  }

  if (buys === 0) throw new Error("No trading days in the selected range");

  const value = shares * last.close;
  const profit = value - invested;
  return {
    symbol,
    cadence,
    amountPerBuy,
    start: bars[0].date,
    end: last.date,
    buys,
    invested: round2(invested),
    shares: round4(shares),
    lastPrice: round2(last.close),
    value: round2(value),
    profit: round2(profit),
    returnPct: round2((profit / invested) * 100),
    firstBuyPrice: round2(firstBuyPrice),
    avgCost: round2(invested / shares),
    series,
    disclaimer:
      "Hypothetical past DCA using historical closes. Ignores fees, taxes, slippage, and xStock tracking error. Not a prediction or advice.",
  };
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
function round4(n: number) {
  return Math.round(n * 10000) / 10000;
}

/**
 * Market data routes for the static app:
 *   GET /market/quotes?symbols=NVDA,SPY
 *   GET /market/overview?symbol=NVDA
 *   GET /market/dca?symbol=NVDA&amount=100&cadence=weekly&years=2
 */
export function handleMarket(req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url ?? "/", "http://x");
  if (!url.pathname.startsWith("/market")) return false;

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-allow-headers": "content-type",
    });
    res.end();
    return true;
  }

  void (async () => {
    try {
      if (url.pathname === "/market/quotes") {
        const raw = url.searchParams.get("symbols") ?? "NVDA,SPY";
        const symbols = [...new Set(raw.split(",").map((s) => assertSymbol(s)).filter(Boolean))];
        if (!symbols.length) throw new Error("Pass symbols=NVDA,SPY");
        const quotes = await Promise.all(symbols.map(fetchQuote));
        json(res, 200, { quotes, source: "yahoo-finance" });
        return;
      }
      if (url.pathname === "/market/overview") {
        const symbol = assertSymbol(url.searchParams.get("symbol") ?? "NVDA");
        json(res, 200, await fetchOverview(symbol));
        return;
      }
      if (url.pathname === "/market/dca") {
        const symbol = assertSymbol(url.searchParams.get("symbol") ?? "NVDA");
        const amount = Number(url.searchParams.get("amount") ?? "100");
        const cadenceRaw = (url.searchParams.get("cadence") ?? "weekly").toLowerCase();
        const cadence =
          cadenceRaw === "monthly" ? "monthly" : cadenceRaw === "biweekly" ? "biweekly" : "weekly";
        const years = Number(url.searchParams.get("years") ?? "2");
        json(res, 200, await simulateDca({ symbol, amountPerBuy: amount, cadence, years }));
        return;
      }
      json(res, 404, { error: "Unknown market route" });
    } catch (err) {
      json(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
  })();

  return true;
}
