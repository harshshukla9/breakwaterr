"use client";

import { useState } from "react";
import { formatUnits, maxUint256 } from "viem";
import { planManagerAbi } from "@sdk/abi.ts";
import { EXIT_RULE } from "@sdk/decode.ts";
import { safeParse } from "@/components/Onboard";
import { TxStatus } from "@/components/ui";
import { erc20Abi, publicClient } from "@/lib/chain";
import { cfg } from "@/lib/config";
import { useAccountData, useMeta } from "@/lib/data";
import { usd } from "@/lib/format";
import { useTx } from "@/lib/tx";
import { useWallet } from "@/lib/wallet";

/** Flow F: withdraw, repay and close-all. None of these pass through a guard circuit (GRD-4). */
export default function ExitPage() {
  const w = useWallet();
  const { meta } = useMeta();
  const acct = useAccountData(w.address, meta);
  const v = acct.data?.view;
  const { tx, run, busy } = useTx(acct.refresh);
  const [wd, setWd] = useState("");
  const [rp, setRp] = useState("");
  const [sell, setSell] = useState(false);

  if (!w.address) return <p className="mut">Connect a wallet to withdraw.</p>;
  if (!meta || !v || !acct.data) return <p className="mut">Loading…</p>;

  const call = (label: string, functionName: "withdraw" | "repay" | "closeAll", args: readonly unknown[]) =>
    run(label, () =>
      w.wallet!.writeContract({
        account: w.wallet!.account!,
        chain: w.wallet!.chain,
        address: cfg.planManager,
        abi: planManagerAbi,
        functionName,
        args: args as never,
      }),
    );

  const wdUnits = wd ? safeParse(wd, meta.usdcDecimals) : undefined;
  const rpUnits = rp ? safeParse(rp, meta.usdcDecimals) : undefined;
  const shortCash = v.debt > v.vaultAssets;

  const repay = async () => {
    // repay pulls USDC from the wallet; make sure the allowance from setup is still there
    const allowance = await publicClient.readContract({ address: meta.usdc, abi: erc20Abi, functionName: "allowance", args: [w.address!, cfg.planManager] });
    if (allowance < rpUnits!) {
      const ok = await run("Allowing USDC repayment", () =>
        w.wallet!.writeContract({ account: w.wallet!.account!, chain: w.wallet!.chain, address: meta.usdc, abi: erc20Abi, functionName: "approve", args: [cfg.planManager, maxUint256] }),
      );
      if (!ok) return;
    }
    await call(`Repaying ${usd(rpUnits! > v.debt ? v.debt : rpUnits!, meta.usdcDecimals)}`, "repay", [rpUnits!]);
  };

  return (
    <div className="stack">
      <div className="notice ok">{EXIT_RULE}</div>
      <div className="grid g2">
        <div className="card stack">
          <h2>Withdraw cash</h2>
          <p className="mut">From the vault to your wallet: {usd(v.vaultAssets, meta.usdcDecimals)} available.</p>
          <div className="row">
            <div className="field">
              <label htmlFor="wd">Amount (USDC)</label>
              <input id="wd" inputMode="decimal" value={wd} onChange={(e) => setWd(e.target.value)} placeholder="0" />
            </div>
            <button className="ghost small" style={{ marginTop: 20 }} onClick={() => setWd(formatUnits(v.vaultAssets, meta.usdcDecimals))}>
              all
            </button>
          </div>
          <button disabled={busy || !wdUnits || wdUnits > v.vaultAssets} onClick={() => call(`Withdrawing ${usd(wdUnits!, meta.usdcDecimals)}`, "withdraw", [wdUnits!])}>
            Withdraw
          </button>
        </div>

        <div className="card stack">
          <h2>Repay</h2>
          <p className="mut">
            Debt {usd(v.debt, meta.usdcDecimals)}, paid from your wallet ({usd(acct.data.usdcBalance, meta.usdcDecimals)}). Any amount at or above the debt
            closes it exactly.
          </p>
          <div className="row">
            <div className="field">
              <label htmlFor="rp">Amount (USDC)</label>
              <input id="rp" inputMode="decimal" value={rp} onChange={(e) => setRp(e.target.value)} placeholder="0" />
            </div>
            <button className="ghost small" style={{ marginTop: 20 }} onClick={() => setRp(formatUnits(v.debt + v.debt / 1000n + 1n, meta.usdcDecimals))} disabled={v.debt === 0n}>
              all
            </button>
          </div>
          <button disabled={busy || !rpUnits || v.debt === 0n || (rpUnits ?? 0n) > acct.data.usdcBalance + 0n} onClick={repay}>
            Repay
          </button>
        </div>
      </div>

      <div className="card stack">
        <h2>Close everything</h2>
        <p className="mut">
          One transaction: repay all debt from vault cash, return your collateral, send all vault cash to your wallet and stop the plan. Your
          bought xStocks are already in your wallet.
        </p>
        {v.debt > 0n && shortCash && (
          <label className="check">
            <input type="checkbox" checked={sell} onChange={(e) => setSell(e.target.checked)} />
            <span>
              Vault cash ({usd(v.vaultAssets, meta.usdcDecimals)}) does not cover the debt ({usd(v.debt, meta.usdcDecimals)}). Sell enough collateral
              to repay the rest.
            </span>
          </label>
        )}
        <div>
          <button className="danger" disabled={busy || (v.debt > 0n && shortCash && !sell)} onClick={() => call("Closing out", "closeAll", [sell])}>
            Close everything
          </button>
        </div>
      </div>
      <TxStatus tx={tx} />
    </div>
  );
}
