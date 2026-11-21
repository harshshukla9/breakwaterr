import { createPublicClient, defineChain, http, parseAbi } from "viem";
import { cfg } from "./config";

export const chain = defineChain({
  id: cfg.chainId,
  name: cfg.chainId === 196 ? "X Layer" : cfg.chainId === 31337 ? "Local (anvil)" : `Chain ${cfg.chainId}`,
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: [cfg.rpcUrl] } },
  blockExplorers: cfg.explorer ? { default: { name: "Explorer", url: cfg.explorer } } : undefined,
});

export const publicClient = createPublicClient({ chain, transport: http(cfg.rpcUrl) });

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address, address) view returns (uint256)",
  "function approve(address, uint256) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
]);
export const vaultAbi = parseAbi(["function asset() view returns (address)"]);
export const morphoAbi = parseAbi([
  "function setAuthorization(address authorized, bool newIsAuthorized)",
  "function isAuthorized(address authorizer, address authorized) view returns (bool)",
]);
export const feedAbi = parseAbi([
  "function decimals() view returns (uint8)",
  "function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)",
]);
export const oracleAbi = parseAbi(["function price() view returns (uint256)"]);
export const calendarAbi = parseAbi(["function lookup(uint256 day) view returns (bool, bool, bool)"]);
