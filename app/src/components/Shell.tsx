"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { chain } from "@/lib/chain";
import { cfg, isMockStack } from "@/lib/config";
import { short } from "@/lib/format";
import { useWallet, WalletProvider } from "@/lib/wallet";
import { ConnectWalletModal, TERMS_KEY } from "@/components/ConnectWalletModal";
import { BracketCursor, Logo, NetworkBanner, ThemeToggle, Ticker } from "@/components/site/bits";

const NAV = [
  { href: "/", label: "Dashboard" },
  { href: "/portfolio/", label: "Portfolio", wide: true },
  { href: "/plan/", label: "Plan" },
  { href: "/borrow/", label: "Cash out" },
  { href: "/exit/", label: "Withdraw" },
  { href: "/about/", label: "Guards" },
] as const;

export function Shell({ children }: { children: ReactNode }) {
  return (
    <WalletProvider>
      <BracketCursor />
      <ShellInner>{children}</ShellInner>
    </WalletProvider>
  );
}

function ShellInner({ children }: { children: ReactNode }) {
  const w = useWallet();
  const path = usePathname();
  const home = path === "/" || path === "";

  // Signed out on "/", the page renders the landing with its own header.
  if (!w.address && home) return <>{children}</>;

  return (
    <div className="bw-app">
      <a className="skip-link" href="#app-main">
        Skip to content
      </a>
      <NetworkBanner />
      <header className="glass bw-header">
        <div className="bw-header-in">
          <Link href="/" className="bw-brand" aria-label="Breakwater home">
            <Logo />
            <span className="hide-sm">Breakwater</span>
          </Link>
          <nav className="appnav bw-pillnav" aria-label="App">
            {NAV.map((n) => {
              const active = n.href === "/" ? home : path?.startsWith(n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={active ? "page" : undefined}
                  className={"wide" in n ? "hide-sm" : undefined}
                >
                  {n.label}
                </Link>
              );
            })}
          </nav>
          <div className="bw-header-actions">
            <span className="bw-chip mono hide-sm">
              <span aria-hidden="true" className="bw-chip-dot" style={{ background: isMockStack ? "var(--wa)" : "var(--ok)" }} />
              {chain.name}
            </span>
            <ThemeToggle />
            <WalletChip />
          </div>
        </div>
      </header>
      <Ticker />
      <main key={path} id="app-main" className="appbody bw-main" tabIndex={-1}>
        {cfg.planManager ? children : <NotConfigured />}
      </main>
      <footer className="bw-app-foot">
        Breakwater on {chain.name}. Not offered to US persons or users in restricted countries. Unaudited, so use small amounts.
        {isMockStack && " Demo tokens and a mock Morpho market: no real yield or stocks."}
      </footer>
    </div>
  );
}

function NotConfigured() {
  return (
    <div className="dashboard-card">
      <h2>No deployment configured</h2>
      <p className="dashboard-muted">
        Build with <code>BREAKWATER_DEPLOYMENT=../deployments/base-sepolia.json</code>.
      </p>
    </div>
  );
}

function WalletChip() {
  const w = useWallet();
  const [modal, setModal] = useState(false);
  const [menu, setMenu] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => setAccepted(localStorage.getItem(TERMS_KEY) === "1"), []);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !wrap.current?.contains(e.target)) setMenu(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [menu]);

  if (w.address) {
    return (
      <div ref={wrap} className="bw-wallet">
        <button type="button" className="brk mono bw-wallet-chip" title={w.address} aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
          {w.kind === "dev" ? "Dev · " : ""}
          {short(w.address)}
        </button>
        {menu && (
          <div className="glass bw-menu" role="menu">
            <p className="mono bw-menu-addr">{w.address}</p>
            <button
              type="button"
              role="menuitem"
              className="bw-btn bw-btn-ghost"
              onClick={() => {
                setMenu(false);
                w.disconnect();
              }}
            >
              Disconnect
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <button type="button" className="brk bw-wallet-chip" onClick={() => setModal(true)}>
        Connect
      </button>
      <ConnectWalletModal open={modal} accepted={accepted} onAcceptedChange={setAccepted} onClose={() => setModal(false)} />
    </>
  );
}
