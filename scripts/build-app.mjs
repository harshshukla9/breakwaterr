#!/usr/bin/env node
/**
 * Build the static app for one deployment file. Works in any shell, Windows cmd included.
 *   node scripts/build-app.mjs deployments/base-sepolia.json
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { ROOT, checkNode, die, log, runSync } from "./lib.mjs";

const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!arg) die("pass a deployment file, for example: node scripts/build-app.mjs deployments/base-sepolia.json");
const file = path.resolve(ROOT, arg);

checkNode();
// Without this check the app builds happily with no addresses and shows "No deployment configured".
if (!existsSync(file)) die(`${file} does not exist. Deploy first, then build.`);

log(`building app for ${path.relative(ROOT, file)}…`);
runSync("npm", ["run", "build"], { cwd: `${ROOT}/app`, env: { BREAKWATER_DEPLOYMENT: file } }).then(
  () => log("done: app/out"),
  (err) => die(err.message),
);
