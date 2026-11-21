"use client";

import { useEffect, useState } from "react";
import { nextWhere, weekendCaps } from "@sdk/market.ts";
import { CAPS, wouldTrim } from "@sdk/position.ts";
import { dayFlags } from "./data";

export interface SafeUntil {
  /** Weekend caps apply right now (CLOSING_SOON or CLOSED). */
  weekendNow: boolean;
  /** When the weekend caps start next (if not now), or end (if now). */
  changeAt?: number;
  /** A trim will be ordered at the change (or is due now). */
  trimDue: boolean;
  trimTo: number;
  text: string;
}

/**
 * "Safe until" for a position at `ltv` (UI-3): the time LeverageGuard switches to weekend caps, and whether
 * the position will be trimmed then. Uses the same clock rule as SessionClock and the on-chain calendar.
 */
export function useSafeUntil(now: number | undefined, ltv: number | undefined, profile: number | undefined): SafeUntil | undefined {
  const [r, setR] = useState<SafeUntil>();
  useEffect(() => {
    if (now === undefined || ltv === undefined || profile === undefined) return;
    let live = true;
    (async () => {
      const trimTo = CAPS[profile]?.trimTo ?? 0;
      const first = await nextWhere(now, dayFlags, weekendCaps);
      const weekendNow = first?.ts === now;
      let out: SafeUntil;
      if (ltv === 0) {
        out = { weekendNow, trimDue: false, trimTo, text: "No debt: nothing to trim." };
      } else if (wouldTrim(ltv, profile, weekendNow)) {
        out = { weekendNow, trimDue: true, trimTo, text: `Over the cap now: the next risk check trims to ${trimTo}% LTV.` };
      } else if (weekendNow) {
        const reopen = await nextWhere(now, dayFlags, (s) => !weekendCaps(s));
        out = { weekendNow, changeAt: reopen?.ts, trimDue: false, trimTo, text: "Within the weekend cap." };
      } else if (!wouldTrim(ltv, profile, true)) {
        out = { weekendNow, changeAt: first?.ts, trimDue: false, trimTo, text: "Safe through the weekend at today's price." };
      } else {
        out = { weekendNow, changeAt: first?.ts, trimDue: true, trimTo, text: `Safe until then, after which it is trimmed to ${trimTo}% LTV.` };
      }
      if (live) setR(out);
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [now === undefined ? undefined : Math.floor(now / 300), ltv, profile]); // eslint-disable-line react-hooks/exhaustive-deps
  return r;
}
