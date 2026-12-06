import { readFileSync } from "node:fs";
import { Buffer } from "node:buffer";

const token = process.env.VERCEL_TOKEN;
const teamId = process.env.VERCEL_TEAM_ID;
if (!token || !teamId) throw new Error("Set VERCEL_TOKEN and VERCEL_TEAM_ID");

const name = "breakwater-keeper";
const projectPath = `/v9/projects/${name}`;
const api = (path, method = "GET", body) => fetch(`https://api.vercel.com${path}?teamId=${encodeURIComponent(teamId)}`, {
  method,
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

async function result(res) {
  const data = await res.json();
  if (!res.ok) throw new Error(`Vercel HTTP ${res.status}: ${data.error?.message ?? res.statusText}`);
  return data;
}

const root = new URL("../../", import.meta.url);
const files = [];
function add(file, contents) {
  files.push({ file, data: Buffer.from(contents).toString("base64"), encoding: "base64" });
}
for (const path of [
  "deployments/base-sepolia.json",
  "keeper/src/indexer.ts",
  "keeper/src/market.ts",
  "keeper/vercel/handler.ts",
  "sdk/abi.ts",
  "sdk/decode.ts",
  "sdk/package.json",
  "sdk/symbols.ts",
]) add(path, readFileSync(new URL(path, root)));
for (const [sourced, target] of [
  ["keeper/package.json", "package.json"],
  ["keeper/package-lock.json", "package-lock.json"],
  ["keeper/vercel/vercel.json", "vercel.json"],
]) add(target, readFileSync(new URL(sourced, root)));
const tsconfig = JSON.parse(readFileSync(new URL("keeper/tsconfig.json", root), "utf8"));
add("tsconfig.json", JSON.stringify({
  ...tsconfig,
  compilerOptions: { ...tsconfig.compilerOptions, rewriteRelativeImportExtensions: true },
  include: ["api", "keeper", "sdk"],
}));
add("api/keeper.ts", 'export { default } from "../keeper/vercel/handler.ts";\n');

const existing = await api(projectPath);
const project = await result(existing.status === 404
  ? await api("/v9/projects", "POST", { name, framework: null })
  : existing);
if (project.name !== name) throw new Error("Unexpected Vercel project name");

const deployment = await result(await api("/v13/deployments", "POST", {
  name,
  project: project.id,
  target: "production",
  projectSettings: { framework: null, nodeVersion: "24.x" },
  files,
}));
console.log(JSON.stringify({ id: deployment.id, url: deployment.url, inspectorUrl: deployment.inspectorUrl }));
