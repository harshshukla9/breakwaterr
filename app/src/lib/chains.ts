/** Shared chain metadata for the app (and mirrored in the keeper). */

export interface ChainMeta {
  name: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  defaultRpc: string;
  defaultExplorer: string;
}

const ETH = { name: "Ether", symbol: "ETH", decimals: 18 } as const;
const OKB = { name: "OKB", symbol: "OKB", decimals: 18 } as const;

export const CHAIN_META: Record<number, ChainMeta> = {
  31337: {
    name: "Local (anvil)",
    nativeCurrency: ETH,
    defaultRpc: "http://127.0.0.1:8545",
    defaultExplorer: "",
  },
  84532: {
    name: "Base Sepolia",
    nativeCurrency: ETH,
    defaultRpc: "https://sepolia.base.org",
    defaultExplorer: "https://sepolia.basescan.org",
  },
  196: {
    name: "X Layer",
    nativeCurrency: OKB,
    defaultRpc: "https://rpc.xlayer.tech",
    defaultExplorer: "https://www.oklink.com/xlayer",
  },
};

export function chainMeta(chainId: number): ChainMeta {
  return (
    CHAIN_META[chainId] ?? {
      name: `Chain ${chainId}`,
      nativeCurrency: ETH,
      defaultRpc: "",
      defaultExplorer: "",
    }
  );
}
