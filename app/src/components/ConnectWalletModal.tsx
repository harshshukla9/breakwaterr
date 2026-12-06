"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle, X } from "lucide-react";
import { chain } from "@/lib/chain";
import { isLocal } from "@/lib/config";
import { DEV_ACCOUNTS, useWallet } from "@/lib/wallet";

const TERMS_KEY = "breakwater-terms-v1";

export function ConnectWalletModal({
  open,
  accepted,
  onAcceptedChange,
  onClose,
}: {
  open: boolean;
  accepted: boolean;
  onAcceptedChange: (v: boolean) => void;
  onClose: () => void;
}) {
  const w = useWallet();
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);

  useEffect(() => { close.current = onClose; }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement;
    dialog.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
      if (e.key !== "Tab") return;
      const controls = dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), a[href]");
      if (!controls?.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      // A provider may disable the focused button while a request is pending.
      // Recover from a disabled control or focus falling back to the body.
      const outsideControls = !Array.from(controls).includes(document.activeElement as HTMLElement);
      if (outsideControls || (e.shiftKey && document.activeElement === first)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="connect-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialog}
        className="connect-modal bt gl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="connect-wallet-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="connect-modal-header">
          <h2 id="connect-wallet-title">Connect wallet</h2>
          <button type="button" className="connect-modal-close" aria-label="Close" onClick={onClose}>
            <X size={14} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
        <p className="connect-modal-lede">
          {isLocal
            ? "Breakwater runs on a local chain with mock tokens. One transaction sets up your account."
            : `Breakwater runs on ${chain.name} with test tokens. One transaction sets up your account.`}
        </p>

        <label className="connect-modal-check">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(e) => {
              onAcceptedChange(e.target.checked);
              localStorage.setItem(TERMS_KEY, e.target.checked ? "1" : "0");
            }}
          />
          <span>I am not a US person or in a restricted country. Breakwater is unaudited, so I will use small amounts.</span>
        </label>

        <div className="connect-wallet-list">
          {w.injectedWallets.map((iw) => (
            <button
              key={iw.rdns}
              type="button"
              className="connect-wallet-btn"
              disabled={!accepted || w.connecting}
              onClick={async () => {
                if (await w.connectInjected(iw)) onClose();
              }}
            >
              {iw.icon ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={iw.icon} alt="" width={20} height={20} style={{ borderRadius: 4 }} />
              ) : (
                <WalletGlyph />
              )}
              Continue with {iw.name}
            </button>
          ))}
          {!w.injectedWallets.length && (
            <button
              type="button"
              className="connect-wallet-btn"
              disabled={!accepted || w.connecting}
              onClick={async () => {
                if (await w.connectInjected()) onClose();
              }}
            >
              <WalletGlyph />
              Continue with MetaMask
            </button>
          )}
          {isLocal &&
            DEV_ACCOUNTS.map((d, i) => (
              <button
                key={d.key}
                type="button"
                className="connect-wallet-btn ghost"
                disabled={!accepted}
                onClick={() => {
                  if (w.connectDev(i)) onClose();
                }}
              >
                {d.label}
              </button>
            ))}
        </div>
        {!accepted && <p className="mono connect-modal-hint">Tick the box to continue</p>}

        <span className="sr-only" role="status" aria-atomic="true">{w.connecting ? "Confirm the connection in your wallet…" : ""}</span>
        <span className="sr-only" role="alert" aria-atomic="true">{w.error ?? ""}</span>
        {w.connecting && <div className="notice tx-feedback" aria-hidden="true"><LoaderCircle size={18} className="tx-spinner" /><span>Confirm the connection in your wallet…</span></div>}
        {w.error && <div className="notice bad">{w.error}</div>}
      </div>
    </div>,
    document.body
  );
}

function WalletGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="6" width="18" height="13" rx="3" />
      <path d="M16 12.5h2M3 10h18" />
    </svg>
  );
}

export { TERMS_KEY };
