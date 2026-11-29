#!/usr/bin/env node
/**
 * One-time / refresh setup: git submodules, npm installs, circuit build.
 *   npm run setup
 */
import {
  ROOT,
  checkNode,
  circuitsBuilt,
  die,
  forgeStdPresent,
  hasNodeModules,
  log,
  runSync,
  which,
} from "./lib.mjs";

const PKGS = ["circuits", "keeper", "app", "deweb"];

async function main() {
  checkNode();
  log("Breakwater setup");

  if (!forgeStdPresent()) {
    if (!which("git")) die("git not found; cannot init submodules");
    log("initializing forge-std submodule…");
    await runSync("git", ["submodule", "update", "--init", "--recursive"], { cwd: ROOT });
    if (!forgeStdPresent()) die("forge-std still missing after submodule init");
  } else {
    log("forge-std OK");
  }

  for (const pkg of PKGS) {
    if (hasNodeModules(pkg) && !process.argv.includes("--force")) {
      log(`${pkg}: node_modules present (pass --force to reinstall)`);
      continue;
    }
    log(`${pkg}: npm install…`);
    await runSync("npm", ["install"], { cwd: `${ROOT}/${pkg}` });
  }

  if (!circuitsBuilt() || process.argv.includes("--force")) {
    log("circuits: building netlists…");
    await runSync("npm", ["run", "build"], { cwd: `${ROOT}/circuits` });
  } else {
    log("circuits/build/circuits.json OK");
  }

  log("setup complete. Run: npm run dev");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
