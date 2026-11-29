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
    <div className="card stack">
      <h2 style={{ margin: 0 }}>Get test tokens</h2>
      <p className="mut small">
        Demo USDC, NVDAx and SPYx on Base Sepolia (mock Morpho / DEX). Claim once every 24 hours. Not real money or stocks.
      </p>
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
          ? `Next claim ${new Date(readyAt * 1000).toLocaleString()}`
          : "Get test USDC + xStocks"}
      </button>
      <TxStatus tx={tx} />
    </div>
  );
}
