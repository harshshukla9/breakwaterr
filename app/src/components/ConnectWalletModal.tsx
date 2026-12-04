"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle, X } from "lucide-react";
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
        className="connect-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="connect-wallet-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="connect-modal-header">
          <h2 id="connect-wallet-title">Connect wallet</h2>
          <button type="button" className="connect-modal-close" aria-label="Close" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <label className="check">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(e) => {
              onAcceptedChange(e.target.checked);
              localStorage.setItem(TERMS_KEY, e.target.checked ? "1" : "0");
            }}
          />
          <span>I am not a US person. Breakwater is unaudited — use small amounts.</span>
        </label>

        <div className="connect-wallet-grid">
          {w.injectedWallets.map((iw) => (
            <button
              key={iw.rdns}
              type="button"
              disabled={!accepted || w.connecting}
              onClick={async () => {
                if (await w.connectInjected(iw)) onClose();
              }}
            >
              {iw.icon ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={iw.icon} alt="" width={20} height={20} style={{ borderRadius: 4 }} />
              ) : null}
              {iw.name}
            </button>
          ))}
          {!w.injectedWallets.length && (
            <button
              type="button"
              disabled={!accepted || w.connecting}
              onClick={async () => {
                if (await w.connectInjected()) onClose();
              }}
            >
              Connect wallet
            </button>
          )}
          {isLocal &&
            DEV_ACCOUNTS.map((d, i) => (
              <button
                key={d.key}
                type="button"
                className="ghost"
                disabled={!accepted}
                onClick={() => {
                  if (w.connectDev(i)) onClose();
                }}
              >
                {d.label}
              </button>
            ))}
        </div>

        <span className="sr-only" role="status" aria-atomic="true">{w.connecting ? "Confirm the connection in your wallet…" : ""}</span>
        <span className="sr-only" role="alert" aria-atomic="true">{w.error ?? ""}</span>
        {w.connecting && <div className="notice tx-feedback" aria-hidden="true"><LoaderCircle size={18} className="tx-spinner" /><span>Confirm the connection in your wallet…</span></div>}
        {w.error && <div className="notice bad">{w.error}</div>}
      </div>
    </div>,
    document.body
  );
}

export { TERMS_KEY };
