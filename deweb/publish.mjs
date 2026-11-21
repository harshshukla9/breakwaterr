// Publishes dist/index.html to DeWEB on X Layer. Plan-only unless --yes is passed.
//
//   node publish.mjs [--circuit <id>] [--name <n.n.n.tape>] [--rpc <url>] [--yes]
//
// A DeWEB site lives in the "container" of a taped-out circuit, so Breakwater's page is served by one of its own
// guard circuits (default: C2 SessionClock, from the deployment file). Steps: open the container (one-time fee),
// putFile + appendChunk in 24,000-byte chunks, setFallback to index.html, optionally bind a .tape name, then
// read every byte back and compare SHA-256.
//
// The contract addresses and signatures follow the Fusebox repo's DeWEB publish script and its TapeOut research
// notes (read 2026-11-21). They are not confirmed by TapeKit's own docs, so the script checks each address has
// code and prints the plan before anything is sent. DEPLOYER_KEY must hold the circuit's token.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, formatEther, http, parseAbi, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const args = process.argv.slice(2);
const flag = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const yes = args.includes("--yes");
const rpc = flag("--rpc") ?? process.env.XLAYER_RPC ?? "https://rpc.xlayer.tech";
const dep = JSON.parse(readFileSync(process.env.BREAKWATER_DEPLOYMENT ?? "../deployments/xlayer.json", "utf8"));

const PROCESSOR = dep.processor ?? "0x57F319CF056F72F48cF1dbb670F2A3DB007Aa355";
const OPENER = "0x536adD8F30f03b69f6fbF29d425A816A0dC50106";
const REGISTRY = "0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6";
const BINDING = "0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9";
const CHUNK = 24_000;
const circuit = BigInt(flag("--circuit") ?? dep.c2 ?? 0);
const name = flag("--name");

const openerAbi = parseAbi([
  "function open(address circuits, uint256 tokenId) payable returns (address)",
  "function FEE() view returns (uint256)",
  "function accountOf(address circuits, uint256 tokenId) view returns (address)",
  "function isOpened(address circuits, uint256 tokenId) view returns (bool)",
]);
const registryAbi = parseAbi([
  "function putFile(address container, string path, string contentType, bytes32 sha256Hash, bytes data)",
  "function appendChunk(address container, string path, uint256 expectIndex, bytes data)",
  "function setFallback(address container, string path)",
  "function readRange(address container, string path, uint256 offset, uint256 len) view returns (bytes)",
]);
const bindingAbi = parseAbi(["function bind(string name, address container, uint256 months) payable"]);

const html = readFileSync("dist/index.html");
const sha = `0x${createHash("sha256").update(html).digest("hex")}`;
const chunks = [];
for (let o = 0; o < html.length; o += CHUNK) chunks.push(html.subarray(o, o + CHUNK));

const pub = createPublicClient({ transport: http(rpc) });
const chainId = await pub.getChainId();
if (chainId !== 196) console.warn(`warning: chain ${chainId}, not X Layer mainnet (196)`);
for (const [label, a] of [["Opener", OPENER], ["SiteRegistry", REGISTRY], ["Processor", PROCESSOR]]) {
  if ((await pub.getCode({ address: a }))?.length > 2) continue;
  throw new Error(`${label} ${a} has no code on chain ${chainId}`);
}
const [fee, opened, container, gasPrice] = await Promise.all([
  pub.readContract({ address: OPENER, abi: openerAbi, functionName: "FEE" }),
  pub.readContract({ address: OPENER, abi: openerAbi, functionName: "isOpened", args: [PROCESSOR, circuit] }),
  pub.readContract({ address: OPENER, abi: openerAbi, functionName: "accountOf", args: [PROCESSOR, circuit] }),
  pub.getGasPrice(),
]);
const gasPerChunk = 5_600_000n;
const gas = gasPerChunk * BigInt(chunks.length) + 300_000n;
console.log(`page      ${html.length} bytes, ${chunks.length} chunks, sha256 ${sha}`);
console.log(`circuit   #${circuit} on ${PROCESSOR}, container ${container} (${opened ? "already open" : "not open yet"})`);
console.log(`cost      ${opened ? "0" : formatEther(fee)} OKB opening fee + about ${formatEther(gas * gasPrice)} OKB gas at ${gasPrice} wei`);
if (name) console.log(`name      ${name} -> ${container}`);
if (!yes) {
  console.log("plan only: pass --yes to publish");
  process.exit(0);
}

const key = process.env.DEPLOYER_KEY;
if (!key) throw new Error("set DEPLOYER_KEY (a key that holds the circuit token)");
const account = privateKeyToAccount(key);
const wallet = createWalletClient({ account, transport: http(rpc), chain: { id: chainId, name: "X Layer", nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } } });
const tx = async (label, req) => {
  const hash = await wallet.writeContract(req);
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${label} reverted (${hash})`);
  console.log(`${label}: ${hash}`);
};

if (!opened) await tx("open container", { address: OPENER, abi: openerAbi, functionName: "open", args: [PROCESSOR, circuit], value: fee });
await tx(`chunk 1/${chunks.length}`, { address: REGISTRY, abi: registryAbi, functionName: "putFile", args: [container, "index.html", "text/html; charset=utf-8", sha, toHex(chunks[0])] });
for (let i = 1; i < chunks.length; i++) {
  await tx(`chunk ${i + 1}/${chunks.length}`, { address: REGISTRY, abi: registryAbi, functionName: "appendChunk", args: [container, "index.html", BigInt(i), toHex(chunks[i])] });
}
await tx("set fallback", { address: REGISTRY, abi: registryAbi, functionName: "setFallback", args: [container, "index.html"] });
if (name) await tx(`bind ${name}`, { address: BINDING, abi: bindingAbi, functionName: "bind", args: [name, container, 120n] });

// read back and verify
const parts = [];
for (let o = 0; o < html.length; o += 60_000) {
  const b = await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "readRange", args: [container, "index.html", BigInt(o), BigInt(Math.min(60_000, html.length - o))] });
  parts.push(Buffer.from(b.slice(2), "hex"));
}
const back = `0x${createHash("sha256").update(Buffer.concat(parts)).digest("hex")}`;
if (back !== sha) throw new Error(`read-back hash ${back} does not match ${sha}`);
console.log(`verified: on-chain page matches (${sha})`);
if (name) console.log(`open it at https://${name.replace(/\.tape$/, "").replaceAll(".", "-")}.tapekit.org/`);
