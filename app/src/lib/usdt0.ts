"use client";

import { encodeFunctionData, parseAbi, type Address } from "viem";
import { erc20Abi, publicClient } from "./chain";
import { cfg } from "./config";
import { usePoll, type Meta } from "./data";
import type { Call } from "./onboard";

/**
 * Onboarding with USDT0 (PRD flow A, step 4): swap it to USDC on Uniswap v3 in the same batch as the deposit.
 * Off unless the deployment file has a `usdt0` section. Both tokens have 6 decimals; useUsdt0 checks that.
 */
const SLIPPAGE_BPS = 50n;
/** Never accept less than 99 cents of USDC per USDT0, whatever the pool quotes. */
const FLOOR_BPS = 9_900n;
const BPS = 10_000n;

const quoterAbi = parseAbi([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);
const routerAbi = parseAbi([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
]);

export interface Usdt0State {
  balance: bigint;
  allowance: bigint;
}

/** The account's USDT0 balance and router allowance; undefined when the swap is not available. */
export function useUsdt0(account: Address | undefined, meta: Meta): Usdt0State | undefined {
  const u = cfg.usdt0;
  return usePoll(
    u && account
      ? async () => {
          const [decimals, balance, allowance] = await Promise.all([
            publicClient.readContract({ address: u.token, abi: erc20Abi, functionName: "decimals" }),
            publicClient.readContract({ address: u.token, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
            publicClient.readContract({ address: u.token, abi: erc20Abi, functionName: "allowance", args: [account, u.router] }),
          ]);
          if (decimals !== meta.usdcDecimals) throw new Error("USDT0 and USDC decimals differ");
          return { balance, allowance };
        }
      : undefined,
    [account, meta],
    10_000,
  ).data;
}

export interface Usdt0Quote {
  /** The input this quote is for. Compare it with the current input before using `minOut`. */
  amountIn: bigint;
  /** USDC the swap must return, or it reverts. */
  minOut: bigint;
  /** False when the pool pays less than the floor, so the swap would revert. */
  ok: boolean;
}

export function minUsdcOut(amountIn: bigint, quoted: bigint): { minOut: bigint; ok: boolean } {
  const floor = (amountIn * FLOOR_BPS) / BPS;
  const withSlippage = (quoted * (BPS - SLIPPAGE_BPS)) / BPS;
  return { minOut: withSlippage > floor ? withSlippage : floor, ok: quoted >= floor };
}

export async function quoteUsdt0(meta: Meta, amountIn: bigint): Promise<Usdt0Quote> {
  const u = cfg.usdt0!;
  const { result } = await publicClient.simulateContract({
    address: u.quoter,
    abi: quoterAbi,
    functionName: "quoteExactInputSingle",
    args: [{ tokenIn: u.token, tokenOut: meta.usdc, amountIn, fee: u.fee, sqrtPriceLimitX96: 0n }],
  });
  return { amountIn, ...minUsdcOut(amountIn, result[0]) };
}

/** Approves exactly `amountIn` when needed, then swaps it to USDC for the account itself. */
export function usdt0Calls(meta: Meta, account: Address, state: Usdt0State, q: Usdt0Quote): Call[] {
  const u = cfg.usdt0!;
  const calls: Call[] = [];
  if (state.allowance < q.amountIn) {
    calls.push({
      to: u.token,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [u.router, q.amountIn] }),
      label: "Let Uniswap take the USDT0 you are converting",
    });
  }
  calls.push({
    to: u.router,
    data: encodeFunctionData({
      abi: routerAbi,
      functionName: "exactInputSingle",
      args: [
        {
          tokenIn: u.token,
          tokenOut: meta.usdc,
          fee: u.fee,
          recipient: account,
          amountIn: q.amountIn,
          amountOutMinimum: q.minOut,
          sqrtPriceLimitX96: 0n,
        },
      ],
    }),
    label: "Convert USDT0 to USDC on Uniswap",
  });
  return calls;
}
