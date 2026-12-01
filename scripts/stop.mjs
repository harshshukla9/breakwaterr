#!/usr/bin/env node
/**
 * Stop anything started by npm run dev. On macOS and Linux this also frees the local ports; on Windows it
 * only stops processes that npm run dev recorded, and reports any port that is still in use.
 *   npm run stop
 *   npm run stop -- --port-offset=1
 */
import { setTimeout as sleep } from "node:timers/promises";
import {
  PORTS,
  clearPid,
  freePort,
  isAlive,
  killTree,
  log,
  ownedPid,
  portInUse,
} from "./lib.mjs";

const NAMES = ["app", "keeper", "anvil"];

async function main() {
  log("stopping Breakwater local stack…");

  for (const name of NAMES) {
    const pid = ownedPid(name);
    if (pid) {
      log(`stopping ${name} (pid ${pid})`);
      killTree(pid, "SIGTERM");
      await sleep(400);
      if (isAlive(pid)) killTree(pid, "SIGKILL");
    }
    clearPid(name);
  }

  for (const port of Object.values(PORTS)) {
    await freePort(port);
    if (await portInUse(port)) log(`port ${port} is still in use by a process this script did not start`);
  }

  log("stopped");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
