"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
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

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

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

        {w.error && <div className="notice bad">{w.error}</div>}
      </div>
    </div>,
    document.body
  );
}

export { TERMS_KEY };
