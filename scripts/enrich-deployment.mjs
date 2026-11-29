#!/usr/bin/env node
/**
 * After forge DeployBaseSepolia, fill assets[] and optional keeper/indexer URLs.
 *
 *   node scripts/enrich-deployment.mjs deployments/base-sepolia.json
 *   INDEXER_URL=https://… KEEPER_URL=https://… node scripts/enrich-deployment.mjs …
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const file = path.resolve(process.argv[2] ?? "deployments/base-sepolia.json");
const dep = JSON.parse(readFileSync(file, "utf8"));

dep.assets = [
  ...(dep.nvda ? [{ address: dep.nvda, symbol: "NVDAx" }] : []),
  ...(dep.spy ? [{ address: dep.spy, symbol: "SPYx" }] : []),
];
if (process.env.INDEXER_URL) dep.indexerUrl = process.env.INDEXER_URL;
if (process.env.KEEPER_URL) dep.keeperUrl = process.env.KEEPER_URL;
if (process.env.PUBLIC_RPC) dep.rpcUrl = process.env.PUBLIC_RPC;
if (process.env.PUBLIC_EXPLORER) dep.explorer = process.env.PUBLIC_EXPLORER;
dep.mode = dep.mode ?? "mock-stack";

writeFileSync(file, JSON.stringify(dep, null, 2) + "\n");
console.log(`enriched ${file}`);
