// node server.mjs [port]: serve dist/ for the SDK.
// - CORS + Cross-Origin-Resource-Policy: cross-origin, so any page (also a cross-origin-isolated one) can load the SDK
// - HTML pages get COOP/COEP, so the demo is cross-origin isolated and WASM can use threads
// - precompressed .br files when the client accepts brotli
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const DIST = path.resolve(import.meta.dirname, "..", "dist");
const PORT = Number(process.argv[2] || process.env.PORT || 7890);
const HOST = process.env.HOST || "127.0.0.1";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".wasm": "application/wasm", ".onnx": "application/octet-stream",
  ".map": "application/json", ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".css": "text/css" };

http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  if (rel.startsWith("taigi-tts/")) rel = rel.slice("taigi-tts/".length);   // also works without path stripping
  if (rel === "" || rel.endsWith("/")) rel += "index.html";
  const file = path.resolve(DIST, rel);
  // COEP/COOP on every response: worker scripts (ORT's pthread workers) need COEP themselves to be cross-origin
  // isolated, else threaded WASM hangs waiting for its workers
  const h = { "Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin", "Vary": "Accept-Encoding",
    "Cross-Origin-Embedder-Policy": "require-corp", "Cross-Origin-Opener-Policy": "same-origin" };
  if (req.method === "OPTIONS") { res.writeHead(204, { ...h, "Access-Control-Allow-Methods": "GET, HEAD", "Access-Control-Allow-Headers": "*" }); return res.end(); }
  if (!file.startsWith(DIST + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile() || rel.endsWith(".br")) {
    res.writeHead(404, { ...h, "Content-Type": "text/plain" }); return res.end("not found");
  }
  const ext = path.extname(file);
  h["Content-Type"] = TYPES[ext] || (path.basename(file) === "LICENSE" ? "text/plain; charset=utf-8" : "application/octet-stream");
  // ?v=<manifest version> URLs never change; everything else is revalidated (Last-Modified / 304)
  h["Cache-Control"] = url.searchParams.has("v") ? "public, max-age=31536000, immutable" : "no-cache";
  const mtime = fs.statSync(file).mtime;
  mtime.setMilliseconds(0);
  h["Last-Modified"] = mtime.toUTCString();
  const since = Date.parse(req.headers["if-modified-since"] || "");
  if (!Number.isNaN(since) && since >= mtime.getTime()) { res.writeHead(304, h); return res.end(); }
  let send = file;
  if (/\bbr\b/.test(req.headers["accept-encoding"] || "") && fs.existsSync(file + ".br")) { send = file + ".br"; h["Content-Encoding"] = "br"; }
  h["Content-Length"] = fs.statSync(send).size;
  res.writeHead(200, h);
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(send).pipe(res);
}).listen(PORT, HOST, () => console.log(`taigi-tts SDK on http://${HOST}:${PORT}/ (dist ${DIST})`));
