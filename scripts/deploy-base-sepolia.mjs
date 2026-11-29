#!/usr/bin/env node
/**
 * Broadcast DeployBaseSepolia.s.sol and enrich deployments/base-sepolia.json.
 *
 *   export BASE_SEPOLIA_RPC=https://sepolia.base.org
 *   export PRIVATE_KEY=0x...   # or use forge --account
 *   node scripts/deploy-base-sepolia.mjs
 *
 * Optional: INDEXER_URL / KEEPER_URL for the app build.
 */
import { existsSync } from "node:fs";
import {
  ROOT,
  checkTools,
  circuitsBuilt,
  die,
  forgeStdPresent,
  log,
  runSync,
} from "./lib.mjs";

async function main() {
  checkTools();
  if (!forgeStdPresent()) die("run npm run setup first (forge-std missing)");
  if (!circuitsBuilt()) {
    log("building circuits…");
    await runSync("npm", ["run", "build"], { cwd: `${ROOT}/circuits` });
  }

  const rpc = process.env.BASE_SEPOLIA_RPC ?? "https://sepolia.base.org";
  const out = `${ROOT}/deployments/base-sepolia.json`;
  const args = [
    "script",
    "script/DeployBaseSepolia.s.sol",
    "--rpc-url",
    rpc,
    "--broadcast",
    "-vvvv",
  ];
  if (process.env.PRIVATE_KEY) {
    args.push("--private-key", process.env.PRIVATE_KEY);
  } else if (process.env.FORGE_ACCOUNT) {
    args.push("--account", process.env.FORGE_ACCOUNT);
  } else {
    die("set PRIVATE_KEY or FORGE_ACCOUNT for the deployer wallet (needs Base Sepolia ETH)");
  }

  const env = {
    ...process.env,
    BASE_SEPOLIA_RPC: rpc,
    DEPLOYMENT_OUT: out,
    PUBLIC_RPC: process.env.PUBLIC_RPC ?? "https://sepolia.base.org",
    PUBLIC_EXPLORER: process.env.PUBLIC_EXPLORER ?? "https://sepolia.basescan.org",
  };
  if (process.env.INDEXER_URL) env.INDEXER_URL = process.env.INDEXER_URL;
  if (process.env.KEEPER_URL) env.KEEPER_URL = process.env.KEEPER_URL;
  for (const k of ["OWNER", "GUARDIAN", "TREASURY"]) {
    if (process.env[k]) env[k] = process.env[k];
  }

  log(`deploying to Base Sepolia via ${rpc}…`);
  await runSync("forge", args, { cwd: `${ROOT}/contracts`, env });

  if (!existsSync(out)) die(`expected ${out}`);
  await runSync("node", ["scripts/enrich-deployment.mjs", out], { cwd: ROOT });
  log(`done: ${out}`);
  log("Next: fund a keeper key, set KEEPER_URL/INDEXER_URL, rebuild the app:");
  log("  BREAKWATER_DEPLOYMENT=../deployments/base-sepolia.json npm run build --prefix app");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
