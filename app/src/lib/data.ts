"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import { guardRouterAbi, planManagerAbi } from "@sdk/abi.ts";
import { calendarAbi, erc20Abi, feedAbi, oracleAbi, publicClient } from "./chain";
import { cfg, type Asset } from "./config";

const pm = { address: cfg.planManager, abi: planManagerAbi } as const;
const guard = { address: cfg.guardRouter, abi: guardRouterAbi } as const;

/** Runs `fn` now and every `ms`, keeping the last good value. `refresh` re-runs it at once. */
export function usePoll<T>(fn: (() => Promise<T>) | undefined, deps: unknown[], ms = 5000) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    if (!fnRef.current) {
      setData(undefined);
      return;
    }
    let live = true;
    const run = async () => {
      try {
        const v = await fnRef.current!();
        if (live) {
          setData(v);
          setError(undefined);
        }
      } catch (err) {
        if (live) setError(err instanceof Error ? (err as { shortMessage?: string }).shortMessage ?? err.message : String(err));
      }
    };
    void run();
    const t = setInterval(run, ms);
    return () => {
      live = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, ms, !!fn]);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  return { data, error, refresh };
}

export interface ListedAsset extends Asset {
  decimals: number;
  feed: Address;
  heartbeat: number;
  minBuy: bigint;
}

export interface Meta {
  usdc: Address;
  usdcDecimals: number;
  vault: Address;
  market: { loanToken: Address; collateralToken: Address; oracle: Address; irm: Address; lltv: bigint };
  collateral: ListedAsset | undefined;
  collateralDecimals: number;
  processor: Address;
  circuitIds: readonly bigint[];
  netlistHashes: readonly `0x${string}`[];
  maxTick: bigint;
  treasury: Address;
  assets: ListedAsset[];
}

export async function loadMeta(): Promise<Meta> {
  const [usdc, vault, market, processor, circuitIds, netlistHashes, maxTick, treasury] = await Promise.all([
    publicClient.readContract({ ...pm, functionName: "usdc" }),
    publicClient.readContract({ ...pm, functionName: "vault" }),
    publicClient.readContract({ ...pm, functionName: "market" }),
    publicClient.readContract({ ...guard, functionName: "processor" }),
    publicClient.readContract({ ...guard, functionName: "circuitIds" }),
    publicClient.readContract({ ...guard, functionName: "netlistHashes" }),
    publicClient.readContract({ ...pm, functionName: "maxTick" }),
    publicClient.readContract({ ...pm, functionName: "treasury" }),
  ]);
  const usdcDecimals = await publicClient.readContract({ address: usdc, abi: erc20Abi, functionName: "decimals" });
  const assets = await Promise.all(
    cfg.assets.map(async (a): Promise<ListedAsset> => {
      const [feed, heartbeat, decimals, minBuy] = await publicClient.readContract({ ...pm, functionName: "assets", args: [a.address] });
      return { ...a, feed, heartbeat, decimals, minBuy };
    }),
  );
  const collateral = assets.find((a) => a.address.toLowerCase() === market.collateralToken.toLowerCase());
  const collateralDecimals =
    collateral?.decimals ?? (await publicClient.readContract({ address: market.collateralToken, abi: erc20Abi, functionName: "decimals" }));
  return { usdc, usdcDecimals, vault, market, collateral, collateralDecimals, processor, circuitIds, netlistHashes, maxTick, treasury, assets };
}

let metaPromise: Promise<Meta> | undefined;
export function useMeta() {
  const [meta, setMeta] = useState<Meta>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    metaPromise ??= loadMeta();
    metaPromise.then(setMeta, (e) => {
      metaPromise = undefined;
      setError(String(e?.shortMessage ?? e?.message ?? e));
    });
  }, []);
  return { meta, error };
}

/** Chain time, not wall time: on a time-warped fork the app follows the chain. */
export function useChainNow() {
  return usePoll(async () => Number((await publicClient.getBlock()).timestamp), [], 4000).data;
}

export interface Market {
  state: number;
  paused: boolean;
  /** USD per whole token, from each asset's feed. */
  prices: Record<string, number>;
  oraclePrice: bigint;
}

export function useMarket(meta?: Meta) {
  return usePoll(
    meta &&
      (async (): Promise<Market> => {
        const [state, paused, oraclePrice, ...rounds] = await Promise.all([
          publicClient.readContract({ ...guard, functionName: "marketState" }),
          publicClient.readContract({ ...guard, functionName: "paused" }),
          publicClient.readContract({ address: meta.market.oracle, abi: oracleAbi, functionName: "price" }),
          ...meta.assets.map((a) => publicClient.readContract({ address: a.feed, abi: feedAbi, functionName: "latestRoundData" })),
        ]);
        const decs = await Promise.all(meta.assets.map((a) => publicClient.readContract({ address: a.feed, abi: feedAbi, functionName: "decimals" })));
        const prices: Record<string, number> = {};
        meta.assets.forEach((a, i) => {
          const r = rounds[i] as readonly [bigint, bigint, bigint, bigint, bigint];
          prices[a.address.toLowerCase()] = Number(r[1]) / 10 ** decs[i];
        });
        return { state, paused, prices, oraclePrice };
      }),
    [meta],
    5000,
  );
}

export function useAccountData(address: Address | undefined, meta: Meta | undefined) {
  return usePoll(
    address && meta
      ? async () => {
          const [view, usdcBal, ...bals] = await Promise.all([
            publicClient.readContract({ ...pm, functionName: "accountView", args: [address] }),
            publicClient.readContract({ address: meta.usdc, abi: erc20Abi, functionName: "balanceOf", args: [address] }),
            ...meta.assets.map((a) => publicClient.readContract({ address: a.address, abi: erc20Abi, functionName: "balanceOf", args: [address] })),
          ]);
          const balances: Record<string, bigint> = {};
          meta.assets.forEach((a, i) => (balances[a.address.toLowerCase()] = bals[i] as bigint));
          const code = await publicClient.getCode({ address });
          return { view, usdcBalance: usdcBal as bigint, balances, delegated: !!code && code.startsWith("0xef0100") };
        }
      : undefined,
    [address, meta],
    5000,
  );
}

export type AccountData = NonNullable<ReturnType<typeof useAccountData>["data"]>;

/** HolidayCalendar.lookup, cached for the session. */
const flagsCache = new Map<number, { holToday: boolean; holTomorrow: boolean; earlyClose: boolean }>();
export async function dayFlags(day: number) {
  let f = flagsCache.get(day);
  if (!f) {
    const [holToday, holTomorrow, earlyClose] = await publicClient.readContract({
      address: cfg.calendar,
      abi: calendarAbi,
      functionName: "lookup",
      args: [BigInt(day)],
    });
    f = { holToday, holTomorrow, earlyClose };
    flagsCache.set(day, f);
  }
  return f;
}

export interface FeedItem {
  id: string;
  time: number;
  tx: string;
  event: string;
  text: string;
  circuit?: string;
}

/** Activity feed from the indexer (UI-2). */
export function useActivity(address: Address | undefined) {
  return usePoll(
    address && cfg.indexerUrl
      ? async () => {
          const r = await fetch(`${cfg.indexerUrl}/activity?account=${address}&limit=100`);
          if (!r.ok) throw new Error(`indexer ${r.status}`);
          return (await r.json()) as { syncedTo: number; items: FeedItem[] };
        }
      : undefined,
    [address],
    6000,
  );
}
