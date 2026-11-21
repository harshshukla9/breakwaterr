"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { chain } from "@/lib/chain";
import { cfg, isLocal } from "@/lib/config";
import { useMarket, useMeta } from "@/lib/data";
import { short } from "@/lib/format";
import { DEV_ACCOUNTS, useWallet, WalletProvider } from "@/lib/wallet";
import { MarketPill } from "./ui";

const NAV = [
  ["/", "Dashboard"],
  ["/plan/", "Plan"],
  ["/borrow/", "Cash out"],
  ["/exit/", "Withdraw"],
  ["/about/", "Guard rules"],
] as const;

export function Shell({ children }: { children: ReactNode }) {
  return (
    <WalletProvider>
      <Header />
      <main>{cfg.planManager ? children : <NotConfigured />}</main>
      <footer>
        Breakwater runs on {chain.name}. Not offered to US persons. The contracts are unaudited, so use small amounts.{" "}
        {cfg.dewebUrl && (
          <>
            A lite edition is <a href={cfg.dewebUrl}>served from chain on DeWEB</a>.
          </>
        )}
      </footer>
    </WalletProvider>
  );
}

function NotConfigured() {
  return (
    <div className="card">
      <h2>No deployment configured</h2>
      <p className="mut">
        Build with <code>BREAKWATER_DEPLOYMENT=path/to/deployment.json</code>, or run{" "}
        <code>contracts/script/DeployLocal.s.sol</code> to write <code>deployments/local.json</code>.
      </p>
    </div>
  );
}

function Header() {
  const path = usePathname();
  const { meta } = useMeta();
  const market = useMarket(meta).data;
  return (
    <header className="top">
      <div className="top-inner">
        <Link href="/" className="brand">
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
            <path d="M2 15c3 0 3-2 5-2s2 2 5 2 3-2 5-2 2 2 5 2v3c-3 0-3-2-5-2s-2 2-5 2-3-2-5-2-2 2-5 2z" fill="currentColor" opacity=".45" />
            <path d="M4 12V6l8-3 8 3v6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
          </svg>
          Breakwater
        </Link>
        <nav className="nav">
          {NAV.map(([href, label]) => (
            <Link key={href} href={href} className={path === href || (href !== "/" && path?.startsWith(href)) ? "on" : ""}>
              {label}
            </Link>
          ))}
        </nav>
        <MarketPill state={market?.state} paused={market?.paused} />
        <Connect />
      </div>
    </header>
  );
}

const TERMS_KEY = "breakwater-terms-v1";

function Connect() {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const [accepted, setAccepted] = useState(false);
  useEffect(() => setAccepted(localStorage.getItem(TERMS_KEY) === "1"), []);

  if (w.address) {
    return (
      <div className="row">
        <span className="pill" title={w.address}>
          {w.kind === "dev" ? "Dev · " : ""}
          {short(w.address)}
        </span>
        <button className="ghost small" onClick={w.disconnect}>
          Disconnect
        </button>
      </div>
    );
  }
  return (
    <div style={{ position: "relative" }}>
      <button onClick={() => setOpen((o) => !o)}>Connect</button>
      {open && (
        <div className="card stack" style={{ position: "absolute", right: 0, top: 44, width: 340, zIndex: 20, boxShadow: "0 8px 30px rgba(0,0,0,.15)" }}>
          <label className="check">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => {
                setAccepted(e.target.checked);
                localStorage.setItem(TERMS_KEY, e.target.checked ? "1" : "0");
              }}
            />
            <span>
              I am not a US person, and I understand Breakwater is unaudited software for small amounts. xStocks are
              offered only to eligible participants.
            </span>
          </label>
          <button
            disabled={!accepted || w.connecting}
            onClick={async () => {
              await w.connectInjected();
              setOpen(false);
            }}
          >
            {w.hasInjected ? "Connect OKX Wallet or browser wallet" : "No wallet detected"}
          </button>
          {isLocal && (
            <div className="stack">
              <div className="mut small">Local chain: use an anvil dev account. These can sign a real EIP-7702 delegation.</div>
              {DEV_ACCOUNTS.map((d, i) => (
                <button
                  key={d.key}
                  className="ghost small"
                  disabled={!accepted}
                  onClick={() => {
                    w.connectDev(i);
                    setOpen(false);
                  }}
                >
                  {d.label}
                </button>
              ))}
            </div>
          )}
          {w.error && <div className="notice bad">{w.error}</div>}
        </div>
      )}
    </div>
  );
}
