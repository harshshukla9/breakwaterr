#!/usr/bin/env node
/**
 * Start the full local Breakwater stack in one command:
 *   anvil → DeployLocal → keeper (+ indexer) → Next.js app
 *
 *   npm run setup   # first time
 *   npm run dev     # every time
 *   npm run stop    # if you need to free ports
 *
 * Flags:
 *   --no-app       skip the Next.js app
 *   --skip-setup   do not auto-run setup when deps are missing
 *   --static       build the app and serve the production export instead of next dev
 *   --port-offset=N  shift every port by N (1 to 9) to run next to another stack
 */
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  ANVIL_TIMESTAMP,
  DEPLOYMENT,
  DEV_DIR,
  KEEPER_KEY,
  PORTS,
  PORT_OFFSET,
  ROOT,
  attachLog,
  checkTools,
  circuitsBuilt,
  clearPid,
  die,
  ensureDevDir,
  forgeStdPresent,
  freePort,
  hasNodeModules,
  isAlive,
  killTree,
  log,
  ownedPid,
  portInUse,
  run,
  runSync,
  waitForHttp,
  waitForRpc,
  writePid,
} from "./lib.mjs";

const args = new Set(process.argv.slice(2));
const children = [];

function track(name, child) {
  children.push({ name, child });
  writePid(name, child.pid);
  child.on("exit", (code, signal) => {
    clearPid(name);
    if (shuttingDown) return;
    console.error(`\n[${name}] exited (${code ?? signal}). Shutting down stack.`);
    shutdown(1);
  });
  return child;
}

let shuttingDown = false;

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  log("shutting down…");
  for (const { name, child } of [...children].reverse()) {
    if (!child.pid || !isAlive(child.pid)) continue;
    log(`stopping ${name} (pid ${child.pid})`);
    killTree(child.pid, "SIGTERM");
  }
  await sleep(500);
  for (const { child } of children) {
    if (child.pid && isAlive(child.pid)) killTree(child.pid, "SIGKILL");
  }
  for (const name of ["app", "keeper", "anvil"]) clearPid(name);
  process.exit(code);
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => void shutdown(0));
}

async function ensureSetup() {
  const need =
    !forgeStdPresent() ||
    !circuitsBuilt() ||
    !hasNodeModules("circuits") ||
    !hasNodeModules("keeper") ||
    !hasNodeModules("app");
  if (!need) return;
  if (args.has("--skip-setup")) {
    die("dependencies missing. Run: npm run setup");
  }
  log("dependencies missing — running setup…");
  await runSync("node", ["scripts/setup.mjs"], { cwd: ROOT });
}

async function stopStale() {
  for (const name of ["app", "keeper", "anvil"]) {
    const pid = ownedPid(name);
    if (pid) {
      log(`stopping previous ${name} (pid ${pid})`);
      killTree(pid, "SIGTERM");
      await sleep(300);
      if (isAlive(pid)) killTree(pid, "SIGKILL");
    }
    clearPid(name);
  }
  for (const [name, port] of Object.entries(PORTS)) {
    if (name === "app" && args.has("--no-app")) continue;
    await freePort(port);
    if (await portInUse(port)) {
      die(
        `port ${port} (${name}) is in use by a process this script did not start.\n` +
          `Stop it, or run a second stack: npm run dev -- --port-offset=${Math.min(PORT_OFFSET + 1, 9)}`,
      );
    }
  }
}

async function startAnvil() {
  log(`starting anvil on :${PORTS.anvil} (timestamp ${ANVIL_TIMESTAMP})…`);
  const child = run(
    "anvil",
    ["--host", "127.0.0.1", "--port", String(PORTS.anvil), "--timestamp", String(ANVIL_TIMESTAMP)],
    { stdio: ["ignore", "pipe", "pipe"], detached: true },
  );
  attachLog(child, "anvil");
  track("anvil", child);
  await waitForRpc(`http://127.0.0.1:${PORTS.anvil}`);
  log("anvil ready");
}

