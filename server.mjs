// flowboard server: serves public/ and stores boards as JSON files. Node stdlib only.
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, "public");
const SEEDS = path.join(ROOT, "seeds");
const DATA = process.env.FLOWBOARD_DATA || path.join(ROOT, "data");
const PORT = Number(process.env.PORT || 8090);
const MAX_BODY = 8 * 1024 * 1024;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

const send = (res, code, body, type = "application/json; charset=utf-8") => {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const readJson = async file => JSON.parse(await fs.readFile(file, "utf8"));
const exists = f => fs.access(f).then(() => true, () => false);

async function listBoards() {
  const names = new Set();
  for (const dir of [SEEDS, DATA]) {
    for (const f of await fs.readdir(dir).catch(() => [])) if (f.endsWith(".json") && ID.test(f.slice(0, -5))) names.add(f.slice(0, -5));
  }
  const out = [];
  for (const id of [...names].sort()) {
    const file = (await exists(path.join(DATA, id + ".json"))) ? path.join(DATA, id + ".json") : path.join(SEEDS, id + ".json");
    const d = await readJson(file).catch(() => null);
    out.push({ id, title: (d && d.title) || id, kind: (d && d.kind) || "flow", seeded: await exists(path.join(SEEDS, id + ".json")) });
  }
  return out;
}

function body(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > MAX_BODY) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function api(req, res, parts) {
  // /api/boards, /api/boards/:id, /api/seeds/:id
  if (parts[0] === "boards" && parts.length === 1 && req.method === "GET") return send(res, 200, await listBoards());
  const id = parts[1];
  if (!id || !ID.test(id) || parts.length !== 2) return send(res, 404, { error: "not found" });
  if (parts[0] === "seeds" && req.method === "GET") {
    const f = path.join(SEEDS, id + ".json");
    return (await exists(f)) ? send(res, 200, await fs.readFile(f)) : send(res, 404, { error: "no seed" });
  }
  if (parts[0] !== "boards") return send(res, 404, { error: "not found" });
  const file = path.join(DATA, id + ".json");
  if (req.method === "GET") {
    if (await exists(file)) return send(res, 200, await fs.readFile(file));
    const seed = path.join(SEEDS, id + ".json");
    return (await exists(seed)) ? send(res, 200, await fs.readFile(seed)) : send(res, 404, { error: "no board" });
  }
  if (req.method === "PUT") {
    let doc;
    try { doc = JSON.parse(await body(req)); } catch (e) { return send(res, e.message === "too large" ? 413 : 400, { error: e.message }); }
    if (!doc || doc.v !== 1 || !Array.isArray(doc.nodes) || !Array.isArray(doc.edges)) return send(res, 400, { error: "not a board" });
    await fs.mkdir(DATA, { recursive: true });
    const tmp = file + "." + process.pid + ".tmp";
    await fs.writeFile(tmp, JSON.stringify(doc));
    await fs.rename(tmp, file);
    return send(res, 200, { ok: true, savedAt: new Date().toISOString() });
  }
  if (req.method === "DELETE") { await fs.rm(file, { force: true }); return send(res, 200, { ok: true }); }
  return send(res, 405, { error: "method" });
}

async function serveStatic(req, res, pathname) {
  const rel = pathname === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "");
  const file = path.resolve(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, "forbidden", "text/plain");
  try { send(res, 200, await fs.readFile(file), TYPES[path.extname(file)] || "application/octet-stream"); }
  catch { send(res, 404, "not found", "text/plain"); }
}

http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, "http://x");
    if (pathname === "/healthz") return send(res, 200, { ok: true });
    if (pathname.startsWith("/api/")) return await api(req, res, pathname.slice(5).split("/").filter(Boolean));
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "method" });
    return await serveStatic(req, res, pathname);
  } catch (e) {
    console.error(e);
    send(res, 500, { error: "server" });
  }
}).listen(PORT, () => console.log(`flowboard on :${PORT}, data in ${DATA}`));
