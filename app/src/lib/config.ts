import type { Address } from "viem";

export interface Asset {
  address: Address;
  symbol: string;
}

export interface AppConfig {
  chainId: number;
  rpcUrl: string;
  explorer: string;
  planManager: Address;
  guardRouter: Address;
  calendar: Address;
  /** BreakwaterAccount, the EIP-7702 delegate. */
  account: Address;
  morpho: Address;
  assets: Asset[];
  indexerUrl: string;
  keeperUrl: string;
  dewebUrl: string;
}

export const cfg: AppConfig = JSON.parse(process.env.NEXT_PUBLIC_BW_CONFIG ?? "{}");
export const isLocal = cfg.chainId === 31337;

export const explorerTx = (h: string) => (cfg.explorer ? `${cfg.explorer}/tx/${h}` : "");
export const explorerAddr = (a: string) => (cfg.explorer ? `${cfg.explorer}/address/${a}` : "");
