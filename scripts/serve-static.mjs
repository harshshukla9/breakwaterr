#!/usr/bin/env node
/**
 * Serve a static export on this computer only, the way a static host would.
 *   node scripts/serve-static.mjs app/out 3000
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? "app/out");
const port = Number(process.argv[3] ?? 3000);
if (!existsSync(path.join(root, "index.html"))) {
  console.error(`no index.html in ${root}; build the app first`);
  process.exit(1);
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
};

/** The file for a URL path, or undefined when it is missing or outside the export. */
function resolve(urlPath) {
  let p;
  try {
    p = path.resolve(root, "." + decodeURIComponent(urlPath));
  } catch {
    return undefined;
  }
  if (p !== root && !p.startsWith(root + path.sep)) return undefined;
  if (existsSync(p) && statSync(p).isDirectory()) p = path.join(p, "index.html");
  return existsSync(p) && statSync(p).isFile() ? p : undefined;
}

createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") return void res.writeHead(405).end();
  const urlPath = (req.url ?? "/").split("?")[0];
  const found = resolve(urlPath);
  const file = found ?? resolve("/404.html");
  if (!file) return void res.writeHead(404).end();

  const size = statSync(file).size;
  const headers = {
    "content-type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
    "accept-ranges": "bytes",
    "cache-control": "no-cache",
  };
  // Browsers ask for video in ranges, and Safari will not play it without them.
  const m = found && /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
  let start = 0;
  let end = size - 1;
  let code = found ? 200 : 404;
  if (m) {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end) return void res.writeHead(416, { "content-range": `bytes */${size}` }).end();
    code = 206;
    headers["content-range"] = `bytes ${start}-${end}/${size}`;
  }
  headers["content-length"] = Math.max(0, end - start + 1);
  res.writeHead(code, headers);
  if (req.method === "HEAD" || size === 0) return void res.end();
  createReadStream(file, { start, end })
    .on("error", () => res.destroy())
    .pipe(res);
}).listen(port, "127.0.0.1", () => console.log(`serving ${root} on http://localhost:${port}`));
