"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createWalletClient, custom, http, numberToHex, type Address, type EIP1193Provider, type WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { chain } from "./chain";
import { cfg, isLocal } from "./config";
import { explain } from "./tx";

/** anvil's public dev keys: usable only against a local chain. */
export const DEV_ACCOUNTS = [
  { label: "Alice (onboarded, $50 weekly plan)", key: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" },
  { label: "Twin (plain Morpho user, unguarded)", key: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a" },
  { label: "New user (not onboarded)", key: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a" },
] as const;

type Kind = "injected" | "dev";

/** Discovered browser wallet (EIP-6963 or legacy window.ethereum). */
export interface InjectedWallet {
  rdns: string;
  name: string;
  icon?: string;
  provider: EIP1193Provider;
}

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
  /** Available injected wallets (MetaMask, Rabby, Coinbase, OKX, …). */
  injectedWallets: InjectedWallet[];
  /** Connect a specific discovered wallet, or the default injected provider. */
  connectInjected: (wallet?: InjectedWallet) => Promise<boolean>;
  /** Returns true when the local anvil account is connected. */
  connectDev: (index: number) => boolean;
  disconnect: () => void;
}

const Ctx = createContext<WalletState | null>(null);

type EthereumLike = EIP1193Provider & {
  providers?: EIP1193Provider[];
  isMetaMask?: boolean;
  isCoinbaseWallet?: boolean;
  isRabby?: boolean;
  isBraveWallet?: boolean;
  isOkxWallet?: boolean;
  isOKExWallet?: boolean;
};

function legacyProviders(): InjectedWallet[] {
  if (typeof window === "undefined") return [];
  const eth = (window as unknown as { ethereum?: EthereumLike }).ethereum;
  if (!eth) return [];

  const list: EthereumLike[] = eth.providers?.length ? eth.providers : [eth];
  const out: InjectedWallet[] = [];
  const seen = new Set<EIP1193Provider>();

  for (const p of list) {
    if (!p || seen.has(p)) continue;
    seen.add(p);
    let name = "Browser wallet";
    let rdns = "browser.ethereum";
    if (p.isRabby) {
      name = "Rabby";
      rdns = "io.rabby";
    } else if (p.isCoinbaseWallet) {
      name = "Coinbase Wallet";
      rdns = "com.coinbase.wallet";
    } else if (p.isMetaMask && !p.isBraveWallet) {
      name = "MetaMask";
      rdns = "io.metamask";
    } else if (p.isBraveWallet) {
      name = "Brave Wallet";
      rdns = "com.brave.wallet";
    } else if (p.isOkxWallet || p.isOKExWallet) {
      name = "OKX Wallet";
      rdns = "com.okex.wallet";
    }
    out.push({ rdns, name, provider: p });
  }
  return out;
}

function mergeWallets(eip6963: InjectedWallet[], legacy: InjectedWallet[]): InjectedWallet[] {
  const byRdns = new Map<string, InjectedWallet>();
  const byProvider = new Map<EIP1193Provider, InjectedWallet>();
  for (const w of [...eip6963, ...legacy]) {
    if (byRdns.has(w.rdns) || byProvider.has(w.provider)) continue;
    byRdns.set(w.rdns, w);
    byProvider.set(w.provider, w);
  }
  // Prefer common wallets first; OKX is not privileged.
  const rank = (rdns: string) => {
    if (rdns.includes("metamask")) return 0;
    if (rdns.includes("rabby")) return 1;
    if (rdns.includes("coinbase")) return 2;
    if (rdns.includes("brave")) return 3;
    if (rdns.includes("okex") || rdns.includes("okx")) return 90;
    return 50;
  };
  return [...byRdns.values()].sort((a, b) => rank(a.rdns) - rank(b.rdns) || a.name.localeCompare(b.name));
}

async function ensureChain(p: EIP1193Provider) {
  const hex = numberToHex(cfg.chainId);
  const rpc = cfg.rpcUrl;
  if (!rpc || (!rpc.startsWith("https://") && !isLocal)) {
    throw new Error(`Wallet needs an HTTPS RPC URL to add ${chain.name}.`);
  }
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
          rpcUrls: [rpc],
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
  const [injectedWallets, setInjectedWallets] = useState<InjectedWallet[]>([]);
  const [activeProvider, setActiveProvider] = useState<EIP1193Provider>();

  useEffect(() => {
    const discovered: InjectedWallet[] = [];
    const onAnnounce = (event: Event) => {
      const detail = (event as CustomEvent<{ info: { uuid: string; name: string; icon: string; rdns: string }; provider: EIP1193Provider }>).detail;
      if (!detail?.provider || !detail.info) return;
      discovered.push({
        rdns: detail.info.rdns,
        name: detail.info.name,
        icon: detail.info.icon,
        provider: detail.provider,
      });
      setInjectedWallets(mergeWallets(discovered, legacyProviders()));
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    setInjectedWallets(mergeWallets(discovered, legacyProviders()));
    const t = setTimeout(() => setInjectedWallets(mergeWallets(discovered, legacyProviders())), 300);
    return () => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      clearTimeout(t);
    };
  }, []);

  const connectInjected = useCallback(async (chosen?: InjectedWallet): Promise<boolean> => {
    const list = mergeWallets([], injectedWallets.length ? injectedWallets : legacyProviders());
    const target = chosen ?? list[0];
    const p = target?.provider;
    if (!p) {
      setError(
        isLocal
          ? "No browser wallet found. On the local stack, pick an anvil account below."
          : "No wallet found. Install MetaMask, Rabby, Coinbase Wallet, or any EIP-1193 wallet.",
      );
      return false;
    }
    setConnecting(true);
    setError(undefined);
    try {
      const [a] = (await p.request({ method: "eth_requestAccounts" })) as Address[];
      if (!a) throw new Error("No account returned from the wallet.");
      await ensureChain(p);
      const w = createWalletClient({ account: a, chain, transport: custom(p) });
      setAddress(a);
      setWallet(w);
      setKind("injected");
      setActiveProvider(p);
      try {
        const caps = (await w.getCapabilities({ account: a, chainId: cfg.chainId })) as { atomic?: { status?: string } };
        setAtomic(caps?.atomic?.status === "supported" || caps?.atomic?.status === "ready");
      } catch {
        setAtomic(false);
      }
      return true;
    } catch (err) {
      const msg = explain(err);
      setError(
        isLocal
          ? `${msg} For local anvil, use Alice / Twin / New user below instead of a browser wallet.`
          : msg,
      );
      return false;
    } finally {
      setConnecting(false);
    }
  }, [injectedWallets]);

  const connectDev = useCallback((index: number): boolean => {
    if (!isLocal) return false;
    if (!cfg.rpcUrl) {
      setError("Local RPC URL is missing. Restart with npm run dev so the app picks up anvil.");
      return false;
    }
    try {
      const account = privateKeyToAccount(DEV_ACCOUNTS[index].key);
      setWallet(createWalletClient({ account, chain, transport: http(cfg.rpcUrl) }));
      setAddress(account.address);
      setKind("dev");
      setAtomic(false);
      setActiveProvider(undefined);
      setError(undefined);
      return true;
    } catch (err) {
      setError(explain(err));
      return false;
    }
  }, []);

  const disconnect = useCallback(() => {
    setAddress(undefined);
    setWallet(undefined);
    setKind(undefined);
    setActiveProvider(undefined);
  }, []);

  useEffect(() => {
    const p = activeProvider;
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
      const n = typeof id === "string" ? Number.parseInt(id, 16) : Number(id);
      if (n !== cfg.chainId) setError(`Wrong network: switch to ${chain.name}`);
      else setError(undefined);
    };
    p.on?.("accountsChanged", onAccounts);
    p.on?.("chainChanged", onChain);
    return () => {
      p.removeListener?.("accountsChanged", onAccounts);
      p.removeListener?.("chainChanged", onChain);
    };
  }, [kind, disconnect, activeProvider]);

  const value = useMemo<WalletState>(
    () => ({
      address,
      wallet,
      kind,
      atomicBatch,
      canSign7702: kind === "dev",
      error,
      connecting,
      hasInjected: injectedWallets.length > 0,
      injectedWallets,
      connectInjected,
      connectDev,
      disconnect,
    }),
    [address, wallet, kind, atomicBatch, error, connecting, injectedWallets, connectInjected, connectDev, disconnect],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet(): WalletState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet outside WalletProvider");
  return v;
}
