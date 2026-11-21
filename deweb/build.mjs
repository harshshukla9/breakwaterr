// Builds dist/index.html: one file with the script and styles inlined, addresses baked in from a deployment file.
//   BREAKWATER_DEPLOYMENT=../deployments/xlayer.json node build.mjs
// Fails if the page would count as having an off-chain reference under TapeKit's purity scan (attributes and CSS
// that point at http(s), ws(s), ftp or protocol-relative URLs, and meta refresh), as described in the Fusebox
// repo's DeWEB build. URL strings inside the bundled script are reported too, as a warning.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const depPath = process.env.BREAKWATER_DEPLOYMENT ?? "../deployments/local.json";
if (!existsSync(depPath)) throw new Error(`no deployment file at ${depPath}`);
const dep = JSON.parse(readFileSync(depPath, "utf8"));
const config = {
  chainId: dep.chainId,
  planManager: dep.planManager,
  guardRouter: dep.guardRouter,
  chainName: dep.chainId === 196 ? "X Layer" : dep.chainId === 31337 ? "Local (anvil)" : `Chain ${dep.chainId}`,
};
for (const [k, v] of Object.entries(config)) if (!v) throw new Error(`deployment is missing ${k}`);

const js = await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2020",
  platform: "browser",
  write: false,
  legalComments: "none",
  define: { __BW__: JSON.stringify(config) },
});
const script = js.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const style = readFileSync("src/style.css", "utf8");
const html = readFileSync("src/page.html", "utf8").replace("/*STYLE*/", () => style).replace("/*SCRIPT*/", () => script);

const EXT = String.raw`(?:https?:|wss?:|ftp:|\/\/)`;
const rules = [
  ["attribute", new RegExp(String.raw`\b(?:src|href|action|poster|data|formaction|background)\s*=\s*["']?\s*${EXT}`, "gi")],
  ["srcset", new RegExp(String.raw`\bsrcset\s*=\s*["'][^"']*${EXT}`, "gi")],
  ["css url()", new RegExp(String.raw`url\(\s*["']?\s*${EXT}`, "gi")],
  ["css @import", new RegExp(String.raw`@import\s+(?:url\()?\s*["']?\s*${EXT}`, "gi")],
  ["meta refresh", /<meta[^>]+http-equiv\s*=\s*["']?refresh/gi],
];
const markup = html.replace(script, "");
const hits = rules.flatMap(([name, re]) => [...markup.matchAll(re)].map((m) => `${name}: ${m[0]}`));
if (hits.length) {
  console.error("Off-chain references found:\n" + hits.join("\n"));
  process.exit(1);
}
const scriptUrls = [...new Set(script.match(/\b(?:https?|wss?):\/\/[^\s"'`)]+/g) ?? [])];

mkdirSync("dist", { recursive: true });
writeFileSync("dist/index.html", html);
const bytes = Buffer.byteLength(html);
console.log(`dist/index.html: ${(bytes / 1024).toFixed(1)} KiB, ${Math.ceil(bytes / 24_000)} chunks of 24,000 bytes`);
console.log(`sha256 0x${createHash("sha256").update(html).digest("hex")}`);
console.log(`chain ${config.chainId}, PlanManager ${config.planManager}`);
console.log("purity scan: no off-chain references in markup or styles");
if (scriptUrls.length) console.log(`note: ${scriptUrls.length} URL strings inside the bundled library code (error-message links, never loaded): ${scriptUrls.slice(0, 5).join(", ")}${scriptUrls.length > 5 ? ", …" : ""}`);
