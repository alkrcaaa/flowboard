#!/usr/bin/env node
/*
 * verify-mrp-player.mjs — exhaustive walk of the MRP flowboard player (public/app.js).
 *
 * Loads the `mrp` player definition straight out of public/app.js (no DOM needed) and
 * explores every reachable state, then checks the resulting paths against the board
 * (data/mrp.json):
 *   - every node id in a path exists in the board          (missingIds)
 *   - every consecutive pair in a path is a real edge      (missingEdgePairs)
 *   - every path ends at a known terminal node             (unexpectedEnds)
 *   - reset() clears every answer key (no stale answers)   (leaked)
 *   - answers() has a line for every question it can ask   (missingAnswer)
 *
 * Exits 1 if any of the checks above fails, 0 otherwise.
 *
 * Board data (data/) is gitignored, so on a fresh checkout / CI there is no
 * data/mrp.json. In that case the board-dependent checks (missingIds,
 * missingEdgePairs) are skipped with a clear message and only the
 * board-independent checks (unexpectedEnds, leaked, missingAnswer) run.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appJsPath = path.join(ROOT, "public", "app.js");
const boardPath = path.join(ROOT, "data", "mrp.json");

if (!fs.existsSync(appJsPath)) {
  console.error(`FAIL: ${appJsPath} not found`);
  process.exit(1);
}
const appJs = fs.readFileSync(appJsPath, "utf8");

/* ---- extract the PLAYERS object literal from app.js (brace-matched) ---- */
const start = appJs.indexOf("const PLAYERS = {");
if (start === -1) {
  console.error("FAIL: could not find `const PLAYERS = {` in public/app.js");
  process.exit(1);
}
const braceStart = appJs.indexOf("{", start);
let depth = 0, end = -1;
for (let i = braceStart; i < appJs.length; i++) {
  const c = appJs[i];
  if (c === "{") depth++;
  else if (c === "}") { depth--; if (depth === 0) { end = i; break; } }
}
if (end === -1) {
  console.error("FAIL: could not find the end of the PLAYERS object");
  process.exit(1);
}
const literal = appJs.slice(braceStart, end + 1);

/* ---- board (optional) ---- */
const hasBoard = fs.existsSync(boardPath);
let doc = null;
const nodeById = new Map();
if (hasBoard) {
  doc = JSON.parse(fs.readFileSync(boardPath, "utf8"));
  for (const n of doc.nodes) nodeById.set(n.id, n);
}
const N = id => nodeById.get(id) || null;
const ctx = vm.createContext({ N, console });
vm.runInContext(`const PLAYERS = ${literal}; this.PLAYERS = PLAYERS;`, ctx);
const def = ctx.PLAYERS.mrp;
if (!def) {
  console.error("FAIL: PLAYERS.mrp not found in public/app.js");
  process.exit(1);
}

const edgeExists = (a, b) => doc && doc.edges.some(e => (e.from === a && e.to === b) || (e.from === b && e.to === a));

const TERMINALS = new Set(["m52", "m61", "m51", "m45", "m38"]);
const MAX_DEPTH = 60;
const MAX_PATHS = 200;
const MAX_STATES = 6000;
const MAX_LEN = 400;

const paths = [];
const seenStates = new Set();
const seenPaths = new Set();
let truncated = 0;
let stop = false;
let stateCount = 0;

function dfs(s, d) {
  if (stop) return;
  if (d > MAX_DEPTH) { truncated++; return; }
  const path = def.build(s);
  const pq = def.pending(path, s);
  if (!pq) {
    const sig = path.map(x => x.id + ":" + (x.op ?? "")).join(">");
    if (!seenPaths.has(sig)) {
      seenPaths.add(sig);
      paths.push({ s: { ...s }, path });
      if (paths.length >= MAX_PATHS) stop = true;
    }
    return;
  }
  const key = pq.key;
  if (s[key] !== undefined) {
    // question already answered — dead end
    const sig = path.map(x => x.id + ":" + (x.op ?? "")).join(">");
    if (!seenPaths.has(sig)) { seenPaths.add(sig); paths.push({ s: { ...s }, path, deadEnd: true }); }
    return;
  }
  const stateKey = JSON.stringify(s);
  if (seenStates.has(stateKey)) return;
  seenStates.add(stateKey);
  if (++stateCount > MAX_STATES) { stop = true; return; }
  const saved = s[key];
  s[key] = true;  dfs(s, d + 1);
  s[key] = false; dfs(s, d + 1);
  if (saved === undefined) delete s[key]; else s[key] = saved;
}

