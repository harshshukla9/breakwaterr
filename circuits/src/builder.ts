/**
 * Gate-level builder for TapeOut netlists (NAND + LATCH).
 *
 * - Structural hashing and constant folding, so shared logic is built once.
 * - Comparators against hardwired constants (cheap) and between two buses.
 * - build(): drops dead gates, places the outputs as the last nOut signals, encodes TAP-02 bytes.
 */
import { OP_LATCH, OP_NAND, bytesToHex } from "./tap02.ts";

export type Sig = number;
export const ZERO: Sig = 0;
export const ONE: Sig = 1;

type Elem = { kind: "nand"; a: Sig; b: Sig } | { kind: "latch"; d: Sig | null };

export interface Netlist {
  name: string;
  nIn: number;
  nOut: number;
  nState: number;
  nand: number;
  latch: number;
  /** gate count as the processor reports it: NAND + LATCH records */
  gates: number;
  bytes: Uint8Array;
  hex: string;
}

export class Builder {
  readonly nIn: number;
  private elems: Elem[] = [];
  private hashed = new Map<string, Sig>();
  private notOf = new Map<Sig, Sig>();

  constructor(nIn: number) {
    this.nIn = nIn;
  }

  input(i: number): Sig {
    if (i < 0 || i >= this.nIn) throw new Error(`input ${i} out of range`);
    return 2 + i;
  }

  /** inputs [from, from + n) as a little-endian bus */
  bus(from: number, n: number): Sig[] {
    return Array.from({ length: n }, (_, k) => this.input(from + k));
  }

  private push(e: Elem): Sig {
    this.elems.push(e);
    return 1 + this.nIn + this.elems.length;
  }

  nand(a: Sig, b: Sig): Sig {
    if (a === ZERO || b === ZERO) return ONE;
    if (a === ONE) return this.not(b);
    if (b === ONE) return this.not(a);
    if (a === b) return this.not(a);
    if (this.notOf.get(a) === b || this.notOf.get(b) === a) return ONE;
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const key = `${lo},${hi}`;
    const hit = this.hashed.get(key);
    if (hit !== undefined) return hit;
    const g = this.push({ kind: "nand", a: lo, b: hi });
    this.hashed.set(key, g);
    return g;
  }

  not(a: Sig): Sig {
    if (a === ZERO) return ONE;
    if (a === ONE) return ZERO;
    const inv = this.notOf.get(a);
    if (inv !== undefined) return inv;
    const g = this.push({ kind: "nand", a, b: a });
    this.notOf.set(g, a);
    this.notOf.set(a, g);
    return g;
  }

  and(a: Sig, b: Sig): Sig {
    return this.not(this.nand(a, b));
  }

  or(a: Sig, b: Sig): Sig {
    return this.nand(this.not(a), this.not(b));
  }

  andAll(xs: Sig[]): Sig {
    return xs.reduce((acc, x) => this.and(acc, x), ONE);
  }

  orAll(xs: Sig[]): Sig {
    return xs.reduce((acc, x) => this.or(acc, x), ZERO);
  }

  xor(a: Sig, b: Sig): Sig {
    const n = this.nand(a, b);
    return this.nand(this.nand(a, n), this.nand(b, n));
  }

  /** sel ? x : y */
  mux(sel: Sig, x: Sig, y: Sig): Sig {
    if (x === y) return x;
    return this.nand(this.nand(sel, x), this.nand(this.not(sel), y));
  }

  /** unsigned bus <= k (k hardwired) */
  leConst(bus: Sig[], k: number): Sig {
    if (k >= 2 ** bus.length - 1) return ONE;
    if (k < 0) return ZERO;
    let r: Sig = ONE; // equal so far => <=
    for (let i = 0; i < bus.length; i++) {
      const na = this.not(bus[i]);
      r = (k >> i) & 1 ? this.or(na, r) : this.and(na, r);
    }
    return r;
  }

  gtConst(bus: Sig[], k: number): Sig {
    return this.not(this.leConst(bus, k));
  }

  /** k <= bus (k hardwired) */
  geConst(bus: Sig[], k: number): Sig {
    return this.gtConst(bus, k - 1);
  }

  ltConst(bus: Sig[], k: number): Sig {
    return this.leConst(bus, k - 1);
  }

  /** bus == k */
  eqConst(bus: Sig[], k: number): Sig {
    if (k < 0 || k >= 2 ** bus.length) return ZERO;
    return this.andAll(bus.map((b, i) => ((k >> i) & 1 ? b : this.not(b))));
  }

