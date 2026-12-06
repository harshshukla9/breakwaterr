import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createHandler } from "../vercel/handler.ts";

test("Vercel keeper exposes read-only routes with CORS and reuses a synced index", async () => {
  let attempts = 0;
  const handler = createHandler(() => ({
    async sync() {
      if (++attempts === 1) throw new Error("test RPC unavailable");
      return 0;
    },
    handle(req, res) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ path: req.url, items: [] }));
      return true;
    },
  }));
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const base = `http://127.0.0.1:${addr.port}`;
  try {
    const status = await fetch(base);
    assert.deepEqual(await status.json(), { service: "breakwater-keeper", chainId: 84532, readOnly: true });
    const preflight = await fetch(`${base}/activity`, { method: "OPTIONS" });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
    assert.equal((await fetch(`${base}/stats`, { method: "POST" })).status, 405);
    assert.equal((await fetch(`${base}/missing`)).status, 404);
    const failed = await fetch(`${base}/stats`);
    assert.equal(failed.status, 503);
    assert.equal(failed.headers.get("vercel-cdn-cache-control"), null);

    const [activity, stats] = await Promise.all([fetch(`${base}/activity?limit=5`), fetch(`${base}/stats`)]);
    assert.equal(activity.status, 200);
    assert.equal(stats.status, 200);
    assert.equal(activity.headers.get("access-control-allow-origin"), "*");
    assert.equal(activity.headers.get("vercel-cdn-cache-control"), "public, s-maxage=15");
    assert.deepEqual(await activity.json(), { path: "/activity?limit=5", items: [] });
    assert.deepEqual(await stats.json(), { path: "/stats", items: [] });
    assert.equal(attempts, 2);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  }
});
