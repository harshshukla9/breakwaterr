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
 */
import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import {
  ANVIL_TIMESTAMP,
  DEPLOYMENT,
  DEV_DIR,
  KEEPER_KEY,
  PORTS,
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
  readPid,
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
    const pid = readPid(name);
    if (pid && isAlive(pid)) {
      log(`stopping previous ${name} (pid ${pid})`);
      killTree(pid, "SIGTERM");
      await sleep(300);
      if (isAlive(pid)) killTree(pid, "SIGKILL");
    }
    clearPid(name);
  }
  for (const port of Object.values(PORTS)) await freePort(port);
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
    { cwd: `${ROOT}/contracts` },
  );
  if (!existsSync(DEPLOYMENT)) die(`expected ${DEPLOYMENT} after deploy`);
  log(`wrote ${DEPLOYMENT}`);
}

async function startKeeper() {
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
  log(`starting app on :${PORTS.app}…`);
  const child = run("npm", ["run", "dev", "--", "-p", String(PORTS.app)], {
    cwd: `${ROOT}/app`,
    env: {
      BREAKWATER_DEPLOYMENT: DEPLOYMENT,
      BREAKWATER_RPC: `http://127.0.0.1:${PORTS.anvil}`,
      BREAKWATER_INDEXER: `http://localhost:${PORTS.indexer}`,
      BREAKWATER_KEEPER: `http://localhost:${PORTS.keeper}`,
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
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
│  Deploy     deployments/local.json           │
│  Logs       .dev/*.log                       │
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
