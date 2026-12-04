// Breakwater lite edition. One self-contained page served from X Layer through DeWEB: no off-chain references,
// no RPC URL. Every read and write goes through the visitor's own wallet (EIP-1193), so the page keeps working
// with nothing of ours online. It is the exit hatch the PRD promises: withdraw, repay, close, pause, revoke, and
// run the permissionless keeper calls yourself.
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  custom,
  formatUnits,
  maxUint256,
  numberToHex,
  parseAbi,
  parseUnits,
  type Address,
  type EIP1193Provider,
  type Hash,
} from "viem";
import { guardRouterAbi, planManagerAbi } from "../../sdk/abi.ts";
import { CIRCUITS, EXIT_RULE, MARKET_STATE_TEXT, PROFILES } from "../../sdk/decode.ts";

declare const __BW__: { chainId: number; planManager: Address; guardRouter: Address; chainName: string };
const C = __BW__;
const erc20 = parseAbi([
  "function decimals() view returns (uint8)",
  "function allowance(address, address) view returns (uint256)",
  "function approve(address, uint256) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
]);
const pm = { address: C.planManager, abi: planManagerAbi } as const;
const guard = { address: C.guardRouter, abi: guardRouterAbi } as const;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function provider(): EIP1193Provider | undefined {
  const w = window as unknown as { ethereum?: EIP1193Provider & { providers?: EIP1193Provider[] }; okxwallet?: EIP1193Provider };
  const eth = w.ethereum;
  if (eth?.providers?.length) {
    return (
      eth.providers.find((p) => (p as { isMetaMask?: boolean }).isMetaMask) ??
      eth.providers.find((p) => !(p as { isOkxWallet?: boolean; isOKExWallet?: boolean }).isOkxWallet) ??
      eth.providers[0]
    );
  }
  return eth ?? w.okxwallet;
}

let account: Address | undefined;
let usdc: Address | undefined;
let dec = 6;
let busy = false;

const clients = () => {
  const p = provider()!;
  return {
    pub: createPublicClient({ transport: custom(p) }),
    wallet: account ? createWalletClient({ account, transport: custom(p) }) : undefined,
  };
};

function log(msg: string, tone: "" | "ok" | "bad" = "") {
  const li = document.createElement("li");
  li.className = tone;
  li.textContent = `${new Date().toISOString().slice(11, 19)} ${msg}`;
  $("log").prepend(li);
}

function explain(err: unknown): string {
  if (err instanceof BaseError) {
    const r = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) return `reverted: ${r.data?.errorName ?? r.reason ?? "unknown"}`;
    return err.shortMessage;
  }
  return err instanceof Error ? err.message : String(err);
}

async function send(label: string, fn: (w: NonNullable<ReturnType<typeof clients>["wallet"]>) => Promise<Hash>) {
  const { pub, wallet } = clients();
  if (!wallet || busy) return;
  busy = true;
  log(`${label}…`);
  try {
    const hash = await fn(wallet);
    const r = await pub.waitForTransactionReceipt({ hash });
    log(`${label}: ${r.status === "success" ? "done" : "reverted"} (${hash.slice(0, 10)}…)`, r.status === "success" ? "ok" : "bad");
  } catch (err) {
    log(`${label}: ${explain(err)}`, "bad");
  } finally {
    busy = false;
    void refresh();
  }
}

const usd = (v: bigint) => `$${Number(formatUnits(v, dec)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (s: bigint | number) => new Date(Number(s) * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";

async function renderRules() {
  const { pub } = clients();
  const [proc, ids] = await Promise.all([
    pub.readContract({ ...guard, functionName: "processor" }),
    pub.readContract({ ...guard, functionName: "circuitIds" }),
  ]);
  $("rules").innerHTML =
    CIRCUITS.map(
      (c) => `<div class="rule"><b>${c.label} ${esc(c.name)}</b> <code>circuit #${ids[c.index]} · ${c.kind}</code><p>${esc(c.rule)}</p></div>`,
    ).join("") + `<div class="rule ok"><b>Exits</b><p>${esc(EXIT_RULE)}</p></div><p class="mut">Processor <code>${proc}</code></p>`;
}

