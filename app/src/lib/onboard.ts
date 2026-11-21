"use client";

import { encodeFunctionData, maxUint256, type Address, type Hash, type Hex, type WalletClient } from "viem";
import { accountAbi, planManagerAbi } from "@sdk/abi.ts";
import { erc20Abi, morphoAbi, publicClient } from "./chain";
import { cfg } from "./config";
import type { Meta } from "./data";

export interface Call {
  to: Address;
  data: Hex;
  label: string;
}

export interface OnboardInput {
  deposit: bigint;
  maxPerTick: bigint;
  profile: number;
  expiry: bigint;
}

/**
 * The onboarding batch (flow A): allowances for PlanManager, Morpho authorization (borrowing profiles only),
 * the account's own keeper limits, and the first deposit into the vault. The account keeps custody throughout;
 * each permission can be revoked directly at the token or at Morpho.
 */
export function onboardCalls(meta: Meta, input: OnboardInput, current?: { usdcAllowance: bigint }): Call[] {
  const pm = cfg.planManager;
  const calls: Call[] = [];
  if (!current || current.usdcAllowance < input.deposit) {
    calls.push({ to: meta.usdc, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [pm, maxUint256] }), label: "Let Breakwater move USDC you deposit or repay" });
  }
  calls.push({ to: meta.vault, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [pm, maxUint256] }), label: "Let Breakwater withdraw vault cash for buys and repayments" });
  if (input.profile > 0) {
    calls.push({ to: meta.market.collateralToken, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [pm, maxUint256] }), label: "Let Breakwater supply your xStock as collateral when you cash out" });
    calls.push({ to: cfg.morpho, data: encodeFunctionData({ abi: morphoAbi, functionName: "setAuthorization", args: [pm, true] }), label: "Let Breakwater borrow and trim on Morpho for this account" });
  }
  calls.push({
    to: pm,
    data: encodeFunctionData({ abi: planManagerAbi, functionName: "configure", args: [input.expiry, input.maxPerTick, input.profile] }),
    label: "Set your keeper limits",
  });
  if (input.deposit > 0n) {
    calls.push({ to: pm, data: encodeFunctionData({ abi: planManagerAbi, functionName: "deposit", args: [input.deposit] }), label: "Deposit into the yield vault" });
  }
  return calls;
}

export type Strategy = "7702" | "batch" | "sequential";

/**
 * Sends the calls as one unit where the wallet allows it:
 *  - "7702": sign an EIP-7702 delegation to BreakwaterAccount and run execute() on the EOA itself (one signature
 *    plus one transaction). Used where the app holds the key (local dev accounts).
 *  - "batch": EIP-5792 wallet_sendCalls with atomic execution; the wallet uses its own 7702 delegate.
 *  - "sequential": one transaction per call, for wallets with neither.
 */
export async function sendCalls(
  wallet: WalletClient,
  strategy: Strategy,
  calls: Call[],
  onStep?: (i: number, n: number, label: string) => void,
): Promise<Hash | undefined> {
  const account = wallet.account!;
  if (strategy === "7702") {
    const code = await publicClient.getCode({ address: account.address });
    const delegatedTo = code && code.startsWith("0xef0100") ? (`0x${code.slice(8, 48)}` as Address) : undefined;
    const authorizationList =
      delegatedTo?.toLowerCase() === cfg.account.toLowerCase()
        ? undefined
        : [await wallet.signAuthorization({ account, contractAddress: cfg.account, executor: "self" })];
    onStep?.(1, 1, "Delegate and run the batch");
    return wallet.writeContract({
      account,
      chain: wallet.chain,
      address: account.address,
      abi: accountAbi,
      functionName: "execute",
      args: [calls.map((c) => ({ target: c.to, value: 0n, data: c.data }))],
      authorizationList,
    });
  }
  if (strategy === "batch") {
    onStep?.(1, 1, "Approve the batch in your wallet");
    const { id } = await wallet.sendCalls({ account, chain: wallet.chain, calls: calls.map((c) => ({ to: c.to, data: c.data })), forceAtomic: true });
    const status = await wallet.waitForCallsStatus({ id });
    if (status.status !== "success") throw new Error(`Batch ${status.status}`);
    return status.receipts?.[status.receipts.length - 1]?.transactionHash;
  }
  let last: Hash | undefined;
  for (let i = 0; i < calls.length; i++) {
    onStep?.(i + 1, calls.length, calls[i].label);
    last = await wallet.sendTransaction({ account, chain: wallet.chain, to: calls[i].to, data: calls[i].data });
    const r = await publicClient.waitForTransactionReceipt({ hash: last });
    if (r.status !== "success") throw new Error(`Step ${i + 1} reverted: ${calls[i].label}`);
  }
  return last;
}
