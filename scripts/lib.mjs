import { execFileSync, execSync, spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const WIN = process.platform === "win32";

/**
 * Run a second stack next to the first: --port-offset=1 (or BW_PORT_OFFSET=1) shifts every port by 1 and
 * keeps its own logs, pids and deployment file.
 */
export const PORT_OFFSET = (() => {
  const flag = process.argv.find((a) => a.startsWith("--port-offset="));
  const raw = flag ? flag.slice("--port-offset=".length) : (process.env.BW_PORT_OFFSET ?? "0");
  const n = Number(raw);
  // Offsets of 10 or more would put one stack's keeper on another's indexer port.
  if (!Number.isInteger(n) || n < 0 || n > 9) die(`port offset must be a whole number from 0 to 9 (got "${raw}")`);
  return n;
})();

export const DEV_DIR = PORT_OFFSET ? path.join(ROOT, ".dev", `offset-${PORT_OFFSET}`) : path.join(ROOT, ".dev");
export const DEPLOYMENT = path.join(ROOT, "deployments", PORT_OFFSET ? `local-${PORT_OFFSET}.json` : "local.json");

// foundryup installs here, but not every shell (Git Bash, cmd, PowerShell) has it on PATH.
const FOUNDRY_BIN = path.join(homedir(), ".foundry", "bin");
if (existsSync(FOUNDRY_BIN) && !(process.env.PATH ?? "").split(path.delimiter).includes(FOUNDRY_BIN)) {
  process.env.PATH = `${process.env.PATH ?? ""}${path.delimiter}${FOUNDRY_BIN}`;
}

/** Anvil account #3 — local keeper only. Never use on mainnet. */
export const KEEPER_KEY = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6";

/** Tue Nov 24 2026, 15:00 UTC — market SESSION for SessionClock. */
export const ANVIL_TIMESTAMP = 1795532400;

export const PORTS = {
  anvil: 8545 + PORT_OFFSET,
  keeper: 8080 + PORT_OFFSET,
  indexer: 8090 + PORT_OFFSET,
  app: 3000 + PORT_OFFSET,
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
    if (WIN) {
      const out = execFileSync("where.exe", [bin], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      return out.split(/\r?\n/)[0].trim();
    }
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

/** npm is a .cmd file on Windows, which spawn cannot start without a shell, so run its script with node. */
function npmCli() {
  const fromEnv = process.env.npm_execpath;
  if (fromEnv && path.basename(fromEnv) === "npm-cli.js" && existsSync(fromEnv)) return fromEnv;
  const bundled = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  if (existsSync(bundled)) return bundled;
  die("npm-cli.js not found. Start the script through npm, for example: npm run dev");
}

export function run(cmd, args, opts = {}) {
  if (WIN && cmd === "npm") {
    args = [npmCli(), ...args];
    cmd = process.execPath;
  }
  return spawn(cmd, args, {
    cwd: opts.cwd ?? ROOT,
    env: { ...process.env, ...opts.env },
    stdio: opts.stdio ?? "inherit",
    // On Windows, detached opens a console window; killTree uses taskkill there instead of process groups.
    detached: WIN ? false : (opts.detached ?? false),
    windowsHide: true,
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

/**
 * The recorded pid, but only while it is still our process. Windows reuses pids quickly, so a process that
 * started after the pid file was written belongs to someone else and must not be killed.
 */
export function ownedPid(name) {
  const pid = readPid(name);
  if (!pid || !isAlive(pid)) return null;
  if (!WIN) return pid;
  try {
    const out = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-Command", `([DateTimeOffset](Get-Process -Id ${pid}).StartTime).ToUnixTimeMilliseconds()`],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    const started = Number(out.trim());
    const recorded = statSync(path.join(DEV_DIR, `${name}.pid`)).mtimeMs;
    return started > 0 && started <= recorded + 2000 ? pid : null;
  } catch {
    return null;
  }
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
  if (WIN) {
    try {
      execFileSync("taskkill.exe", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      /* already gone */
    }
    return;
  }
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

/** True when something accepts connections on the port, over IPv4 or IPv6. */
export async function portInUse(port) {
  const probe = (host) =>
    new Promise((resolve) => {
      const s = connect({ port, host });
      const done = (v) => {
        s.destroy();
        resolve(v);
      };
      s.once("connect", () => done(true));
      s.once("error", () => done(false));
      s.setTimeout(1000, () => done(false));
    });
  return (await Promise.all([probe("127.0.0.1"), probe("::1")])).some(Boolean);
}

/** Frees a port on macOS and Linux. On Windows it does nothing: only processes we recorded are stopped. */
export async function freePort(port) {
  if (WIN) return;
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
