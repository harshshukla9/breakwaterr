"use client";

import type { Address } from "viem";
import { cfg, explorerTx } from "@/lib/config";
import { useActivity } from "@/lib/data";
import { when } from "@/lib/format";

/** Activity feed of decisions, buys and trims (UI-2). Guard decisions are shown muted under the action. */
export function Activity({ address, limit = 30 }: { address?: Address; limit?: number }) {
  const { data, error } = useActivity(address);
  if (!cfg.indexerUrl) return <p className="mut">No activity indexer is configured for this deployment.</p>;
  if (error && !data) return <p className="mut">Activity feed unavailable ({error}).</p>;
  if (!data) return <p className="mut">Loading activity…</p>;
  if (data.items.length === 0) return <p className="mut">Nothing yet. Your first buy will show up here with the guard&apos;s decision.</p>;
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
