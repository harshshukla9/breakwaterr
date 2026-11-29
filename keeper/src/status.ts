import { createServer, type Server } from "node:http";

export interface Action {
  at: string; // ISO wall-clock time
  chainTime: number;
  kind: "executeTick" | "checkRisk";
  account: string;
  outcome: string; // human summary, e.g. "bought, spent 50.12 USDC" or "skipped: market closed"
  tx?: string;
}

const MAX_ACTIONS = 100;
const MAX_ERRORS = 30;

/** In-memory health and activity of one keeper instance, served as JSON and as a small status page. */
export class Status {
  readonly startedAt = new Date().toISOString();
  chainId = 0;
  keeper = "";
  balance = "0";
  head = 0n;
  chainTime = 0;
  marketState = "unknown";
  breakerPaused = false;
  accounts = 0;
  withDebt = 0;
  lastTickRound?: string;
  lastRiskRound?: string;
  nextRiskRound?: string;
  counts = { ticks: 0, skipped: 0, trims: 0, raced: 0, failed: 0 };
  readonly actions: Action[] = [];
  readonly errors: { at: string; message: string }[] = [];

  readonly instance: string;
  readonly contracts: Record<string, string>;
  private readonly staleAfterMs: number;

  constructor(instance: string, contracts: Record<string, string>, staleAfterMs: number) {
    this.instance = instance;
    this.contracts = contracts;
    this.staleAfterMs = staleAfterMs;
  }

  action(a: Omit<Action, "at">): void {
    this.actions.unshift({ at: new Date().toISOString(), ...a });
    if (this.actions.length > MAX_ACTIONS) this.actions.pop();
  }

  error(err: unknown): void {
    const message = err instanceof Error ? (err as { shortMessage?: string }).shortMessage ?? err.message : String(err);
    this.errors.unshift({ at: new Date().toISOString(), message });
    if (this.errors.length > MAX_ERRORS) this.errors.pop();
    console.error(`[${this.instance}] ${message}`);
  }

  /** Healthy when both loops have completed a round recently. */
  healthy(now = Date.now()): boolean {
    const fresh = (t?: string) => t !== undefined && now - Date.parse(t) < this.staleAfterMs;
    return fresh(this.lastTickRound) && fresh(this.lastRiskRound);
  }

  toJSON() {
    return {
      instance: this.instance,
      healthy: this.healthy(),
      startedAt: this.startedAt,
      chainId: this.chainId,
      keeper: this.keeper,
      balance: this.balance,
      head: this.head.toString(),
      chainTime: this.chainTime,
      marketState: this.marketState,
      breakerPaused: this.breakerPaused,
      accounts: this.accounts,
      withDebt: this.withDebt,
      lastTickRound: this.lastTickRound,
      lastRiskRound: this.lastRiskRound,
      nextRiskRound: this.nextRiskRound,
      counts: this.counts,
      contracts: this.contracts,
      actions: this.actions,
      errors: this.errors,
    };
  }

  /**
   * Serve status routes, optionally sharing the port with another handler (activity indexer).
   * `extra` runs first and may claim /activity and /stats.
   */
  serve(port: number, extra?: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => boolean): Server {
    const server = createServer((req, res) => {
      if (extra?.(req, res)) return;
      const path = (req.url ?? "/").split("?")[0];
      if (path === "/status.json") {
        res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
        res.end(JSON.stringify(this));
      } else if (path === "/healthz") {
        const ok = this.healthy();
        res.writeHead(ok ? 200 : 503, { "content-type": "text/plain" });
        res.end(ok ? "ok" : "stale");
      } else if (path === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(PAGE);
      } else {
        res.writeHead(404).end();
      }
    });
    server.listen(port);
    return server;
  }
}

