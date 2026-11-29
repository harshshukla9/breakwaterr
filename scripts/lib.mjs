import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEV_DIR = path.join(ROOT, ".dev");
export const DEPLOYMENT = path.join(ROOT, "deployments", "local.json");

/** Anvil account #3 — local keeper only. Never use on mainnet. */
export const KEEPER_KEY = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6";

/** Tue Nov 24 2026, 15:00 UTC — market SESSION for SessionClock. */
export const ANVIL_TIMESTAMP = 1795532400;

export const PORTS = {
  anvil: 8545,
  keeper: 8080,
  indexer: 8090,
  app: 3000,
};

export function log(msg) {
  const ts = new Date().toISOString().slice(11, 19);
  console.log(`[${ts}] ${msg}`);
}

export function die(msg) {
  console.error(`\nerror: ${msg}\n`);
  process.exit(1);
}

export function ensureDevDir() {
  mkdirSync(DEV_DIR, { recursive: true });
  mkdirSync(path.join(ROOT, "deployments"), { recursive: true });
}

export function which(bin) {
  try {
    return execSync(`command -v ${bin}`, { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

export function checkNode() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 23 || (major === 23 && minor < 6)) {
    die(`Node >= 23.6 required (found ${process.versions.node}). Install from https://nodejs.org/`);
  }
}

export function checkTools() {
  checkNode();
  if (!which("anvil")) die("anvil not found. Install Foundry: https://book.getfoundry.sh/");
  if (!which("forge")) die("forge not found. Install Foundry: https://book.getfoundry.sh/");
}

export function run(cmd, args, opts = {}) {
  return spawn(cmd, args, {
    cwd: opts.cwd ?? ROOT,
    env: { ...process.env, ...opts.env },
    stdio: opts.stdio ?? "inherit",
    detached: opts.detached ?? false,
    shell: false,
  });
}

export function runSync(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = run(cmd, args, opts);
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(" ")} exited ${code ?? signal}`));
    });
  });
}

export function writePid(name, pid) {
  ensureDevDir();
  writeFileSync(path.join(DEV_DIR, `${name}.pid`), String(pid));
}

export function readPid(name) {
  const f = path.join(DEV_DIR, `${name}.pid`);
  if (!existsSync(f)) return null;
  const n = Number(readFileSync(f, "utf8").trim());
  return Number.isFinite(n) ? n : null;
}

export function clearPid(name) {
  const f = path.join(DEV_DIR, `${name}.pid`);
  if (existsSync(f)) rmSync(f);
}

export function isAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function killPid(pid, signal = "SIGTERM") {
  if (!pid || !isAlive(pid)) return;
  try {
    process.kill(pid, signal);
  } catch {
    /* already gone */
  }
}

/** Prefer process-group kill so npm/anvil children exit with the parent. */
export function killTree(pid, signal = "SIGTERM") {
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch {
    killPid(pid, signal);
  }
}

export async function waitForHttp(url, { timeoutMs = 90_000, label = url } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok || res.status < 500) return;
    } catch {
      /* retry */
    }
    await sleep(400);
  }
  throw new Error(`timed out waiting for ${label}`);
}

export async function waitForRpc(rpcUrl, { timeoutMs = 30_000 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
        signal: AbortSignal.timeout(2000),
      });
      const json = await res.json();
      if (json.result) return json.result;
    } catch {
      /* retry */
    }
    await sleep(300);
  }
  throw new Error(`timed out waiting for RPC at ${rpcUrl}`);
}

export function attachLog(child, name) {
  ensureDevDir();
  const logPath = path.join(DEV_DIR, `${name}.log`);
  const out = createWriteStream(logPath, { flags: "w" });
  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue;
    const rl = createInterface({ input: stream });
    rl.on("line", (line) => {
      console.log(`[${name}] ${line}`);
      out.write(line + "\n");
    });
  }
  child.on("exit", () => out.end());
  return logPath;
}

export function hasNodeModules(pkg) {
  return existsSync(path.join(ROOT, pkg, "node_modules"));
}

export function circuitsBuilt() {
  return existsSync(path.join(ROOT, "circuits", "build", "circuits.json"));
}

export function forgeStdPresent() {
  return existsSync(path.join(ROOT, "contracts", "lib", "forge-std", "src", "Script.sol"));
}

export async function freePort(port) {
  try {
    const out = execSync(`lsof -tiTCP:${port} -sTCP:LISTEN 2>/dev/null || true`, { encoding: "utf8" });
    for (const line of out.split("\n")) {
      const pid = Number(line.trim());
      if (pid && pid !== process.pid) {
        log(`freeing port ${port} (pid ${pid})`);
        killPid(pid, "SIGTERM");
        await sleep(300);
        if (isAlive(pid)) killPid(pid, "SIGKILL");
      }
    }
  } catch {
    /* lsof missing or nothing listening */
  }
}
