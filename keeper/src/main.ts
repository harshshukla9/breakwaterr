import { createPublicClient, http } from "viem";
import { loadConfig } from "./config.ts";
import { ActivityIndexer } from "./indexer.ts";
import { Keeper } from "./keeper.ts";

const cfg = loadConfig();
const keeper = new Keeper(cfg);

let indexTimer: NodeJS.Timeout | undefined;
if (cfg.indexerPort > 0) {
  const indexer = new ActivityIndexer({
    client: createPublicClient({ transport: http(cfg.rpcUrl) }),
    planManager: cfg.planManager,
    guardRouter: cfg.guardRouter,
    startBlock: cfg.startBlock,
    window: cfg.logWindow,
    file: cfg.indexerFile,
  });
  if (cfg.indexerPort === cfg.port) {
    // Single HTTPS URL (e.g. Fly): status + /activity + /stats on PORT.
    keeper.httpExtra = (req, res) => indexer.handle(req, res);
    console.log(`[${cfg.instance}] activity feed on same port as status (/activity, /stats)`);
  } else {
    indexer.serve(cfg.indexerPort);
    console.log(`[${cfg.instance}] activity feed on http://localhost:${cfg.indexerPort}/activity`);
  }
  const run = async () => {
    try {
      await indexer.sync();
    } catch (err) {
      keeper.status.error(err);
    }
    indexTimer = setTimeout(run, cfg.indexerPollMs);
  };
  void run();
}

keeper.start();
console.log(
  `[${cfg.instance}] keeper ${keeper.account.address} on ${cfg.rpcUrl}, PlanManager ${cfg.planManager}` +
    (cfg.port > 0 ? `, status on http://localhost:${cfg.port}` : ""),
);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    keeper.stop();
    clearTimeout(indexTimer);
    process.exit(0);
  });
}
