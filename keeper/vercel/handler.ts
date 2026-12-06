import type { IncomingMessage, ServerResponse } from "node:http";
import { createPublicClient, getAddress, http } from "viem";
import deployment from "../../deployments/base-sepolia.json" with { type: "json" };
import { ActivityIndexer } from "../src/indexer.ts";
import { handleMarket } from "../src/market.ts";

const routes = new Set(["/", "/activity", "/stats", "/market/quotes", "/market/overview", "/market/dca"]);
const maxAge = 15;

function json(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

export function createHandler(makeIndexer: () => Pick<ActivityIndexer, "handle" | "sync">) {
  let indexer: ReturnType<typeof makeIndexer> | undefined;
  let syncedAt = 0;
  let syncing: Promise<void> | undefined;

  return async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-methods", "GET, OPTIONS");
    res.setHeader("access-control-allow-headers", "content-type");

    if (!routes.has(path)) return json(res, 404, { error: "not found" });
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }
    if (req.method !== "GET") {
      res.setHeader("allow", "GET, OPTIONS");
      return json(res, 405, { error: "method not allowed" });
    }
    if (path === "/") {
      return json(res, 200, { service: "breakwater-keeper", chainId: deployment.chainId, readOnly: true });
    }
    if (path.startsWith("/market/")) {
      res.setHeader("vercel-cdn-cache-control", "public, s-maxage=30");
      await new Promise<void>((resolve) => {
        res.once("finish", resolve);
        res.once("close", resolve);
        handleMarket(req, res);
      });
      return;
    }

    const feed = indexer ??= makeIndexer();
    try {
      if (Date.now() - syncedAt >= maxAge * 1000) {
        syncing ??= feed.sync().then(() => { syncedAt = Date.now(); }).finally(() => { syncing = undefined; });
        await syncing;
      }
    } catch (err) {
      console.error("Activity index sync failed", err);
      return json(res, 503, { error: "activity unavailable" });
    }
    res.setHeader("vercel-cdn-cache-control", `public, s-maxage=${maxAge}`);
    feed.handle(req, res);
  };
}

export default createHandler(() => new ActivityIndexer({
  client: createPublicClient({ transport: http("https://base-sepolia-rpc.publicnode.com") }),
  planManager: getAddress(deployment.planManager),
  guardRouter: getAddress(deployment.guardRouter),
  startBlock: BigInt(deployment.startBlock),
  window: 50_000n,
}));
