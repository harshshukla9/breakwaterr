import type { Address } from "viem";

export interface Asset {
  address: Address;
  symbol: string;
}

/** Uniswap v3 pool used to turn USDT0 into USDC during onboarding. */
export interface Usdt0Config {
  token: Address;
  router: Address;
  quoter: Address;
  fee: number;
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
  /** Testnet faucet (Base Sepolia mock stack); empty on local/mainnet without one. */
  faucet?: Address;
  assets: Asset[];
  indexerUrl: string;
  keeperUrl: string;
  dewebUrl: string;
  /**
   * Largest first deposit this app offers, in USDC; 0 means no limit. The contracts do not enforce it, so it
   * protects users of this app from a large mistake but does not cap what an account can hold.
   */
  maxDepositUsd: number;
  usdt0?: Usdt0Config | null;
  /** "mock-stack" on Base Sepolia public demo. */
  mode?: string;
}

export const cfg: AppConfig = JSON.parse(process.env.NEXT_PUBLIC_BW_CONFIG ?? "{}");
export const isLocal = cfg.chainId === 31337;
export const isBaseSepolia = cfg.chainId === 84532;
export const isMockStack = cfg.mode === "mock-stack" || isBaseSepolia;

export const explorerTx = (h: string) => (cfg.explorer ? `${cfg.explorer}/tx/${h}` : "");
export const explorerAddr = (a: string) => (cfg.explorer ? `${cfg.explorer}/address/${a}` : "");