  /** unsigned a <= b, both buses of the same width: carry out of b + ~a + 1 */
  leBus(a: Sig[], b: Sig[]): Sig {
    if (a.length !== b.length) throw new Error("width mismatch");
    let c: Sig = ONE;
    for (let i = 0; i < a.length; i++) {
      const x = this.not(a[i]);
      const y = b[i];
      // majority(x, y, c) = (x & y) | (c & (x | y))
      c = this.nand(this.nand(x, y), this.nand(c, this.or(x, y)));
    }
    return c;
  }

  latch(): Sig {
    return this.push({ kind: "latch", d: null });
  }

  setD(q: Sig, d: Sig) {
    const e = this.elems[q - 2 - this.nIn];
    if (!e || e.kind !== "latch") throw new Error(`signal ${q} is not a latch`);
    if (e.d !== null) throw new Error("latch already wired");
    e.d = d;
  }

  build(name: string, outputs: Sig[]): Netlist {
    if (outputs.length < 1) throw new Error("need an output");
    const base = 2 + this.nIn;
    const elemAt = (s: Sig) => (s >= base ? this.elems[s - base] : undefined);

    // liveness
    const live = new Set<number>();
    const stack = [...outputs];
    while (stack.length) {
      const s = stack.pop()!;
      const e = elemAt(s);
      if (!e || live.has(s)) continue;
      live.add(s);
      if (e.kind === "nand") stack.push(e.a, e.b);
      else {
        if (e.d === null) throw new Error("unwired latch");
        stack.push(e.d);
      }
    }

    // Which live NANDs are referenced by another live NAND? Those cannot move to the tail.
    const refByNand = new Set<number>();
    for (const s of live) {
      const e = elemAt(s)!;
      if (e.kind === "nand") refByNand.add(e.a).add(e.b);
    }
    // outputs that are NAND gates nobody else needs (and appear once) can simply move to the end
    const seen = new Set<number>();
    const movable = new Set<number>();
    for (const o of outputs) {
      const e = elemAt(o);
      if (e && e.kind === "nand" && !refByNand.has(o) && !seen.has(o)) movable.add(o);
      seen.add(o);
    }

    type Rec = { op: number; ins: Sig[] }; // ins in *old* numbering, or {new:} via map
    const order: number[] = [...live].filter((s) => !movable.has(s)).sort((x, y) => x - y);
    const newId = new Map<number, number>([
      [0, 0],
      [1, 1],
    ]);
    for (let i = 0; i < this.nIn; i++) newId.set(2 + i, 2 + i);
    const recs: { op: number; a: number; b: number; latchOld?: number }[] = [];
    const emit = (op: number, a: number, b: number, latchOld?: number) => {
      recs.push({ op, a, b, latchOld });
      return base + recs.length - 1;
    };
    for (const s of order) {
      const e = elemAt(s)!;
      if (e.kind === "nand") newId.set(s, emit(OP_NAND, newId.get(e.a)!, newId.get(e.b)!));
      else newId.set(s, emit(OP_LATCH, -1, 0, s)); // d fixed below
    }
    // helper inverters for outputs that need a 2-gate buffer (inputs, constants, latches, shared gates)
    const tail: (() => void)[] = [];
    const used = new Set<number>();
    for (const o of outputs) {
      const e = elemAt(o);
      if (movable.has(o) && !used.has(o)) {
        used.add(o);
        const n = e as { kind: "nand"; a: Sig; b: Sig };
        tail.push(() => newId.set(o, emit(OP_NAND, newId.get(n.a)!, newId.get(n.b)!)));
      } else if (e && e.kind === "nand") {
        tail.push(() => emit(OP_NAND, newId.get(e.a)!, newId.get(e.b)!)); // duplicate the gate
      } else {
        const inv = emit(OP_NAND, newId.get(o)!, newId.get(o)!);
        tail.push(() => emit(OP_NAND, inv, inv));
      }
    }
    // movable outputs may feed latches; they get ids when emitted, so resolve d after the tail
    for (const t of tail) t();
    for (const r of recs) {
      if (r.op === OP_LATCH) {
        const e = elemAt(r.latchOld!) as { kind: "latch"; d: Sig };
        r.a = newId.get(e.d)!;
      }
    }

    const bytes: number[] = [];
    const u24 = (v: number) => bytes.push((v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
    for (const r of recs) {
      bytes.push(r.op);
      u24(r.a);
      if (r.op === OP_NAND) u24(r.b);
    }
    const u8 = Uint8Array.from(bytes);
    const latch = recs.filter((r) => r.op === OP_LATCH).length;
    return {
      name,
      nIn: this.nIn,
      nOut: outputs.length,
      nState: latch,
      nand: recs.length - latch,
      latch,
      gates: recs.length,
      bytes: u8,
      hex: bytesToHex(u8),
    };
  }
}
