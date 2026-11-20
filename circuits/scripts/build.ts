/** Builds C1 to C4 and writes circuits/build/circuits.json (read by the Solidity tests and the tapeout script). */
import { mkdirSync, writeFileSync } from "node:fs";
import { ALL, GATE_BUDGET } from "../src/circuits.ts";

const out: Record<string, unknown> = {};
for (const c of ALL) {
  const nl = c.build();
  if (nl.gates > GATE_BUDGET) throw new Error(`${c.key} ${nl.name}: ${nl.gates} gates > ${GATE_BUDGET}`);
  out[c.key] = { name: nl.name, nIn: nl.nIn, nOut: nl.nOut, nState: nl.nState, nand: nl.nand, latch: nl.latch, gates: nl.gates, netlist: nl.hex };
  console.log(`${c.key} ${nl.name.padEnd(14)} in=${String(nl.nIn).padStart(2)} out=${nl.nOut} nand=${String(nl.nand).padStart(3)} latch=${nl.latch} bytes=${nl.bytes.length}`);
}
mkdirSync(new URL("../build/", import.meta.url), { recursive: true });
writeFileSync(new URL("../build/circuits.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
