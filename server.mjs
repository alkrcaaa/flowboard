// flowboard server: serves public/ and stores boards, users, and sessions as JSON files. Node stdlib only.
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, "public");
const SEEDS = path.join(ROOT, "seeds");
const DATA = process.env.FLOWBOARD_DATA || path.join(ROOT, "data");
const USERS_FILE = path.join(DATA, "_users.json");
const SESSIONS_FILE = path.join(DATA, "_sessions.json");
const PORT = Number(process.env.PORT || 8090);
const MAX_BODY = 8 * 1024 * 1024;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const UNAME = /^[a-z0-9_.-]{2,32}$/;
const DUMMY_SALT = "00112233445566778899aabbccddeeff";
const DUMMY_HASH = crypto.scryptSync("dummy-constant-time-pad", DUMMY_SALT, 64).toString("hex");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

const SEC_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "same-origin",
  "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; script-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};

const send = (res, code, body, type = "application/json; charset=utf-8", extra = {}) => {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store", ...SEC_HEADERS, ...extra });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const redirect = (res, loc) => {
  res.writeHead(302, { location: loc, "cache-control": "no-store", ...SEC_HEADERS });
  res.end();
};
const readJson = async file => JSON.parse(await fs.readFile(file, "utf8"));
const exists = f => fs.access(f).then(() => true, () => false);
async function writeJsonAtomic(file, obj) {
  await fs.mkdir(DATA, { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(obj, null, 1), { mode: 0o600 });
  await fs.rename(tmp, file);
}

/* ================= AUTH & RATE LIMIT ================= */
function hashPassword(pw, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(pw, salt, 64).toString("hex");
  return { salt, hash };
}
function verifyPassword(pw, user) {
  const salt = user ? user.salt : DUMMY_SALT;
  const expected = Buffer.from(user ? user.hash : DUMMY_HASH, "hex");
  const actual = crypto.scryptSync(pw, salt, 64);
  return !!user && crypto.timingSafeEqual(actual, expected);
}
async function ensureUsers() {
  if (await exists(USERS_FILE)) return readJson(USERS_FILE);
  const envPass = process.env.FLOWBOARD_ADMIN_PASS;
  const initPass = envPass || crypto.randomBytes(12).toString("base64url");
  const { salt, hash } = hashPassword(initPass);
  const users = [{ id: "u_admin", username: "admin", role: "admin", salt, hash, createdAt: new Date().toISOString() }];
  await writeJsonAtomic(USERS_FILE, users);
  if (!envPass) console.log(`created user "admin" with password: ${initPass} (change it after first login)`);
  return users;
}
async function loadSessions() {
  if (!(await exists(SESSIONS_FILE))) return {};
  const map = await readJson(SESSIONS_FILE).catch(() => ({}));
  const now = Date.now(), clean = {};
  for (const [k, v] of Object.entries(map)) if (v && v.exp > now) clean[k] = v;
  return clean;
}
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function cookieStr(req, val, maxAgeSec) {
  const isHttps = req.headers["x-forwarded-proto"] === "https" || process.env.FORCE_SECURE_COOKIE === "1";
  return `fb_sid=${encodeURIComponent(val)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${isHttps ? "; Secure" : ""}`;
}
async function getSession(req) {
  const sid = parseCookies(req).fb_sid;
  if (!sid || !/^[a-f0-9]{64}$/.test(sid)) return null;
  const sessions = await loadSessions();
  const s = sessions[sid];
  if (!s || s.exp <= Date.now()) return null;
  return { sid, ...s };
}

const loginBuckets = new Map();
setInterval(() => {
  const cutoff = Date.now() - 15 * 60 * 1000;
  for (const [ip, b] of loginBuckets) if (b.start < cutoff) loginBuckets.delete(ip);
}, 5 * 60 * 1000).unref();
// Behind a reverse proxy (TRUST_PROXY=1) the client is the entry the proxy appended last;
// leftmost X-Forwarded-For entries are client-supplied and would let anyone dodge the limit.
function clientIp(req) {
  if (process.env.TRUST_PROXY === "1") {
    const cf = String(req.headers["cf-connecting-ip"] || "").trim(); // set by Cloudflare, client value overwritten
    if (cf) return cf;
    const last = String(req.headers["x-forwarded-for"] || "").split(",").pop().trim();
    if (last) return last;
  }
  return req.socket.remoteAddress || "unknown";
}
function checkRateLimit(ip) {
  const now = Date.now(), win = 15 * 60 * 1000, max = 10;
  let b = loginBuckets.get(ip);
  if (!b || now - b.start > win) { b = { start: now, count: 0 }; loginBuckets.set(ip, b); }
  return b.count < max;
}
function recordFailure(ip) {
  const now = Date.now(), win = 15 * 60 * 1000;
  let b = loginBuckets.get(ip);
  if (!b || now - b.start > win) b = { start: now, count: 0 };
  b.count++;
  loginBuckets.set(ip, b);
}

/* ================= BOARDS ================= */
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

function body(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function apiAuth(req, res, parts) {
  if (parts[1] === "login" && req.method === "POST") {
    const ip = clientIp(req);
    if (!checkRateLimit(ip)) return send(res, 429, { error: "Çok fazla hatalı deneme. 15 dakika sonra tekrar dene." });
    let payload;
    try { payload = JSON.parse(await body(req, 16384)); } catch { return send(res, 400, { error: "Geçersiz istek" }); }
    const username = String(payload.username || "").trim().toLowerCase();
    const password = String(payload.password || "");
    const users = await ensureUsers();
    const user = users.find(u => u.username === username) || null;
    if (!verifyPassword(password, user)) {
      recordFailure(ip);
      return send(res, 401, { error: "Kullanıcı adı veya şifre hatalı." });
    }
    loginBuckets.delete(ip);
    const sid = crypto.randomBytes(32).toString("hex");
    const sessions = await loadSessions();
    sessions[sid] = { userId: user.id, username: user.username, role: user.role, exp: Date.now() + SESSION_TTL_MS };
    await writeJsonAtomic(SESSIONS_FILE, sessions);
    return send(res, 200, { ok: true, user: { id: user.id, username: user.username, role: user.role } }, "application/json; charset=utf-8", {
      "set-cookie": cookieStr(req, sid, Math.floor(SESSION_TTL_MS / 1000)),
    });
  }
  if (parts[1] === "logout" && req.method === "POST") {
    const sess = await getSession(req);
    if (sess) {
      const sessions = await loadSessions();
      delete sessions[sess.sid];
      await writeJsonAtomic(SESSIONS_FILE, sessions);
    }
    return send(res, 200, { ok: true }, "application/json; charset=utf-8", { "set-cookie": cookieStr(req, "", 0) });
  }
  if (parts[1] === "me" && req.method === "GET") {
    const sess = await getSession(req);
    if (!sess) return send(res, 401, { error: "unauthorized" });
    return send(res, 200, { user: { id: sess.userId, username: sess.username, role: sess.role } });
  }
  return send(res, 404, { error: "not found" });
}

async function apiUsers(req, res, parts, sess) {
  if (sess.role !== "admin") return send(res, 403, { error: "forbidden" });
  const users = await ensureUsers();
  if (parts.length === 1 && req.method === "GET") {
    return send(res, 200, users.map(u => ({ id: u.id, username: u.username, role: u.role, createdAt: u.createdAt })));
  }
  if (parts.length === 1 && req.method === "POST") {
    let payload;
    try { payload = JSON.parse(await body(req, 16384)); } catch { return send(res, 400, { error: "Geçersiz istek" }); }
    const username = String(payload.username || "").trim().toLowerCase();
    const password = String(payload.password || "");
    const role = payload.role === "admin" ? "admin" : "user";
    if (!UNAME.test(username)) return send(res, 400, { error: "Kullanıcı adı 2–32 karakter (a-z, 0-9, ., _, -) olmalı." });
    if (password.length < 8) return send(res, 400, { error: "Şifre en az 8 karakter olmalı (12+ önerilir)." });
    if (users.some(u => u.username === username)) return send(res, 409, { error: "Bu kullanıcı adı zaten kayıtlı." });
    const { salt, hash } = hashPassword(password);
    const created = { id: "u_" + crypto.randomBytes(6).toString("hex"), username, role, salt, hash, createdAt: new Date().toISOString() };
    users.push(created);
    await writeJsonAtomic(USERS_FILE, users);
    return send(res, 201, { id: created.id, username: created.username, role: created.role, createdAt: created.createdAt });
  }
  if (parts.length === 2 && req.method === "PATCH") {
    const uid = parts[1];
    const u = users.find(x => x.id === uid);
    if (!u) return send(res, 404, { error: "Kullanıcı bulunamadı." });
    let payload;
    try { payload = JSON.parse(await body(req, 16384)); } catch { return send(res, 400, { error: "Geçersiz istek" }); }
    const password = String(payload.password || "");
    if (password.length < 8) return send(res, 400, { error: "Şifre en az 8 karakter olmalı." });
    const { salt, hash } = hashPassword(password);
    u.salt = salt; u.hash = hash;
    await writeJsonAtomic(USERS_FILE, users);
    // Sign the user out everywhere else; the admin's own current session stays.
    const sessions = await loadSessions();
    for (const [sid, s] of Object.entries(sessions)) if (s.userId === uid && sid !== sess.sid) delete sessions[sid];
    await writeJsonAtomic(SESSIONS_FILE, sessions);
    return send(res, 200, { ok: true });
  }
  if (parts.length === 2 && req.method === "DELETE") {
    const uid = parts[1];
    if (uid === sess.userId) return send(res, 400, { error: "Aktif admin hesabı silinemez." });
    const next = users.filter(u => u.id !== uid);
    if (next.length === users.length) return send(res, 404, { error: "Kullanıcı bulunamadı." });
    await writeJsonAtomic(USERS_FILE, next);
    const sessions = await loadSessions();
    for (const [sid, s] of Object.entries(sessions)) if (s.userId === uid) delete sessions[sid];
    await writeJsonAtomic(SESSIONS_FILE, sessions);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: "not found" });
}

async function api(req, res, parts) {
  if (parts[0] === "auth") return apiAuth(req, res, parts);
  const sess = await getSession(req);
  if (!sess) return send(res, 401, { error: "unauthorized" });
  if (parts[0] === "users") return apiUsers(req, res, parts, sess);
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
    await writeJsonAtomic(file, doc);
    return send(res, 200, { ok: true, savedAt: new Date().toISOString() });
  }
  if (req.method === "DELETE") { await fs.rm(file, { force: true }); return send(res, 200, { ok: true }); }
  return send(res, 405, { error: "method" });
}

const PUBLIC_ASSETS = new Set(["/login", "/app.css", "/login.js"]);
async function serveStatic(req, res, pathname) {
  if (pathname === "/login.html") return redirect(res, "/login");
  if (!PUBLIC_ASSETS.has(pathname)) {
    const sess = await getSession(req);
    if (!sess) {
      if (pathname === "/" || pathname.endsWith(".html")) return redirect(res, "/login");
      return send(res, 401, { error: "unauthorized" });
    }
  }
  const rel = pathname === "/" ? "index.html" : pathname === "/login" ? "login.html" : decodeURIComponent(pathname).replace(/^\/+/, "");
  const file = path.resolve(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, "forbidden", "text/plain");
  try { send(res, 200, await fs.readFile(file), TYPES[path.extname(file)] || "application/octet-stream"); }
  catch { send(res, 404, "not found", "text/plain"); }
}

await ensureUsers();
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
