import { createPublicClient, http } from "viem";
import { loadConfig } from "./config.ts";
import { ActivityIndexer } from "./indexer.ts";
import { Keeper } from "./keeper.ts";
import { handleMarket } from "./market.ts";

const cfg = loadConfig();
const keeper = new Keeper(cfg);

if (process.env.ONCE === "1") {
  try {
    console.log(`[${cfg.instance}] tick round`, await keeper.tickRound());
    console.log(`[${cfg.instance}] risk round`, await keeper.riskRound());
    if (keeper.status.counts.failed > 0) process.exitCode = 1;
  } catch (err) {
    keeper.status.error(err);
    process.exitCode = 1;
  }
} else {
  startDaemon();
}

function startDaemon(): void {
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
      // Single HTTPS URL (e.g. Fly): status + activity + live market data on PORT.
      keeper.httpExtra = (req, res) => handleMarket(req, res) || indexer.handle(req, res);
      console.log(`[${cfg.instance}] activity + /market/* on same port as status`);
    } else {
      keeper.httpExtra = (req, res) => handleMarket(req, res);
      indexer.serve(cfg.indexerPort);
      console.log(`[${cfg.instance}] /market/* on keeper port; activity on http://localhost:${cfg.indexerPort}/activity`);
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
  } else {
    keeper.httpExtra = (req, res) => handleMarket(req, res);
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
}
