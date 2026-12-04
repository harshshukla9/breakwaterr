"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Briefcase, ChartNoAxesColumnIncreasing, House, Shield, Wallet } from "lucide-react";
import { DashboardBackground, DashboardSceneryProvider } from "@/components/dashboard/DashboardScenery";
import { chain } from "@/lib/chain";
import { cfg, isMockStack } from "@/lib/config";
import { useMarket, useMeta } from "@/lib/data";
import { short } from "@/lib/format";
import { useWallet, WalletProvider } from "@/lib/wallet";
import { ConnectWalletModal, TERMS_KEY } from "@/components/ConnectWalletModal";
import { MarketPill } from "./ui";

const NAV = [
  { href: "/", label: "Dashboard", icon: House },
  { href: "/portfolio/", label: "Portfolio", icon: Briefcase },
  { href: "/plan/", label: "Plan", icon: ChartNoAxesColumnIncreasing },
  { href: "/borrow/", label: "Cash out", icon: Wallet },
  { href: "/exit/", label: "Withdraw", icon: Wallet },
  { href: "/about/", label: "Guards", icon: Shield },
] as const;

export function Shell({ children }: { children: ReactNode }) {
  return (
    <WalletProvider>
      <ShellInner>{children}</ShellInner>
    </WalletProvider>
  );
}

function ShellInner({ children }: { children: ReactNode }) {
  const w = useWallet();
  const path = usePathname();
  const showLanding = !w.address && (path === "/" || path === "");

  if (showLanding) {
    return <>{children}</>;
  }

  return (
    <DashboardSceneryProvider>
      <div className="dashboard-shell">
        <div className="dashboard-scenery" aria-hidden="true">
          <DashboardBackground scene="treasury-harbor" />
          <div className="dashboard-scenery-wash" />
        </div>
        <a className="skip-link" href="#dashboard-main">
          Skip to dashboard
        </a>
        <header className="dashboard-header">
          <Link href="/" className="dashboard-brand" aria-label="Breakwater home">
            <Image src="/breakwater-logo.svg" width={40} height={40} alt="" aria-hidden="true" />
            <span>BREAKWATER</span>
          </Link>
          <nav className="dashboard-nav" aria-label="Dashboard">
            {NAV.map(({ href, label, icon: Icon }) => {
              const active = href === "/" ? path === "/" || path === "" : path?.startsWith(href);
              return (
                <Link key={href} href={href} aria-current={active ? "page" : undefined}>
                  <Icon size={18} aria-hidden="true" />
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>
          <div className="dashboard-header-actions">
            <HeaderMarket />
            <ConnectChip />
          </div>
        </header>
        <main key={path} className="dashboard-main" id="dashboard-main" tabIndex={-1}>
          {cfg.planManager ? children : <NotConfigured />}
        </main>
        <p className="app-footer-note">
          Breakwater on {chain.name}. Not offered to US persons. Unaudited — use small amounts.
          {isMockStack && <> Demo tokens / mock Morpho — not real yield or stocks.</>}
        </p>
      </div>
    </DashboardSceneryProvider>
  );
}

function HeaderMarket() {
  const { meta } = useMeta();
  const market = useMarket(meta).data;
  return <MarketPill state={market?.state} paused={market?.paused} />;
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

function ConnectChip() {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const [accepted, setAccepted] = useState(false);
  useEffect(() => setAccepted(localStorage.getItem(TERMS_KEY) === "1"), []);

  if (w.address) {
    return (
      <div className="row">
        <button type="button" className="dashboard-wallet" title={w.address}>
          <Image src="/images/dashboard/icon_wallet.png" width={28} height={28} alt="" className="dashboard-header-icon" />
          <span>
            {w.kind === "dev" ? "Dev · " : ""}
            {short(w.address)}
          </span>
        </button>
        <button type="button" className="dashboard-button-secondary small" onClick={w.disconnect}>
          Disconnect
        </button>
      </div>
    );
  }

  return (
    <>
      <button type="button" className="dashboard-wallet" onClick={() => setOpen(true)}>
        <Image src="/images/dashboard/icon_wallet.png" width={28} height={28} alt="" className="dashboard-header-icon" />
        <span>Connect</span>
      </button>
      <ConnectWalletModal
        open={open}
        accepted={accepted}
        onAcceptedChange={setAccepted}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
