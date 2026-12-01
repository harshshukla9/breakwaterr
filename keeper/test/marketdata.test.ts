import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { handleMarket } from "../src/market.ts";
import { underlyingSymbol } from "../../sdk/symbols.ts";

test("plain, wrapped and bare symbols give the underlying stock", () => {
  assert.equal(underlyingSymbol("NVDAx"), "NVDA");
  assert.equal(underlyingSymbol("wNVDAx"), "NVDA");
  assert.equal(underlyingSymbol(" wSPYx "), "SPY");
  assert.equal(underlyingSymbol("tsla"), "TSLA");
  assert.equal(underlyingSymbol("QQQ"), "QQQ");
});

test("a ticker that starts with W keeps its first letter, and SPX and VIX keep their X", () => {
  assert.equal(underlyingSymbol("WMTx"), "WMT");
  assert.equal(underlyingSymbol("WMT"), "WMT");
  assert.equal(underlyingSymbol("SPX"), "SPX");
  assert.equal(underlyingSymbol("VIX"), "VIX");
});

// None of these requests gets as far as Yahoo, so the test needs no network.
test("market routes reject bad input and leave other paths alone", async () => {
  const server = createServer((req, res) => {
    if (!handleMarket(req, res)) res.writeHead(418).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.equal((await fetch(`${base}/healthz`)).status, 418);
    assert.equal((await fetch(`${base}/market/nope`)).status, 404);

    const unknown = await fetch(`${base}/market/quotes?symbols=ZZZZ`);
    assert.equal(unknown.status, 400);
    assert.match(((await unknown.json()) as { error: string }).error, /not supported/);

    for (const q of ["amount=0", "amount=-5", "amount=abc", "years=50", "years=0"]) {
      const r = await fetch(`${base}/market/dca?symbol=wNVDAx&${q}`);
      assert.equal(r.status, 400, q);
      assert.match(((await r.json()) as { error: string }).error, /must be between/, q);
    }

    const preflight = await fetch(`${base}/market/quotes`, { method: "OPTIONS" });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
