"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createWalletClient, custom, http, numberToHex, type Address, type EIP1193Provider, type WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { chain } from "./chain";
import { cfg, isLocal } from "./config";

/** anvil's public dev keys: usable only against a local chain. */
export const DEV_ACCOUNTS = [
  { label: "Alice (onboarded, $50 weekly plan)", key: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" },
  { label: "Twin (plain Morpho user, unguarded)", key: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a" },
  { label: "New user (not onboarded)", key: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a" },
] as const;

type Kind = "injected" | "dev";

interface WalletState {
  address?: Address;
  wallet?: WalletClient;
  kind?: Kind;
  /** Wallet can run an atomic batch (EIP-5792 wallet_sendCalls). */
  atomicBatch: boolean;
  /** Local dev account: can sign an EIP-7702 authorization itself. */
  canSign7702: boolean;
  error?: string;
  connecting: boolean;
  hasInjected: boolean;
  connectInjected: () => Promise<void>;
  connectDev: (index: number) => void;
  disconnect: () => void;
}

const Ctx = createContext<WalletState | null>(null);

function injected(): EIP1193Provider | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as { okxwallet?: EIP1193Provider; ethereum?: EIP1193Provider };
  return w.okxwallet ?? w.ethereum;
}

async function ensureChain(p: EIP1193Provider) {
  const hex = numberToHex(cfg.chainId);
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  } catch (err) {
    if ((err as { code?: number }).code !== 4902) throw err;
    await p.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: hex,
          chainName: chain.name,
          nativeCurrency: chain.nativeCurrency,
          rpcUrls: [cfg.rpcUrl],
          blockExplorerUrls: cfg.explorer ? [cfg.explorer] : undefined,
        },
      ],
    });
  }
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<Address>();
  const [wallet, setWallet] = useState<WalletClient>();
  const [kind, setKind] = useState<Kind>();
  const [atomicBatch, setAtomic] = useState(false);
  const [error, setError] = useState<string>();
  const [connecting, setConnecting] = useState(false);
  const [hasInjected, setHasInjected] = useState(false);

  useEffect(() => setHasInjected(!!injected()), []);

  const connectInjected = useCallback(async () => {
    const p = injected();
    if (!p) {
      setError("No wallet found. Install OKX Wallet or another EVM wallet.");
      return;
    }
    setConnecting(true);
    setError(undefined);
    try {
      const [a] = (await p.request({ method: "eth_requestAccounts" })) as Address[];
      await ensureChain(p);
      const w = createWalletClient({ account: a, chain, transport: custom(p) });
      setAddress(a);
      setWallet(w);
      setKind("injected");
      try {
        const caps = (await w.getCapabilities({ account: a, chainId: cfg.chainId })) as { atomic?: { status?: string } };
        setAtomic(caps?.atomic?.status === "supported" || caps?.atomic?.status === "ready");
      } catch {
        setAtomic(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  }, []);

  const connectDev = useCallback((index: number) => {
    if (!isLocal) return;
    const account = privateKeyToAccount(DEV_ACCOUNTS[index].key);
    setWallet(createWalletClient({ account, chain, transport: http(cfg.rpcUrl) }));
    setAddress(account.address);
    setKind("dev");
    setAtomic(false);
    setError(undefined);
  }, []);

  const disconnect = useCallback(() => {
    setAddress(undefined);
    setWallet(undefined);
    setKind(undefined);
  }, []);

  useEffect(() => {
    const p = injected();
    if (!p || kind !== "injected") return;
    const onAccounts = (accs: unknown) => {
      const a = (accs as Address[])[0];
      if (!a) disconnect();
      else {
        setAddress(a);
        setWallet(createWalletClient({ account: a, chain, transport: custom(p) }));
      }
    };
    const onChain = (id: unknown) => {
      if (Number(id) !== cfg.chainId) setError(`Wrong network: switch to ${chain.name}`);
      else setError(undefined);
    };
    p.on("accountsChanged", onAccounts);
    p.on("chainChanged", onChain);
    return () => {
      p.removeListener("accountsChanged", onAccounts);
      p.removeListener("chainChanged", onChain);
    };
  }, [kind, disconnect]);

  const value = useMemo<WalletState>(
    () => ({
      address,
      wallet,
      kind,
      atomicBatch,
      canSign7702: kind === "dev",
      error,
      connecting,
      hasInjected,
      connectInjected,
      connectDev,
      disconnect,
    }),
    [address, wallet, kind, atomicBatch, error, connecting, hasInjected, connectInjected, connectDev, disconnect],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet(): WalletState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet outside WalletProvider");
  return v;
}
