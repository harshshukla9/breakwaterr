"use client";

import { useCallback, useEffect, useState } from "react";
import { faucetAbi, publicClient } from "@/lib/chain";
import { cfg, isMockStack } from "@/lib/config";
import { useTx } from "@/lib/tx";
import { useWallet } from "@/lib/wallet";
import { TxStatus } from "./ui";

/** Claim capped test USDC + mock xStocks from TestnetFaucet (Base Sepolia mock stack). */
export function Faucet({ onDone }: { onDone?: () => void }) {
  const w = useWallet();
  const { tx, run, busy } = useTx(onDone);
  const [canClaim, setCanClaim] = useState<boolean>();
  const [readyAt, setReadyAt] = useState<number>();

  const refresh = useCallback(async () => {
    if (!cfg.faucet || !w.address) {
      setCanClaim(undefined);
      return;
    }
    const [ok, ready] = await Promise.all([
      publicClient.readContract({ address: cfg.faucet, abi: faucetAbi, functionName: "canClaim", args: [w.address] }),
      publicClient.readContract({ address: cfg.faucet, abi: faucetAbi, functionName: "readyAt", args: [w.address] }),
    ]);
    setCanClaim(ok);
    setReadyAt(Number(ready));
  }, [w.address]);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 15_000);
    return () => clearInterval(t);
  }, [refresh]);

  if (!isMockStack || !cfg.faucet) return null;

  return (
    <div className="dashboard-card stack">
      <div>
        <h2 style={{ margin: 0 }}>Need demo funds?</h2>
        <p className="dashboard-muted small" style={{ margin: "6px 0 0" }}>
          Claim free test USDC plus mock NVDAx and SPYx so you can deposit, set a plan, and try cash-out on Base Sepolia.
          One claim every 24 hours — these tokens have no real value.
        </p>
      </div>
      <button
        disabled={!w.wallet || busy || canClaim === false}
        onClick={() =>
          run("Claiming test tokens", async () => {
            const hash = await w.wallet!.writeContract({
              account: w.wallet!.account!,
              chain: w.wallet!.chain,
              address: cfg.faucet!,
              abi: faucetAbi,
              functionName: "claim",
            });
            await publicClient.waitForTransactionReceipt({ hash });
            await refresh();
            return hash;
          })
        }
      >
        {canClaim === false && readyAt
          ? `You already claimed — next available ${new Date(readyAt * 1000).toLocaleString()}`
          : "Claim free test USDC + xStocks"}
      </button>
      <TxStatus tx={tx} />
    </div>
  );
}