async function refresh() {
  const p = provider();
  if (!p) return;
  const { pub } = clients();
  try {
    const chainId = await pub.getChainId();
    $("chain").textContent = chainId === C.chainId ? C.chainName : `Wrong network (chain ${chainId})`;
    $("switch").hidden = chainId === C.chainId;
    if (chainId !== C.chainId) return;
    const [state, paused] = await Promise.all([
      pub.readContract({ ...guard, functionName: "marketState" }),
      pub.readContract({ ...guard, functionName: "paused" }),
    ]);
    $("market").textContent = paused ? "Breaker tripped: buys and borrows paused" : MARKET_STATE_TEXT[state];
    if (!usdc) {
      usdc = await pub.readContract({ ...pm, functionName: "usdc" });
      dec = await pub.readContract({ address: usdc, abi: erc20, functionName: "decimals" });
      await renderRules();
    }
    if (!account) return;
    const v = await pub.readContract({ ...pm, functionName: "accountView", args: [account] });
    const wal = await pub.readContract({ address: usdc, abi: erc20, functionName: "balanceOf", args: [account] });
    const plan = v.plan;
    const rows: [string, string][] = [
      ["Cash in the vault", usd(v.vaultAssets)],
      ["USDC in your wallet", usd(wal)],
      ["Borrowed", v.debt > 0n ? `${usd(v.debt)} at ${v.ltvPct}% LTV` : "nothing"],
      ["Collateral value", usd(v.collateralValue)],
      ["Plan", plan.n === 0 ? "none" : `${usd(plan.amount)} every ${plan.period / 86400} days, ${plan.active ? `next ${date(plan.nextTick)}` : "paused"}, ${plan.ticks} ${plan.ticks === 1n ? "buy" : "buys"}`],
      ["Profile", v.config.expiry === 0n ? "not set up" : `${PROFILES[v.config.profile]}, keeper limits until ${date(v.config.expiry)}`],
    ];
    $("pos").innerHTML = rows.map(([k, val]) => `<tr><th>${esc(k)}</th><td>${esc(val)}</td></tr>`).join("");
    $<HTMLButtonElement>("withdraw").disabled = v.vaultAssets === 0n;
    $<HTMLButtonElement>("withdraw").dataset.balance = v.vaultAssets.toString();
    $<HTMLButtonElement>("repay").disabled = v.debt === 0n || wal === 0n;
    $<HTMLButtonElement>("repay").dataset.amount = (v.debt + v.debt / 1000n + 1n).toString();
    $<HTMLButtonElement>("pause").textContent = plan.active ? "Pause plan" : "Resume plan";
    $<HTMLButtonElement>("pause").disabled = plan.n === 0;
    $<HTMLButtonElement>("pause").dataset.paused = String(plan.active);
    $("sellrow").hidden = v.debt === 0n;
    if (!$<HTMLInputElement>("target").value) $<HTMLInputElement>("target").value = account;
  } catch (err) {
    log(explain(err), "bad");
  }
}

async function connect() {
  const p = provider();
  if (!p) {
    log("No wallet found. Install MetaMask or another EVM wallet, then reload.", "bad");
    return;
  }
  const [a] = (await p.request({ method: "eth_requestAccounts" })) as Address[];
  account = a;
  $("who").textContent = a;
  $("acct").hidden = false;
  $("connect").hidden = true;
  await refresh();
}

function wire() {
  $("connect").onclick = () => void connect().catch((e) => log(explain(e), "bad"));
  $("switch").onclick = () =>
    void provider()
      ?.request({ method: "wallet_switchEthereumChain", params: [{ chainId: numberToHex(C.chainId) }] })
      .then(refresh)
      .catch((e) => log(explain(e), "bad"));
  $("withdraw").onclick = (e) => {
    const balance = BigInt((e.currentTarget as HTMLElement).dataset.balance ?? "0");
    const input = $<HTMLInputElement>("withdraw-amount").value.trim();
    if (input && (!/^(?:\d+|\d*\.\d+)$/.test(input) || (input.split(".")[1]?.length ?? 0) > dec)) {
      log(`Enter a USDC amount with at most ${dec} decimal places.`, "bad");
      return;
    }
    const amount = input ? parseUnits(input, dec) : balance;
    if (amount <= 0n || amount > balance) {
      log("Enter an amount above zero and no more than your vault balance.", "bad");
      return;
    }
    void send(`Withdraw ${usd(amount)}`, (w) => w.writeContract({ ...pm, chain: null, functionName: "withdraw", args: [amount] }));
  };
  $("repay").onclick = (e) => {
    const amount = BigInt((e.currentTarget as HTMLElement).dataset.amount ?? "0");
    void send("Repay all debt", async (w) => {
      const { pub } = clients();
      const allowance = await pub.readContract({ address: usdc!, abi: erc20, functionName: "allowance", args: [account!, C.planManager] });
      if (allowance < amount) {
        const h = await w.writeContract({ address: usdc!, abi: erc20, chain: null, functionName: "approve", args: [C.planManager, maxUint256] });
        await pub.waitForTransactionReceipt({ hash: h });
      }
      return w.writeContract({ ...pm, chain: null, functionName: "repay", args: [amount] });
    });
  };
  $("close").onclick = () => {
    const sell = $<HTMLInputElement>("sell").checked;
    void send("Close everything", (w) => w.writeContract({ ...pm, chain: null, functionName: "closeAll", args: [sell] }));
  };
  $("pause").onclick = (e) => {
    const active = (e.currentTarget as HTMLElement).dataset.paused === "true";
    void send(active ? "Pause plan" : "Resume plan", (w) => w.writeContract({ ...pm, chain: null, functionName: "pausePlan", args: [active] }));
  };
  $("revoke").onclick = () => void send("Revoke keeper access", (w) => w.writeContract({ ...pm, chain: null, functionName: "revoke" }));
  const target = () => $<HTMLInputElement>("target").value.trim() as Address;
  $("tick").onclick = () => void send(`executeTick(${target().slice(0, 8)}…)`, (w) => w.writeContract({ ...pm, chain: null, functionName: "executeTick", args: [target()] }));
  $("risk").onclick = () => void send(`checkRisk(${target().slice(0, 8)}…)`, (w) => w.writeContract({ ...pm, chain: null, functionName: "checkRisk", args: [target()] }));
  const p = provider();
  if (!p) {
    $("market").textContent = "Connect a wallet to read the chain";
    return;
  }
  p.on?.("chainChanged", () => void refresh());
  p.on?.("accountsChanged", (a: unknown) => {
    account = (a as Address[])[0];
    if (account) $("who").textContent = account;
    void refresh();
  });
  void refresh();
  setInterval(() => void refresh(), 15_000);
}

wire();
