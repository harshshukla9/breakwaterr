#!/usr/bin/env node
/**
 * Stop anything started by npm run dev (or orphaned on the local ports).
 *   npm run stop
 */
import { setTimeout as sleep } from "node:timers/promises";
import {
  PORTS,
  clearPid,
  freePort,
  isAlive,
  killTree,
  log,
  readPid,
} from "./lib.mjs";

const NAMES = ["app", "keeper", "anvil"];

async function main() {
  log("stopping Breakwater local stack…");

  for (const name of NAMES) {
    const pid = readPid(name);
    if (pid && isAlive(pid)) {
      log(`stopping ${name} (pid ${pid})`);
      killTree(pid, "SIGTERM");
      await sleep(400);
      if (isAlive(pid)) killTree(pid, "SIGKILL");
    }
    clearPid(name);
  }

  for (const port of Object.values(PORTS)) {
    await freePort(port);
  }

  log("stopped");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
