"use client";

import { CIRCUITS, EXIT_RULE } from "@sdk/decode.ts";
import { explorerAddr } from "@/lib/config";
import type { Meta } from "@/lib/data";

/** Each guard rule in plain words, next to its circuit ID and the processor that runs it (UI-1). */
export function GuardRules({ meta, compact }: { meta?: Meta; compact?: boolean }) {
  const proc = meta?.processor;
  const link = proc && explorerAddr(proc);
  return (
    <div className="stack">
      {CIRCUITS.map((c) => (
        <div className="rule" key={c.label}>
          <h3>
            {c.label} {c.name}{" "}
            <span className="id">
              circuit #{meta ? meta.circuitIds[c.index].toString() : "…"} · {c.kind}
            </span>
          </h3>
          <p className={compact ? "small mut" : "mut"}>{c.rule}</p>
        </div>
      ))}
      <div className="rule" style={{ borderColor: "var(--ok)" }}>
        <h3>Exits</h3>
        <p className={compact ? "small mut" : "mut"}>{EXIT_RULE}</p>
      </div>
      <p className="small mut">
        Processor:{" "}
        {proc ? (
          link ? (
            <a href={link} target="_blank" rel="noreferrer">
              <code>{proc}</code>
            </a>
          ) : (
            <code>{proc}</code>
          )
        ) : (
          "…"
        )}
        . The rules are gates in taped-out circuits: nobody, including us, can change them without a public 24-hour
        timelock that pins the new netlists.
      </p>
    </div>
  );
}