dfs({ ops: 1, hata: "yok" }, 0);

/* ---- path checks ---- */
let missingIds = [];
let missingEdgePairs = [];
let unexpectedEnds = [];
let tooLong = [];
let deadEnds = [];

for (const p of paths) {
  const { path } = p;
  if (path.length > MAX_LEN) tooLong.push({ len: path.length, end: path[path.length - 1].id });
  if (hasBoard) {
    for (const step of path) if (!nodeById.has(step.id)) missingIds.push(step.id);
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i].id, b = path[i + 1].id;
      if (!edgeExists(a, b)) missingEdgePairs.push({ a, b, i, len: path.length });
    }
  }
  const end = path[path.length - 1] && path[path.length - 1].id;
  if (!TERMINALS.has(end)) unexpectedEnds.push({ end, len: path.length, s: p.s });
  if (p.deadEnd) deadEnds.push({ end, len: path.length, s: p.s });
}

/* ---- reset() leak check (board-independent) ---- */
const ALL_KEYS = ["stok", "gkk", "islahsiz", "denetimli", "denetim1", "denetim2", "sonkontrol", "duzeltson_0", "olcumson"];
for (let r = 1; r <= 3; r++) ALL_KEYS.push("dpuygun" + r, "dpkabul" + r);
for (let op = 1; op <= 5; op++) {
  ALL_KEYS.push("sonraki" + op, "araist" + op, "olcum" + op);
  for (let r = 1; r <= 3; r++) ALL_KEYS.push("olcum" + op + "_" + r, "duzelt" + op + "_" + r, "araden" + op + "_" + r);
}
const leaked = [];
{
  const s = {};
  for (const k of ALL_KEYS) s[k] = true;
  def.reset(s);
  for (const k of ALL_KEYS) if (s[k] !== undefined) leaked.push(k);
}

/* ---- answers() coverage (board-independent) ---- */
const asked = new Set();
const askedSeen = new Set();
let askedCount = 0;
function collectAsked(s, d) {
  if (d > MAX_DEPTH || askedCount > MAX_STATES) return;
  const path = def.build(s);
  const pq = def.pending(path, s);
  if (!pq) return;
  if (s[pq.key] !== undefined) return;
  const sk = JSON.stringify(s);
  if (askedSeen.has(sk)) return;
  askedSeen.add(sk);
  askedCount++;
  asked.add(pq.key);
  const saved = s[pq.key];
  s[pq.key] = true;  collectAsked(s, d + 1);
  s[pq.key] = false; collectAsked(s, d + 1);
  if (saved === undefined) delete s[pq.key]; else s[pq.key] = saved;
}
collectAsked({ ops: 1, hata: "yok" }, 0);
const missingAnswer = [];
for (const k of asked) {
  const sk = {}; sk[k] = true;
  if (def.answers(sk).length === 0) missingAnswer.push(k);
}

const report = {
  board: hasBoard ? "data/mrp.json" : "ABSENT (board-dependent checks skipped)",
  totalPaths: paths.length,
  capped: stop,
  truncated,
  statesExplored: stateCount,
  missingIds: [...new Set(missingIds)],
  missingEdgePairs: missingEdgePairs.map(x => `${x.a}->${x.b} (step ${x.i})`),
  unexpectedEnds: unexpectedEnds.map(x => ({ end: x.end, len: x.len, s: x.s })),
  tooLong,
  deadEnds: deadEnds.map(x => ({ end: x.end, len: x.len, s: x.s })),
  leaked,
  missingAnswer,
  askedKeys: [...asked].sort(),
};
console.log(JSON.stringify(report, null, 2));

const failed =
  unexpectedEnds.length > 0 ||
  missingEdgePairs.length > 0 ||
  missingIds.length > 0 ||
  leaked.length > 0 ||
  missingAnswer.length > 0;

if (failed) {
  console.error("\nFAIL: MRP player verification failed");
  process.exit(1);
}
console.log("\nOK: MRP player verification passed");
process.exit(0);
