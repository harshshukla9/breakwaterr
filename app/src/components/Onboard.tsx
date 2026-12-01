"use client";

import { useMemo, useState } from "react";
import { parseAbi, parseUnits } from "viem";
import { PROFILES } from "@sdk/decode.ts";
import { publicClient } from "@/lib/chain";
import { cfg, isLocal, isMockStack } from "@/lib/config";
import { usePoll, type AccountData, type Meta } from "@/lib/data";
import { usd } from "@/lib/format";
import { onboardCalls, sendCalls, type Strategy } from "@/lib/onboard";
import { useTx } from "@/lib/tx";
import { quoteUsdt0, usdt0Calls, useUsdt0 } from "@/lib/usdt0";
import { useWallet } from "@/lib/wallet";
import { Faucet } from "./Faucet";
import { TxStatus } from "./ui";

const mockMintAbi = parseAbi(["function mint(address to, uint256 amount)"]);

/** Flow A: one batch sets allowances, keeper limits and the first deposit. */
export function Onboard({ meta, data, now, onDone }: { meta: Meta; data: AccountData; now?: number; onDone: () => void }) {
  const w = useWallet();
  const [deposit, setDeposit] = useState("200");
  const [cap, setCap] = useState("100");
  const [profile, setProfile] = useState(1);
  const [swapIn, setSwapIn] = useState("");
  const [step, setStep] = useState<string>();
  const { tx, run, busy } = useTx(onDone);

  const strategy: Strategy = w.canSign7702 ? "7702" : w.atomicBatch ? "batch" : "sequential";
  const dep = safeParse(deposit, meta.usdcDecimals);
  const capUnits = safeParse(cap, meta.usdcDecimals);

  // Optional USDT0 conversion. A quote only counts while it matches the amount on screen.
  const usdt0 = useUsdt0(w.address, meta);
  const swapUnits = usdt0 && swapIn.trim() ? safeParse(swapIn, meta.usdcDecimals) : 0n;
  const quoted = usePoll(
    usdt0 && swapUnits !== undefined && swapUnits > 0n ? () => quoteUsdt0(meta, swapUnits) : undefined,
    [meta, swapUnits?.toString()],
    15_000,
  );
  const quote = quoted.data && quoted.data.amountIn === swapUnits ? quoted.data : undefined;
  const swapping = swapUnits !== 0n;
  const swapTooMuch = !!usdt0 && swapUnits !== undefined && swapUnits > usdt0.balance;
  const swapReady = !swapping || (!!quote?.ok && !swapTooMuch);

  const calls = useMemo(
    () =>
      now === undefined
        ? []
        : [
            ...(usdt0 && quote && w.address ? usdt0Calls(meta, w.address, usdt0, quote) : []),
            ...onboardCalls(meta, { deposit: dep ?? 0n, maxPerTick: capUnits ?? 0n, profile, expiry: BigInt(now + 89 * 86400) }),
          ],
    [meta, dep, capUnits, profile, now, usdt0, quote, w.address],
  );
  // Only the swap's guaranteed minimum counts, so the deposit cannot fail because of slippage.
  const tooMuch = dep !== undefined && dep > data.usdcBalance + (swapping ? (quote?.minOut ?? 0n) : 0n);
  const overLimit = cfg.maxDepositUsd > 0 && dep !== undefined && dep > parseUnits(String(cfg.maxDepositUsd), meta.usdcDecimals);
  const capTooHigh = capUnits !== undefined && capUnits > meta.maxTick;
  const ok = dep !== undefined && capUnits !== undefined && capUnits > 0n && !tooMuch && !overLimit && swapReady && !capTooHigh && now !== undefined;

  return (
    <div className="stack">
      {isMockStack && <Faucet onDone={onDone} />}
      <div className="dashboard-card stack">
        <h2>Start your Breakwater account</h2>
        <p className="mut">
          In one {strategy === "sequential" ? `set of ${calls.length} transactions` : "signature"} you’ll deposit USDC into
          the {isMockStack ? "demo" : "Morpho"} vault (it earns yield until each buy) and set how much the keeper may spend.
          You keep custody — Breakwater only gets allowances you can revoke anytime.
        </p>
        <div className="row">
          <div className="field">
            <label htmlFor="dep">Deposit (USDC)</label>
            <input id="dep" inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} />
            <div className="small mut">
              Wallet: {usd(data.usdcBalance, meta.usdcDecimals)}
              {cfg.maxDepositUsd > 0 && <> · up to ${cfg.maxDepositUsd.toLocaleString("en-US")} while unaudited</>}
            </div>
          </div>
          {usdt0 && usdt0.balance > 0n && (
            <div className="field">
              <label htmlFor="usdt0">Convert USDT0 to USDC first (optional)</label>
              <input id="usdt0" inputMode="decimal" placeholder="0" value={swapIn} onChange={(e) => setSwapIn(e.target.value)} />
              <div className="small mut">
                Wallet: {usd(usdt0.balance, meta.usdcDecimals)} USDT0
                {quote?.ok && <> · you get at least {usd(quote.minOut, meta.usdcDecimals)} USDC</>}
              </div>
            </div>
          )}
          <div className="field">
            <label htmlFor="cap">Most the keeper may spend per buy</label>
            <input id="cap" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />
            <div className="small mut">TradeGuard enforces it. Up to {usd(meta.maxTick, meta.usdcDecimals)}.</div>
          </div>
        </div>
        <div>
          <label>Risk profile</label>
          <div className="seg" role="radiogroup">
            {PROFILES.map((p, i) => (
              <button key={p} className={profile === i ? "on" : ""} onClick={() => setProfile(i)} role="radio" aria-checked={profile === i}>
                {p}
              </button>
            ))}
          </div>
          <p className="small mut" style={{ marginTop: 6 }}>
            {profile === 0
              ? "Safe: buys only, never borrows."
              : profile === 1
                ? "Balanced: you may cash out up to 35% LTV on weekdays; LeverageGuard trims to 25% before weekends and holidays."
                : "Boost: borrow to buy more of your xStock, up to 1.3x exposure (23% LTV) while the market is open; trimmed to 15% before weekends and holidays."}
          </p>
        </div>
        <details>
          <summary className="small">What you sign ({calls.length} calls)</summary>
          <ol className="small mut">
            {calls.map((c, i) => (
              <li key={i}>
                {c.label} <code>{c.to}</code>
              </li>
            ))}
          </ol>
          <p className="small mut">
            {strategy === "7702"
              ? "Sent as one EIP-7702 transaction: your address delegates to BreakwaterAccount, which can only be called by you."
              : strategy === "batch"
                ? "Sent as one atomic batch (EIP-5792) through your wallet."
                : "Your wallet does not support batching, so each call is its own transaction."}{" "}
            Keeper access ends after 89 days or when you revoke it.
          </p>
        </details>
        {tooMuch && (
          <div className="notice warn">
            {swapping ? "That is more USDC than you will have after converting." : "That is more USDC than your wallet holds."}
          </div>
        )}
        {overLimit && (
          <div className="notice warn">
            This app accepts first deposits of up to ${cfg.maxDepositUsd.toLocaleString("en-US")} while the contracts are unaudited.
          </div>
        )}
        {swapTooMuch && <div className="notice warn">That is more USDT0 than your wallet holds.</div>}
        {swapping && quote && !quote.ok && (
          <div className="notice warn">Uniswap is paying less than 99 cents per USDT0 right now, so converting is off.</div>
        )}
        {swapping && quoted.error && <div className="notice warn">Could not get a USDT0 price: {quoted.error}</div>}
        {capTooHigh && <div className="notice warn">The guard cannot express a cap above {usd(meta.maxTick, meta.usdcDecimals)}.</div>}
        <div className="row">
          <button
            disabled={!ok || busy || !w.wallet}
            onClick={() =>
              run("Setting up your account", () =>
                sendCalls(w.wallet!, strategy, calls, (i, n, label) => setStep(n > 1 ? `Step ${i} of ${n}: ${label}` : label)),
              )
            }
          >
            Set up and deposit
          </button>
          {isLocal && (
            <button
              className="ghost"
              disabled={busy}
              onClick={() =>
                run("Minting 2,000 test USDC", async () => {
                  const hash = await w.wallet!.writeContract({
                    account: w.wallet!.account!,
                    chain: w.wallet!.chain,
                    address: meta.usdc,
                    abi: mockMintAbi,
                    functionName: "mint",
                    args: [w.address!, parseUnits("2000", meta.usdcDecimals)],
                  });
                  await publicClient.waitForTransactionReceipt({ hash });
                  return hash;
                })
              }
            >
              Mint test USDC (local only)
            </button>
          )}
        </div>
        {busy && step && <div className="small mut">{step}</div>}
        <TxStatus tx={tx} />
      </div>
    </div>
  );
}

export function safeParse(v: string, decimals: number): bigint | undefined {
  try {
    if (!/^\d*\.?\d*$/.test(v.trim()) || v.trim() === "") return undefined;
    return parseUnits(v.trim(), decimals);
  } catch {
    return undefined;
  }
}
