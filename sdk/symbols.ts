/**
 * The stock behind an xStock symbol: NVDAx gives NVDA, and so does wNVDAx. The wrapped form is the one
 * Chainlink prices and Morpho accepts as collateral on X Layer.
 *
 * Pass the symbol as the token reports it. The wrapped form is recognised by its lowercase "w" and "x", so
 * that a ticker that really starts with W (WMTx) keeps its first letter.
 */
export function underlyingSymbol(symbol: string): string {
  const raw = symbol.trim();
  const wrapped = /^w([A-Z0-9.-]+)x$/.exec(raw);
  if (wrapped) return wrapped[1];
  const s = raw.toUpperCase();
  if (s.endsWith("X") && s.length > 1 && !["SPX", "VIX"].includes(s)) return s.slice(0, -1);
  return s;
}
