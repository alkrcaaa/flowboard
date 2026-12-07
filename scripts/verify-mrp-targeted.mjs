#!/usr/bin/env node
/*
 * verify-mrp-targeted.mjs — named-scenario checks for the MRP flowboard player.
 *
 * Loads the `mrp` player from public/app.js and runs a fixed set of hand-picked
 * scenarios (DP rounds, op rework rounds, customer-audit rework, scrap, multi-op,
 * happy path). For each scenario it asserts:
 *   - every node id in the path exists in the board       (missingIds)
 *   - every consecutive pair in the path is a real edge   (missingEdges)
 *   - the path ends at the expected node                  (expect.end)
 *   - the pending question (if any) is the expected key   (expect.pending)
 *
 * A scenario "fails" if any of the above is violated. Exits 1 if any scenario
 * fails, 0 otherwise.
 *
 * Board data (data/) is gitignored; when data/mrp.json is absent the node/edge
 * existence checks are skipped (a fresh CI checkout has no board) and only the
 * end / pending assertions run.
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

/* Each scenario: name, state, and the expected terminal node + pending question.
 * expect.pending is the key the player should ask next, or null if the path is
 * complete (no pending question). */
const scenarios = [
  /* H-4 case 1: after 3 rejected DP rounds dpuygun4 must NOT be asked (rnd <= 3). */
  { name: "H-4/1 DP round 3 rejection (all rejected)", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: true,
      dpuygun1: false, dpkabul1: false, dpuygun2: false, dpkabul2: false, dpuygun3: false, dpkabul3: false,
    }, expect: { end: "m38", pending: null } },

  { name: "DP round 1 reject, round 2 accept", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: true,
      dpuygun1: false, dpkabul1: false, dpuygun2: true,
    }, expect: { end: "m30", pending: "olcum1" } },

  { name: "DP round 1 accept", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: true, dpuygun1: true,
    }, expect: { end: "m30", pending: "olcum1" } },

  { name: "DP round 1+2 reject, round 3 accept", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: true,
      dpuygun1: false, dpkabul1: false, dpuygun2: false, dpkabul2: false, dpuygun3: true,
    }, expect: { end: "m30", pending: "olcum1" } },

  { name: "Happy path (stok, islahsiz=no, op1 ok, denetimli=no)", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: true, araist1: false, sonraki1: false, denetimli: false, sonkontrol: true,
    }, expect: { end: "m52", pending: null } },

  { name: "Stok=no, GKK=no", s: {
      ops: 1, hata: "yok", stok: false, gkk: false,
    }, expect: { end: "m61", pending: null } },

  { name: "Stok=no, GKK=yes, islahsiz=yes, DP accept", s: {
      ops: 1, hata: "yok", stok: false, gkk: true, islahsiz: true, dpuygun1: true,
      olcum1: true, araist1: false, sonraki1: false, denetimli: false, sonkontrol: true,
    }, expect: { end: "m52", pending: null } },

  { name: "Scrap in op loop (olcum1=false, duzelt1_1=false)", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false, olcum1: false, duzelt1_1: false,
    }, expect: { end: "m45", pending: null } },

  { name: "Rework in op loop then ok", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: false, duzelt1_1: true, olcum1_2: true, araist1: false, sonraki1: false,
      denetimli: false, sonkontrol: true,
    }, expect: { end: "m52", pending: null } },

  { name: "Ara denetim rejection then ok", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: true, araist1: true, araden1_1: false, duzelt1_1: true, olcum1_2: true, araden1_2: true, sonraki1: false,
      denetimli: false, sonkontrol: true,
    }, expect: { end: "m52", pending: null } },

  /* H-4 case 3 (audit 1 reject, reworkable): flow stops at the post-rework measurement question. */
  { name: "H-4/3 Denetim1 reject, duzeltson_0=true (asks post-rework measurement)", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: true, araist1: false, sonraki1: false, denetimli: true, denetim1: false, duzeltson_0: true,
    }, expect: { end: "m30", pending: "olcumson" } },

  { name: "Denetim1 reject, duzeltson_0=false (scrap)", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: true, araist1: false, sonraki1: false, denetimli: true, denetim1: false, duzeltson_0: false,
    }, expect: { end: "m51", pending: null } },

  /* H-4 case 3 (audit 1 reject, reworkable, measurement passes): resumes cleanly to shipment. */
  { name: "H-4/3 Denetim1 reject, duzeltson_0=true, olcumson=true (reworkResume -> shipment)", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: true, araist1: false, sonraki1: false, denetimli: true, denetim1: false, duzeltson_0: true, olcumson: true,
    }, expect: { end: "m52", pending: null } },

  /* H-4 case 3 (audit 1 reject, reworkable, measurement fails): scrap. */
  { name: "H-4/3 Denetim1 reject, duzeltson_0=true, olcumson=false (reworkResume -> scrap)", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: true, araist1: false, sonraki1: false, denetimli: true, denetim1: false, duzeltson_0: true, olcumson: false,
    }, expect: { end: "m51", pending: null } },

  { name: "Sonkontrol=false (scrap)", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: true, araist1: false, sonraki1: false, denetimli: false, sonkontrol: false,
    }, expect: { end: "m51", pending: null } },

  /* H-4 case 3 (audit 2 reject, reworkable): stops at the post-rework measurement question. */
  { name: "H-4/3 Denetim2 reject, duzeltson_0=true (asks post-rework measurement)", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: true, araist1: false, sonraki1: false, denetimli: true, denetim1: true, sonkontrol: true, denetim2: false, duzeltson_0: true,
    }, expect: { end: "m30", pending: "olcumson" } },

  /* H-4 case 3 (audit 2 reject, reworkable, measurement passes): resumes cleanly to shipment. */
  { name: "H-4/3 Denetim2 reject, duzeltson_0=true, olcumson=true (reworkResume -> shipment)", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: true, araist1: false, sonraki1: false, denetimli: true, denetim1: true, sonkontrol: true, denetim2: false, duzeltson_0: true, olcumson: true,
    }, expect: { end: "m52", pending: null } },

  { name: "Denetimli happy (denetim1=true, denetim2=true)", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: true, araist1: false, sonraki1: false, denetimli: true, denetim1: true, sonkontrol: true, denetim2: true,
    }, expect: { end: "m52", pending: null } },

  { name: "Op 1 then Op 2 (sonraki1=true)", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: true, araist1: false, sonraki1: true, olcum2: true, araist2: false, sonraki2: false,
      denetimli: false, sonkontrol: true,
    }, expect: { end: "m52", pending: null } },

  { name: "Ara denetim accept", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: true, araist1: true, araden1_1: true, sonraki1: false, denetimli: false, sonkontrol: true,
    }, expect: { end: "m52", pending: null } },

  /* H-4 case 2: 3 rework rounds used up ends at m51 (not m27). */
  { name: "H-4/2 3 rework rounds exhausted (all duzelt=true)", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: false, duzelt1_1: true, olcum1_2: false, duzelt1_2: true, olcum1_3: false, duzelt1_3: true,
    }, expect: { end: "m51", pending: null } },

  /* H-4 case 2: 3 rework rounds, last duzelt=false ends at m45. */
  { name: "H-4/2 3 rework rounds, last duzelt=false", s: {
      ops: 1, hata: "yok", stok: true, islahsiz: false,
      olcum1: false, duzelt1_1: true, olcum1_2: false, duzelt1_2: true, olcum1_3: false, duzelt1_3: false,
    }, expect: { end: "m45", pending: null } },
];

