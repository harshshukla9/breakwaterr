"use client";

import { useEffect, useRef, useState } from "react";

export interface YieldTickEvent {
  id: string;
  at: number;
  amount: number;
  label: string;
}

function randBetween(min: number, max: number) {
  return min + Math.random() * (max - min);
}

/** Tiny demo accrual that ticks every second so the portfolio feels alive. */
export function useLiveYieldAccrual(baseUsd: number, enabled = true) {
  const [extra, setExtra] = useState(0);
  const [lastTick, setLastTick] = useState(0);
  const [events, setEvents] = useState<YieldTickEvent[]>([]);
  const baseRef = useRef(baseUsd);
  baseRef.current = baseUsd;

  useEffect(() => {
    if (!enabled) return;
    const id = setInterval(() => {
      const amount = Number(randBetween(0.000003, 0.00001).toFixed(8));
      setExtra((e) => e + amount);
      setLastTick(amount);
      setEvents((prev) =>
        [
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            at: Date.now(),
            amount,
            label: "Vault yield credited",
          },
          ...prev,
        ].slice(0, 24),
      );
    }, 1000);
    return () => clearInterval(id);
  }, [enabled]);

  // When vault base jumps (user deposit), keep the soft overlay.
  useEffect(() => {
    if (baseUsd <= 0) {
      setExtra(0);
      setEvents([]);
    }
  }, [baseUsd <= 0]);

  return {
    displayed: baseUsd + extra,
    extra,
    lastTick,
    events,
    apyLabel: baseUsd > 0 ? "~4.2% demo APY" : "Deposit to start earning",
  };
}

export function LiveYieldBadge({ lastTick }: { lastTick: number }) {
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (!lastTick) return;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 450);
    return () => clearTimeout(t);
  }, [lastTick]);

  if (!lastTick) return null;
  return (
    <span className={`portfolio-live-tick${flash ? " is-flash" : ""}`} data-direction="up">
      +{lastTick.toFixed(8)} USDC
    </span>
  );
}
