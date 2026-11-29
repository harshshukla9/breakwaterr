"use client";

import type { Address } from "viem";
import { cfg, explorerTx } from "@/lib/config";
import { useActivity } from "@/lib/data";
import { when } from "@/lib/format";

/** Activity feed of decisions, buys and trims (UI-2). Guard decisions are shown muted under the action. */
export function Activity({ address, limit = 30 }: { address?: Address; limit?: number }) {
  const { data, error } = useActivity(address);
  if (!cfg.indexerUrl) {
    return <p className="mut">Activity history isn’t connected for this deployment yet.</p>;
  }
  if (error && !data) return <p className="mut">Couldn’t load activity right now ({error}).</p>;
  if (!data) return <p className="mut">Loading your recent activity…</p>;
  if (data.items.length === 0) {
    return (
      <p className="mut">
        No activity yet. After your first autopilot buy or cash-out, you’ll see each action here — including why the guard
        approved or blocked it.
      </p>
    );
  }
  return (
    <ul className="feed">
      {data.items.slice(0, limit).map((it) => {
        const link = explorerTx(it.tx);
        const guard = it.event === "Decision" || it.event === "GuardUnavailable";
        return (
          <li key={it.id}>
            <span className="t">{when(it.time)}</span>
            <span className={guard ? "guard" : ""} style={{ flex: 1 }}>
              {guard ? "↳ " : ""}
              {it.text}
            </span>
            {link && (
              <a className="small" href={link} target="_blank" rel="noreferrer">
                tx
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