let failures = 0;
for (const sc of scenarios) {
  const path = def.build(sc.s);
  const pq = def.pending(path, sc.s);
  const end = path[path.length - 1] && path[path.length - 1].id;
  const pendingKey = pq ? pq.key : null;

  const missingIds = hasBoard ? path.filter(x => !nodeById.has(x.id)).map(x => x.id) : [];
  const missingEdges = [];
  if (hasBoard) {
    for (let i = 0; i < path.length - 1; i++) {
      if (!edgeExists(path[i].id, path[i + 1].id)) missingEdges.push(`${path[i].id}->${path[i + 1].id} (step ${i})`);
    }
  }

  const problems = [];
  if (missingIds.length) problems.push("missingIds: " + [...new Set(missingIds)].join(","));
  if (missingEdges.length) problems.push("missingEdges: " + missingEdges.join(","));
  if (end !== sc.expect.end) problems.push(`end=${end} expected=${sc.expect.end}`);
  if (pendingKey !== sc.expect.pending) problems.push(`pending=${pendingKey} expected=${sc.expect.pending}`);

  const ok = problems.length === 0;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${sc.name}`);
  console.log(`      end=${end} pending=${pendingKey} len=${path.length}`);
  if (!ok) for (const p of problems) console.log(`      !! ${p}`);
  console.log(`      path: ${path.map(x => x.id + (x.op !== undefined ? "(" + x.op + ")" : "")).join(" > ")}`);
}

console.log(`\nboard: ${hasBoard ? "data/mrp.json" : "ABSENT (node/edge checks skipped)"}`);
console.log(`${scenarios.length - failures}/${scenarios.length} scenarios passed`);
if (failures) {
  console.error(`\nFAIL: ${failures} targeted scenario(s) failed`);
  process.exit(1);
}
console.log("\nOK: all targeted scenarios passed");
process.exit(0);
