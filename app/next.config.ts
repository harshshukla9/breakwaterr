import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// The app is a static export: every address comes from a deployment file read at build time.
//   BREAKWATER_DEPLOYMENT=../deployments/base-sepolia.json npm run build
// Defaults to the local anvil stack written by contracts/script/DeployLocal.s.sol.
const root = path.join(__dirname, "..");
const depPath = process.env.BREAKWATER_DEPLOYMENT ?? path.join(root, "deployments", "local.json");
const dep = existsSync(depPath) ? JSON.parse(readFileSync(depPath, "utf8")) : {};
const chainId = Number(dep.chainId ?? 196);
const local = chainId === 31337;
const baseSepolia = chainId === 84532;

const defaultRpc = local
  ? "http://127.0.0.1:8545"
  : baseSepolia
    ? "https://sepolia.base.org"
    : "https://rpc.xlayer.tech";
const defaultExplorer = local ? "" : baseSepolia ? "https://sepolia.basescan.org" : "https://www.oklink.com/xlayer";

// The keeper is a separate service: a static export cannot proxy to it, so the browser calls it directly.
// Set NEXT_PUBLIC_KEEPER_URL in Vercel (Production and Preview), or keeperUrl in the deployment file.
const keeperUrl: string = (
  process.env.BREAKWATER_KEEPER ??
  (process.env.NEXT_PUBLIC_KEEPER_URL || dep.keeperUrl || (local ? "http://localhost:8080" : ""))
).replace(/\/+$/, "");

const config = {
  chainId,
  rpcUrl: process.env.BREAKWATER_RPC ?? dep.rpcUrl ?? defaultRpc,
  explorer: dep.explorer ?? defaultExplorer,
  planManager: dep.planManager ?? "",
  guardRouter: dep.guardRouter ?? "",
  calendar: dep.calendar ?? "",
  account: dep.breakwaterAccount ?? "",
  morpho: dep.morpho ?? "",
  faucet: dep.faucet ?? "",
  mode: dep.mode ?? (baseSepolia ? "mock-stack" : ""),
  assets:
    dep.assets ??
    [dep.nvda && { address: dep.nvda, symbol: "NVDAx" }, dep.spy && { address: dep.spy, symbol: "SPYx" }].filter(Boolean),
  keeperUrl,
  // A keeper on one public URL (e.g. Fly) serves /activity as well as /market/*.
  indexerUrl: (process.env.BREAKWATER_INDEXER ?? (dep.indexerUrl || (local ? "http://localhost:8090" : keeperUrl))).replace(/\/+$/, ""),
  dewebUrl: dep.dewebUrl ?? "",
  maxDepositUsd: Number(dep.maxDepositUsd ?? 0),
  usdt0: dep.usdt0 ?? null,
};

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true, qualities: [75, 90] },
  env: { NEXT_PUBLIC_BW_CONFIG: JSON.stringify(config) },
  turbopack: { root },
  outputFileTracingRoot: root,
};

export default nextConfig;
