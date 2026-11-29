"use client";

import { useState } from "react";
import { underlyingSymbol } from "@/lib/stocks";

const LOCAL: Record<string, string> = {
  USDC: "/logos/usdc.svg",
  USDG: "/logos/usdg.svg",
};

/** Domain fallbacks when ticker CDN misses. */
const DOMAIN: Record<string, string> = {
  NVDA: "nvidia.com",
  SPY: "ssga.com",
  AAPL: "apple.com",
  MSFT: "microsoft.com",
  GOOGL: "abc.xyz",
  GOOG: "abc.xyz",
  AMZN: "amazon.com",
  META: "meta.com",
  TSLA: "tesla.com",
  QQQ: "invesco.com",
  AMD: "amd.com",
  AVGO: "broadcom.com",
  NFLX: "netflix.com",
  COST: "costco.com",
  JPM: "jpmorganchase.com",
};

function tickerLogoUrl(ticker: string) {
  return `https://logoapi.sh/ticker/${encodeURIComponent(ticker)}.svg`;
}

function domainLogoUrl(domain: string) {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`;
}

export function assetLogoSrc(symbol: string): string {
  const raw = symbol.trim().toUpperCase();
  if (LOCAL[raw]) return LOCAL[raw];
  const ticker = underlyingSymbol(raw);
  if (LOCAL[ticker]) return LOCAL[ticker];
  return tickerLogoUrl(ticker);
}

/** Icon + ticker label (NVDAx shows xStock mark with underlying logo). */
export function AssetSymbol({
  symbol,
  size = 22,
  showUnderlying = false,
  className,
}: {
  symbol: string;
  size?: number;
  /** Show "NVDAx · NVDA" when symbol is an xStock. */
  showUnderlying?: boolean;
  className?: string;
}) {
  const raw = symbol.trim();
  const upper = raw.toUpperCase();
  const under = underlyingSymbol(upper);
  const isXStock = upper !== under && upper.endsWith("X");
  const [src, setSrc] = useState(() => assetLogoSrc(upper));
  const [failed, setFailed] = useState(false);

  const label = showUnderlying && isXStock ? `${raw} · ${under}` : raw;

  return (
    <span className={`asset-symbol${className ? ` ${className}` : ""}`}>
      {!failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          width={size}
          height={size}
          className="asset-symbol-icon"
          onError={() => {
            const domain = DOMAIN[under];
            if (domain && !src.includes("favicons")) {
              setSrc(domainLogoUrl(domain));
              return;
            }
            setFailed(true);
          }}
        />
      ) : (
        <span className="asset-symbol-fallback" style={{ width: size, height: size, fontSize: size * 0.4 }}>
          {under.slice(0, 2)}
        </span>
      )}
      <span className="asset-symbol-text">{label}</span>
    </span>
  );
}
