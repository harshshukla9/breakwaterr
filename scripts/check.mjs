#!/usr/bin/env node
/**
 * Run the repo's unit checks (circuits + contracts + keeper).
 *   npm run check
 */
import { ROOT, checkTools, log, runSync } from "./lib.mjs";

async function main() {
  checkTools();

  log("circuits check…");
  await runSync("npm", ["run", "check"], { cwd: `${ROOT}/circuits` });

  log("contracts forge test…");
  await runSync("forge", ["test"], { cwd: `${ROOT}/contracts` });

  log("keeper check (includes anvil e2e)…");
  await runSync("npm", ["run", "check"], { cwd: `${ROOT}/keeper` });

  log("all checks passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
