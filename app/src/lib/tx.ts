"use client";

import { useCallback, useState } from "react";
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError, type Hash } from "viem";
import { publicClient } from "./chain";

export interface TxState {
  label: string;
  state: "pending" | "done" | "failed";
  hash?: Hash;
  error?: string;
}

/** Plain words for the contract errors a user can hit. */
const ERRORS: Record<string, string> = {
  GuardDenied: "LeverageGuard denied this borrow: it would go over the cap for the current market state.",
  BadPlan: "The plan is not valid: check weights, amount and the minimum buy per asset.",
  BadConfig: "Those limits are not allowed (the session can be 90 days at most).",
  InsufficientCash: "Not enough cash in the vault to repay. Close with \"sell collateral\" instead.",
  NoPlan: "There is no plan on this account.",
  NotDue: "This buy is not due yet.",
  SessionExpired: "Keeper access has expired. Set your limits again.",
  InsufficientGas: "The transaction ran out of gas inside a guard check. Retry with a higher gas limit.",
};

/** Turn wallet / RPC / viem failures into a readable string (never "[object Object]"). */
export function explain(err: unknown): string {
  if (err instanceof BaseError) {
    if (err.walk((e) => e instanceof UserRejectedRequestError)) return "Cancelled in the wallet.";
    const r = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) {
      const name = r.data?.errorName;
      if (name && ERRORS[name]) return ERRORS[name];
      if (name) return `Reverted: ${name}`;
      if (r.reason) return `Reverted: ${r.reason}`;
    }
    return err.shortMessage || err.message;
  }
  if (err instanceof Error) return err.message || err.name;
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const o = err as { shortMessage?: unknown; message?: unknown; reason?: unknown; code?: unknown; data?: unknown };
    const msg = [o.shortMessage, o.message, o.reason].find((v) => typeof v === "string" && v.length > 0);
    if (typeof msg === "string") return msg;
    if (o.code !== undefined) {
      try {
        return `Wallet error ${String(o.code)}: ${JSON.stringify(err)}`;
      } catch {
        return `Wallet error ${String(o.code)}`;
      }
    }
    try {
      return JSON.stringify(err);
    } catch {
      /* fall through */
    }
  }
  return String(err);
}

/** Runs a step (returning a tx hash), waits for the receipt and reports progress. */
export function useTx(onDone?: () => void) {
  const [tx, setTx] = useState<TxState>();
  const run = useCallback(
    async (label: string, send: () => Promise<Hash | undefined>) => {
      setTx({ label, state: "pending" });
      try {
        const hash = await send();
        if (hash) {
          setTx({ label, state: "pending", hash });
          const r = await publicClient.waitForTransactionReceipt({ hash });
          if (r.status !== "success") throw new Error("Transaction reverted");
        }
        setTx({ label, state: "done", hash });
        onDone?.();
        return true;
      } catch (err) {
        setTx({ label, state: "failed", error: explain(err) });
        return false;
      }
    },
    [onDone],
  );
  return { tx, run, busy: tx?.state === "pending", clear: () => setTx(undefined) };
}
