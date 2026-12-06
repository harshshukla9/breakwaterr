"use client";

import { useEffect, useState } from "react";
import { CLOSING_SOON, type DayFlags, clockState, dayIndex, dow, isUsDst } from "@sdk/market.ts";
import { dayFlags } from "@/lib/data";

const DAY = 86_400;
const SLOT = 1_800;
const WEEK = 7 * DAY;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

interface Day {
  closed: boolean;
  open?: number;
  close?: number;
}

const hhmm = (ts: number) => new Date(ts * 1000).toISOString().slice(11, 16);
const dayName = (ts: number) => DAYS[dow(dayIndex(ts))];

/**
 * This week in UTC, from the same clock rule as SessionClock (C2) and the on-chain holiday calendar:
 * market hours on each trading day, closed days striped, and markers for the last buy, now and the trim.
 */
export function WeekStrip({ now, lastBuy, trimTo }: { now: number; lastBuy?: number; trimTo: number }) {
  const monday = dayIndex(now) - dow(dayIndex(now));
  const start = monday * DAY;
  const [days, setDays] = useState<Day[]>();
  const [trimAt, setTrimAt] = useState<number>();

  useEffect(() => {
    let live = true;
    (async () => {
      const flags: DayFlags[] = await Promise.all(Array.from({ length: 7 }, (_, i) => dayFlags(monday + i)));
      const out: Day[] = flags.map((f, i) => {
        if (i >= 5 || f.holToday) return { closed: true };
        const noon = (monday + i) * DAY + 12 * 3600;
        const dst = isUsDst(noon);
        const open = dst ? 27 : 29;
        const close = f.earlyClose ? (dst ? 34 : 36) : dst ? 40 : 42;
        return { closed: false, open: (monday + i) * DAY + open * SLOT, close: (monday + i) * DAY + close * SLOT };
      });
      // The first 30-minute slot this week where C2 says "closing soon": LeverageGuard trims from there.
      let trim: number | undefined;
      for (let ts = start; ts < start + WEEK && trim === undefined; ts += SLOT) {
        if (clockState(ts, flags[Math.floor((ts - start) / DAY)]) === CLOSING_SOON) trim = ts;
      }
      if (live) {
        setDays(out);
        setTrimAt(trim);
      }
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [monday, start]);

  const at = (ts: number) => `${Math.min(100, Math.max(0, ((ts - start) / WEEK) * 100)).toFixed(3)}%`;
  const inWeek = (ts?: number): ts is number => ts !== undefined && ts >= start && ts < start + WEEK;
  const buy = inWeek(lastBuy) ? lastBuy : undefined;
  const trim = inWeek(trimAt) ? trimAt : undefined;
  // Labels sit on one line: drop a label that would collide with the one for now.
  const near = (ts?: number) => ts !== undefined && Math.abs(ts - now) < WEEK * 0.07;
  const closedAt = start + 6 * DAY;

  const parts = ["This week in UTC: US market hours on each trading day"];
  if (buy !== undefined) parts.push(`the last buy on ${dayName(buy)} at ${hhmm(buy)}`);
  parts.push(`now on ${dayName(now)} at ${hhmm(now)}`);
  if (trim !== undefined)
    parts.push(trimTo ? `the loan trim to ${trimTo}% on ${dayName(trim)} at ${hhmm(trim)}` : `weekend caps from ${dayName(trim)} at ${hhmm(trim)}`);
  const label = `${parts.join(", ")}. Closed at the weekend${days?.some((d, i) => i < 5 && d.closed) ? " and on holidays" : ""}.`;

  return (
    <div className="bw-wk" role="img" aria-label={label}>
      <div className="mono bw-wk-head">
        <span>This week · UTC</span>
        <span>Live</span>
      </div>
      <div className="bw-wk-track">
        <div className="bw-wk-base" />
        {days?.map((d, i) =>
          d.closed ? (
            <div key={i} className="bw-wk-closed" style={{ left: at(start + i * DAY), width: `${100 / 7}%` }} />
          ) : (
            <div key={i} className="bw-wk-open" style={{ left: at(d.open!), width: `${(((d.close! - d.open!) / WEEK) * 100).toFixed(3)}%` }} />
          ),
        )}
        {!near(closedAt) && (
          <span className="mono bw-wk-tag" style={{ left: at(closedAt), color: "var(--mu)" }}>
            Closed
          </span>
        )}
        {buy !== undefined && <Marker left={at(buy)} color="var(--ok)" text={near(buy) ? "" : "Buy"} />}
        {trim !== undefined && <Marker left={at(trim)} color="var(--wa)" text={near(trim) ? "" : trimTo ? `Trim ${trimTo}%` : "Closing soon"} />}
        <div className="bw-wk-now" style={{ left: at(now) }} />
        <span className="mono bw-wk-tag" style={{ left: at(now), color: "var(--tx)" }}>
          Now
        </span>
      </div>
      <div className="mono bw-wk-days">
        {DAYS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      {days && (
        <p className="bw-fine bw-wk-note">
          {(() => {
            const first = days.find((d) => !d.closed);
            const span = first ? `Market open ${hhmm(first.open!)} to ${hhmm(first.close!)} UTC.` : "Market closed all week.";
            if (trim === undefined) return span;
            const at = `${dayName(trim)} at ${hhmm(trim)}`;
            return trimTo ? `${span} The loan is trimmed to ${trimTo}% on ${at}.` : `${span} Weekend caps start on ${at}.`;
          })()}
        </p>
      )}
    </div>
  );
}

function Marker({ left, color, text }: { left: string; color: string; text: string }) {
  return (
    <>
      <div className="bw-wk-mark" style={{ left, background: color }} />
      {text && (
        <span className="mono bw-wk-tag" style={{ left, color }}>
          {text}
        </span>
      )}
    </>
  );
}