// Self-contained status page: no external scripts, fonts or styles. Polls /status.json every 10 seconds.
const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Breakwater keeper</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--fg:#14171a;--mut:#5b6670;--line:#e3e7eb;--ok:#137a3a;--bad:#b42318;--warn:#a15c00}
@media (prefers-color-scheme:dark){:root{--bg:#0f1214;--fg:#e8ecef;--mut:#95a1ab;--line:#2a3136;--ok:#4cc27a;--bad:#ff7a6e;--warn:#f0b35a}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}
main{max-width:960px;margin:0 auto;padding:32px 20px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:32px 0 8px}
.mut{color:var(--mut)}.ok{color:var(--ok)}.bad{color:var(--bad)}.warn{color:var(--warn)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px;margin-top:20px}
.tile{border:1px solid var(--line);border-radius:8px;padding:12px}
.tile b{display:block;font-size:20px;font-variant-numeric:tabular-nums}
table{width:100%;border-collapse:collapse;font-size:14px}
td,th{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--mut);font-weight:500}code{font-size:13px;word-break:break-all}
</style></head><body><main>
<h1>Breakwater keeper <span id="inst" class="mut"></span></h1>
<div id="health" class="mut">Loading…</div>
<div class="grid" id="tiles"></div>
<h2>Recent actions</h2><table><thead><tr><th>Time (UTC)</th><th>Call</th><th>Account</th><th>Outcome</th></tr></thead><tbody id="acts"></tbody></table>
<h2>Contracts</h2><table id="contracts"></table>
<h2>Errors</h2><table><tbody id="errs"></tbody></table>
<p class="mut">Anyone can run these calls: executeTick and checkRisk are permissionless, so this keeper is a convenience, not a trust assumption.</p>
</main><script>
const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const short=a=>a&&a.length>12?a.slice(0,6)+"…"+a.slice(-4):a;
const t=s=>s?new Date(s).toISOString().replace("T"," ").slice(0,19):"–";
async function load(){
 try{const s=await (await fetch("status.json")).json();
 document.getElementById("inst").textContent=s.instance;
 const h=document.getElementById("health");h.className=s.healthy?"ok":"bad";
 h.textContent=(s.healthy?"Healthy":"Stale")+" · chain "+s.chainId+" · block "+s.head+" · keeper "+s.keeper;
 const tiles=[["Market",s.marketState+(s.breakerPaused?" · breaker paused":"")],["Accounts",s.accounts],["With debt",s.withDebt],
 ["Ticks run",s.counts.ticks],["Ticks skipped",s.counts.skipped],["Trims",s.counts.trims],["Lost races",s.counts.raced],["Failed",s.counts.failed],
 ["Gas balance",s.balance],["Chain time",t(s.chainTime*1000)],["Last tick round",t(s.lastTickRound)],["Next risk sweep",t(s.nextRiskRound)]];
 document.getElementById("tiles").innerHTML=tiles.map(([k,v])=>'<div class="tile"><span class="mut">'+esc(k)+'</span><b>'+esc(v)+'</b></div>').join("");
 document.getElementById("acts").innerHTML=s.actions.map(a=>'<tr><td>'+t(a.at)+'</td><td>'+esc(a.kind)+'</td><td><code>'+esc(short(a.account))+'</code></td><td>'+esc(a.outcome)+(a.tx?' <code class="mut">'+esc(short(a.tx))+'</code>':'')+'</td></tr>').join("")||'<tr><td colspan="4" class="mut">None yet</td></tr>';
 document.getElementById("contracts").innerHTML=Object.entries(s.contracts).map(([k,v])=>'<tr><th>'+esc(k)+'</th><td><code>'+esc(v)+'</code></td></tr>').join("");
 document.getElementById("errs").innerHTML=s.errors.map(e=>'<tr><td>'+t(e.at)+'</td><td class="bad">'+esc(e.message)+'</td></tr>').join("")||'<tr><td class="mut">None</td></tr>';
 }catch(e){document.getElementById("health").textContent="Status unavailable"}
}
load();setInterval(load,10000);
</script></body></html>`;
