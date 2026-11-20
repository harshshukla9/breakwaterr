/**
 * TAP-02 netlist decoder and evaluator (NAND + LATCH; REF is not used by Breakwater).
 *
 * Kept independent of builder.ts on purpose: tests decode the encoded bytes and run them here,
 * so a builder bug cannot hide behind shared data structures.
 *
 * Format:
 *   NAND  = 0x00 a:u24be b:u24be   (7 bytes)  a, b must be signals that already exist
 *   LATCH = 0x01 d:u24be           (4 bytes)  d may be any signal; output = stored state bit
 * Signals: 0 = constant 0, 1 = constant 1, 2..2+nIn-1 = inputs, then one per element.
 * Outputs are the last nOut signals. Bit i of a byte vector is bit (i % 8) of byte (i / 8).
 */

export const OP_NAND = 0x00;
export const OP_LATCH = 0x01;

export class IllFormed extends Error {}

export interface Decoded {
  nIn: number;
  nOut: number;
  /** per element: [op, ...inputs] */
  ops: { op: number; a: number; b: number }[];
  nState: number;
  nand: number;
  latch: number;
}

export function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (h.length % 2 !== 0 || /[^0-9a-fA-F]/.test(h)) throw new Error("bad hex");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export function bytesToHex(b: Uint8Array): string {
  return "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

const u24 = (b: Uint8Array, p: number) => (b[p] << 16) | (b[p + 1] << 8) | b[p + 2];

export function decode(bytes: Uint8Array, nIn: number, nOut: number): Decoded {
  if (nIn < 0 || nIn > 65536 || nOut < 1 || nOut > 65536) throw new IllFormed("nIn/nOut out of range");
  const ops: Decoded["ops"] = [];
  let p = 0;
  while (p < bytes.length) {
    const op = bytes[p];
    if (op === OP_NAND) {
      if (p + 7 > bytes.length) throw new IllFormed(`truncated record at byte ${p}`);
      ops.push({ op, a: u24(bytes, p + 1), b: u24(bytes, p + 4) });
      p += 7;
    } else if (op === OP_LATCH) {
      if (p + 4 > bytes.length) throw new IllFormed(`truncated record at byte ${p}`);
      ops.push({ op, a: u24(bytes, p + 1), b: 0 });
      p += 4;
    } else throw new IllFormed(`unknown opcode 0x${op.toString(16).padStart(2, "0")} at byte ${p}`);
  }
  if (ops.length < nOut) throw new IllFormed("too few signals for outputs");
  const nSig = 2 + nIn + ops.length;
  ops.forEach((e, k) => {
    const self = 2 + nIn + k;
    if (e.op === OP_NAND && (e.a >= self || e.b >= self)) throw new IllFormed(`NAND at ${self} references a future signal`);
    if (e.op === OP_LATCH && e.a >= nSig) throw new IllFormed(`LATCH at ${self} d out of range`);
  });
  const latch = ops.filter((e) => e.op === OP_LATCH).length;
  return { nIn, nOut, ops, nState: latch, nand: ops.length - latch, latch };
}

/** One beat. Bits are 0/1 arrays. Returns new state and outputs. */
export function beat(c: Decoded, state: number[], inputs: number[]): { newState: number[]; outputs: number[] } {
  const s = new Array<number>(2 + c.nIn + c.ops.length);
  s[0] = 0;
  s[1] = 1;
  for (let i = 0; i < c.nIn; i++) s[2 + i] = inputs[i] ? 1 : 0;
  let li = 0;
  c.ops.forEach((e, k) => {
    s[2 + c.nIn + k] = e.op === OP_NAND ? 1 - (s[e.a] & s[e.b]) : state[li++] ? 1 : 0;
  });
  const newState: number[] = [];
  for (const e of c.ops) if (e.op === OP_LATCH) newState.push(s[e.a]);
  return { newState, outputs: s.slice(s.length - c.nOut) };
}

export function bitsOf(v: number | bigint, n: number): number[] {
  const x = BigInt(v);
  return Array.from({ length: n }, (_, i) => Number((x >> BigInt(i)) & 1n));
}

export function valueOf(bits: number[]): number {
  return bits.reduce((acc, b, i) => acc + (b ? 2 ** i : 0), 0);
}

export function packBits(bits: number[]): Uint8Array {
  const out = new Uint8Array(Math.ceil(bits.length / 8));
  bits.forEach((b, i) => {
    if (b) out[i >> 3] |= 1 << (i & 7);
  });
  return out;
}

export function unpackBits(bytes: Uint8Array, n: number): number[] {
  return Array.from({ length: n }, (_, i) => ((bytes[i >> 3] ?? 0) >> (i & 7)) & 1);
}
