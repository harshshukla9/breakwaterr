import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// The app is a static export: every address comes from a deployment file read at build time.
//   BREAKWATER_DEPLOYMENT=../deployments/xlayer.json npm run build
// Defaults to the local anvil stack written by contracts/script/DeployLocal.s.sol.
const root = path.join(__dirname, "..");
const depPath = process.env.BREAKWATER_DEPLOYMENT ?? path.join(root, "deployments", "local.json");
const dep = existsSync(depPath) ? JSON.parse(readFileSync(depPath, "utf8")) : {};
const local = dep.chainId === 31337;

const config = {
  chainId: dep.chainId ?? 196,
  rpcUrl: process.env.BREAKWATER_RPC ?? dep.rpcUrl ?? (local ? "http://127.0.0.1:8545" : "https://rpc.xlayer.tech"),
  explorer: dep.explorer ?? (local ? "" : "https://www.oklink.com/xlayer"),
  planManager: dep.planManager ?? "",
  guardRouter: dep.guardRouter ?? "",
  calendar: dep.calendar ?? "",
  account: dep.breakwaterAccount ?? "",
  morpho: dep.morpho ?? "",
  assets: dep.assets ?? [dep.nvda && { address: dep.nvda, symbol: "NVDAx" }, dep.spy && { address: dep.spy, symbol: "SPYx" }].filter(Boolean),
  indexerUrl: process.env.BREAKWATER_INDEXER ?? dep.indexerUrl ?? (local ? "http://localhost:8090" : ""),
  keeperUrl: process.env.BREAKWATER_KEEPER ?? dep.keeperUrl ?? (local ? "http://localhost:8080" : ""),
  dewebUrl: dep.dewebUrl ?? "",
};

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  env: { NEXT_PUBLIC_BW_CONFIG: JSON.stringify(config) },
  turbopack: { root },
  outputFileTracingRoot: root,
};

export default nextConfig;
