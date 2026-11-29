"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { short } from "@/lib/format";
import { useWallet } from "@/lib/wallet";
import { ConnectWalletModal, TERMS_KEY } from "@/components/ConnectWalletModal";
import { NAV_LINKS, PRIMARY_CTA } from "./lib/site";

export default function Navigation() {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => setAccepted(localStorage.getItem(TERMS_KEY) === "1"), []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !nav.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  return (
    <header className="site-header">
      <nav className="navigation frost" aria-label="Main navigation" ref={nav}>
        <a href="#top" className="wordmark" aria-label="Breakwater home" onClick={() => setOpen(false)}>
          <Image src="/breakwater-logo.svg" width={23} height={23} alt="" aria-hidden="true" />
          <span>BREAKWATER</span>
        </a>
        <div className="nav-links" id="navigation-links" data-open={open}>
          {NAV_LINKS.map((link) => (
            <Link key={link.href} href={link.href} onClick={() => setOpen(false)}>
              {link.label}
            </Link>
          ))}
        </div>
        <div className="nav-actions">
          {w.address ? (
            <button type="button" className="pill nav-launch" onClick={() => w.disconnect()}>
              {short(w.address)} · Disconnect
            </button>
          ) : (
            <button type="button" className="pill nav-launch" onClick={() => setWalletOpen(true)}>
              {PRIMARY_CTA}
            </button>
          )}
          <button
            type="button"
            ref={trigger}
            className="menu-toggle"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            aria-controls="navigation-links"
            onClick={() => setOpen((current) => !current)}
          >
            {open ? <X size={21} aria-hidden="true" /> : <Menu size={21} aria-hidden="true" />}
          </button>
        </div>
      </nav>

      <ConnectWalletModal
        open={walletOpen && !w.address}
        accepted={accepted}
        onAcceptedChange={setAccepted}
        onClose={() => setWalletOpen(false)}
      />
    </header>
  );
}
