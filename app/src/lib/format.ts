import { formatUnits } from "viem";

export const usd = (v: bigint | undefined, decimals = 6) =>
  v === undefined
    ? "–"
    : `$${Number(formatUnits(v, decimals)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const amount = (v: bigint | undefined, decimals: number, digits = 4) =>
  v === undefined ? "–" : Number(formatUnits(v, decimals)).toLocaleString("en-US", { maximumFractionDigits: digits });

export const short = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "");

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Chain time as "Wed 25 Nov, 19:00 UTC". Always UTC: the guard runs on UTC. */
export function when(ts: number | bigint | undefined): string {
  if (ts === undefined) return "–";
  const d = new Date(Number(ts) * 1000);
  const mon = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${mon}, ${hh}:${mm} UTC`;
}

export function duration(seconds: number): string {
  if (seconds <= 0) return "now";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}
