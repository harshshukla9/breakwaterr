import { loadConfig } from "./config.ts";
import { Keeper } from "./keeper.ts";

const cfg = loadConfig();
const keeper = new Keeper(cfg);
keeper.start();
console.log(
  `[${cfg.instance}] keeper ${keeper.account.address} on ${cfg.rpcUrl}, PlanManager ${cfg.planManager}` +
    (cfg.port > 0 ? `, status on http://localhost:${cfg.port}` : ""),
);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    keeper.stop();
    process.exit(0);
  });
}