async function deployLocal() {
  // Anvil is fresh each run, so always redeploy even if local.json exists.
  log("deploying local stack (DeployLocal.s.sol)…");
  await runSync(
    "forge",
    [
      "script",
      "script/DeployLocal.s.sol",
      "--rpc-url",
      `http://127.0.0.1:${PORTS.anvil}`,
      "--broadcast",
    ],
    { cwd: `${ROOT}/contracts`, env: { DEPLOYMENT_OUT: `../deployments/${path.basename(DEPLOYMENT)}` } },
  );
  if (!existsSync(DEPLOYMENT)) die(`expected ${DEPLOYMENT} after deploy`);
  log(`wrote ${DEPLOYMENT}`);
}

async function startKeeper() {
  // The chain is new on every run, so an index from the last one would show old events and skip new ones.
  rmSync(path.join(DEV_DIR, "index.json"), { force: true });
  log(`starting keeper (status :${PORTS.keeper}, indexer :${PORTS.indexer})…`);
  const child = run("npm", ["start"], {
    cwd: `${ROOT}/keeper`,
    env: {
      DEPLOYMENT,
      KEEPER_KEY,
      RPC_URL: `http://127.0.0.1:${PORTS.anvil}`,
      PORT: String(PORTS.keeper),
      INDEXER_PORT: String(PORTS.indexer),
      INDEXER_FILE: `${DEV_DIR}/index.json`,
      INSTANCE: "local",
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  attachLog(child, "keeper");
  track("keeper", child);
  await waitForHttp(`http://127.0.0.1:${PORTS.keeper}/healthz`, { label: "keeper /healthz" });
  log("keeper ready");
}

async function startApp() {
  if (args.has("--no-app")) {
    log("skipping app (--no-app)");
    return;
  }
  const env = {
    BREAKWATER_DEPLOYMENT: DEPLOYMENT,
    BREAKWATER_RPC: `http://127.0.0.1:${PORTS.anvil}`,
    BREAKWATER_INDEXER: `http://localhost:${PORTS.indexer}`,
    BREAKWATER_KEEPER: `http://localhost:${PORTS.keeper}`,
  };
  const io = { stdio: ["ignore", "pipe", "pipe"], detached: true };
  let child;
  if (args.has("--static")) {
    log("building the app (production export)…");
    await runSync("npm", ["run", "build"], { cwd: `${ROOT}/app`, env });
    log(`serving app/out on :${PORTS.app}…`);
    child = run("node", ["scripts/serve-static.mjs", "app/out", String(PORTS.app)], io);
  } else {
    log(`starting app on :${PORTS.app}…`);
    child = run("npm", ["run", "dev", "--", "-p", String(PORTS.app)], { cwd: `${ROOT}/app`, env, ...io });
  }
  attachLog(child, "app");
  track("app", child);
  await waitForHttp(`http://127.0.0.1:${PORTS.app}`, { label: "app", timeoutMs: 120_000 });
  log("app ready");
}

function banner() {
  console.log(`
┌──────────────────────────────────────────────┐
│  Breakwater local stack is up                │
├──────────────────────────────────────────────┤
│  App        http://localhost:${PORTS.app}              │
│  Keeper     http://localhost:${PORTS.keeper}              │
│  Activity   http://localhost:${PORTS.indexer}/activity    │
│  Anvil RPC  http://127.0.0.1:${PORTS.anvil}           │
│  Deploy     ${`deployments/${path.basename(DEPLOYMENT)}`.padEnd(33)}│
│  Logs       ${`${path.relative(ROOT, DEV_DIR)}${path.sep}*.log`.padEnd(33)}│
├──────────────────────────────────────────────┤
│  Ctrl+C to stop all services                 │
└──────────────────────────────────────────────┘
`);
}

async function main() {
  checkTools();
  ensureDevDir();
  await ensureSetup();
  await stopStale();
  await startAnvil();
  await deployLocal();
  await startKeeper();
  await startApp();
  banner();
  // Keep the parent alive until signal.
  await new Promise(() => {});
}

main().catch(async (err) => {
  console.error(err);
  await shutdown(1);
});
