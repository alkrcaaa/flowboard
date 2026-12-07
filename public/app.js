"use strict";
const BOARD = (new URLSearchParams(location.search).get("b") || "pmc-uretim").toLowerCase();
const KEY = "flowboard";
const VIEW_KEY = `${KEY}-view-${BOARD}`;
const $ = s => document.querySelector(s);
const cv = $("#cv"), world = $("#world"), I = $("#insp");
const esc = t => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const uid = p => p + Math.random().toString(36).slice(2, 9);
const clone = o => JSON.parse(JSON.stringify(o));
const snap = v => Math.round(v / 10) * 10;
const r1 = v => Math.round(v * 10) / 10;
const SHAPES = { rect: "Dikdörtgen", round: "Yuvarlak köşe", pill: "Kapsül", diamond: "Karar", hex: "Altıgen", doc: "Belge", para: "Paralelkenar", ellipse: "Elips" };
const SIDES = { "": "Otomatik", t: "Üst", r: "Sağ", b: "Alt", l: "Sol" };
const NOTE_COLORS = ["transparent", "#fde68a", "#fdba74", "#f9a8d4", "#93c5fd", "#86efac", "#e2e8f0"];
const INK_COLORS = ["#38bdf8", "#f43f5e", "#fba23f", "#10b981", "#a78bfa", "#64748b"];
const INK_W = [2, 4, 8];

let doc, view = { x: 40, y: 40, k: 1 }, sel = new Set(), tool = "select", ink = { color: INK_COLORS[0], w: 4 };
let drag = null, spaceDown = false, legendOpen = false, viewLocked = false;
const undoS = [], redoS = [];

let toastT;
function toast(msg, bad) {
  const el = $("#toast"); if (!el) return;
  el.textContent = msg; el.classList.toggle("bad", !!bad); el.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 3200);
}

/* ================= STORE ================= */
function blankBoard(title, kind = "flow") {
  return {
    v: 1, title, kind, showLanes: false, showLegend: false, lanes: [], nodes: [], edges: [], notes: [], images: [], strokes: [],
    types: [
      { id: "adim", name: "Adım", shape: "round", color: "#94a3b8", dash: false },
      { id: "karar", name: "Karar", shape: "diamond", color: "#818cf8", dash: false },
      { id: "dis", name: "Dış taraf", shape: "hex", color: "#38bdf8", dash: true },
      { id: "hata", name: "Hata", shape: "round", color: "#f43f5e", dash: false },
    ],
    edgeKinds: [
      { id: "akis", name: "Akış", color: "#94a3b8", dash: false },
      { id: "kosul", name: "Koşullu", color: "#94a3b8", dash: true },
      { id: "hata", name: "Hata yolu", color: "#f43f5e", dash: false },
    ],
    marks: [
      { id: "ok", label: "✓", name: "Tamam", color: "#10b981" },
      { id: "soru", label: "?", name: "Soru", color: "#38bdf8" },
      { id: "sorun", label: "!", name: "Sorun", color: "#f43f5e" },
    ],
  };
}
async function load() {
  const r = await fetch(`/api/boards/${encodeURIComponent(BOARD)}`);
  if (r.status === 401) { location.replace("/login"); throw new Error("auth"); }
  if (r.status === 404) return blankBoard(BOARD);
  if (!r.ok) throw new Error("load " + r.status);
  return r.json();
}
let saveT, saving = null, dirty = false;
function setSaved(text, bad) { const el = $("#saved"); el.textContent = text; el.classList.toggle("bad", !!bad); }
function save() {
  dirty = true; syncBar();
  clearTimeout(saveT);
  saveT = setTimeout(flush, 500);
}
async function flush() {
  if (saving) await saving;
  if (!dirty || loadFailed) return; /* never overwrite a board we could not read */
  dirty = false;
  saving = fetch(`/api/boards/${encodeURIComponent(BOARD)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(doc) })
    .then(r => { if (!r.ok) throw new Error(r.status); setSaved("kaydedildi " + new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })); })
    .catch(() => { dirty = true; setSaved("KAYDEDİLEMEDİ — sunucu çalışıyor mu?", true); })
    .finally(() => { saving = null; });
  await saving;
}
let viewT;
function saveView() { clearTimeout(viewT); viewT = setTimeout(() => { try { localStorage.setItem(VIEW_KEY, JSON.stringify(view)); } catch (_) { /* ignore */ } }, 300); }
window.addEventListener("beforeunload", e => { if (dirty || saving) { flush(); e.preventDefault(); e.returnValue = ""; } });
function pushUndo(snapshot) { undoS.push(snapshot); if (undoS.length > 200) undoS.shift(); redoS.length = 0; }
function mutate(fn) { pushUndo(JSON.stringify(doc)); fn(); save(); renderAll(); }
function undo() { if (!undoS.length) return; redoS.push(JSON.stringify(doc)); doc = JSON.parse(undoS.pop()); pruneSel(); save(); renderAll(); }
function redo() { if (!redoS.length) return; undoS.push(JSON.stringify(doc)); doc = JSON.parse(redoS.pop()); pruneSel(); save(); renderAll(); }

/* an edge end is a box, a sticky note, or an image */
const N = id => doc.nodes.find(n => n.id === id) || doc.notes.find(o => o.id === id) || (doc.images || []).find(im => im.id === id);
const nameOf = o => !o ? "?" : o.title !== undefined ? (o.title || "Adsız") : ((o.text || "").split("\n")[0].slice(0, 40) || "Not");
const typeOf = n => doc.types.find(t => t.id === n.type) || doc.types[0];
const kindOf = e => doc.edgeKinds.find(k => k.id === e.kind) || doc.edgeKinds[0];
function objOf(key) {
  const i = key.indexOf(":"), t = key.slice(0, i), id = key.slice(i + 1);
  if (t === "doc") return doc;
  const arr = { n: doc.nodes, e: doc.edges, o: doc.notes, i: doc.images || [], s: doc.strokes, type: doc.types, kind: doc.edgeKinds, mark: doc.marks, lane: doc.lanes }[t];
  return arr && arr.find(x => x.id === id);
}
function selected() { return [...sel].map(k => { const o = objOf(k); return o ? { t: k.split(":")[0], obj: o } : null; }).filter(Boolean); }
function pruneSel() { sel = new Set([...sel].filter(k => objOf(k))); }
const one = t => (selected().find(x => x.t === t) || {}).obj;

/* ================= GEOMETRY ================= */
const DIR = { t: [0, -1], r: [1, 0], b: [0, 1], l: [-1, 0] };
function anc(n, s) {
  return s === "t" ? { x: n.x + n.w / 2, y: n.y } : s === "r" ? { x: n.x + n.w, y: n.y + n.h / 2 }
    : s === "b" ? { x: n.x + n.w / 2, y: n.y + n.h } : { x: n.x, y: n.y + n.h / 2 };
}
function autoSides(a, b) {
  const dx = (b.x + b.w / 2) - (a.x + a.w / 2), dy = (b.y + b.h / 2) - (a.y + a.h / 2);
  if (Math.abs(dx) >= Math.abs(dy) * .8) return dx >= 0 ? ["r", "l"] : ["l", "r"];
  return dy >= 0 ? ["b", "t"] : ["t", "b"];
}
function nearestSide(n, p) {
  let best = "l", bd = Infinity;
  for (const s of "trbl") { const a = anc(n, s), d = Math.hypot(a.x - p.x, a.y - p.y); if (d < bd) { bd = d; best = s; } }
  return best;
}
function curve(p0, fs, p1, ts) {
  const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y), d = Math.max(40, Math.min(180, dist * .45));
  const c0 = { x: p0.x + DIR[fs][0] * d, y: p0.y + DIR[fs][1] * d };
  const c1 = ts ? { x: p1.x + DIR[ts][0] * d, y: p1.y + DIR[ts][1] * d } : p1;
  const mid = { x: (p0.x + 3 * c0.x + 3 * c1.x + p1.x) / 8, y: (p0.y + 3 * c0.y + 3 * c1.y + p1.y) / 8 };
  return { p0, p1, mid, d: `M${p0.x},${p0.y} C${c0.x},${c0.y} ${c1.x},${c1.y} ${p1.x},${p1.y}` };
}
function edgeGeom(e) {
  const a = N(e.from), b = N(e.to);
  if (!a || !b) return null;
  const au = autoSides(a, b), fs = e.fs || au[0], ts = e.ts || au[1];
  return curve(anc(a, fs), fs, anc(b, ts), ts);
}
function rr(w, h, r) {
  r = Math.min(r, h / 2, w / 2);
  return `M${r},0 H${w - r} A${r},${r} 0 0 1 ${w},${r} V${h - r} A${r},${r} 0 0 1 ${w - r},${h} H${r} A${r},${r} 0 0 1 0,${h - r} V${r} A${r},${r} 0 0 1 ${r},0 Z`;
}
function shapePath(s, w, h) {
  switch (s) {
    case "rect": return rr(w, h, 2);
    case "round": return rr(w, h, 10);
    case "pill": return rr(w, h, h / 2);
    case "diamond": return `M${w / 2},0 L${w},${h / 2} L${w / 2},${h} L0,${h / 2} Z`;
    case "hex": { const k = Math.min(16, w / 4); return `M${k},0 H${w - k} L${w},${h / 2} L${w - k},${h} H${k} L0,${h / 2} Z`; }
    case "doc": return `M0,0 H${w} V${h - 7} C${w * .75},${h - 18} ${w * .25},${h + 5} 0,${h - 7} Z`;
    case "para": { const k = Math.min(14, w / 6); return `M${k},0 H${w} L${w - k},${h} H0 Z`; }
    case "ellipse": return `M0,${h / 2} A${w / 2},${h / 2} 0 1 0 ${w},${h / 2} A${w / 2},${h / 2} 0 1 0 0,${h / 2} Z`;
  }
  return rr(w, h, 8);
}
function strokeD(pts) {
  if (pts.length < 2) return `M${pts[0][0]},${pts[0][1]} l0.01,0`;
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) d += ` Q${pts[i][0]},${pts[i][1]} ${r1((pts[i][0] + pts[i + 1][0]) / 2)},${r1((pts[i][1] + pts[i + 1][1]) / 2)}`;
  const l = pts[pts.length - 1];
  return d + ` L${l[0]},${l[1]}`;
}
function laneLeft(minX) { return isFinite(minX) ? Math.min(minX, 0) - 250 : 0; }
function flowBounds() {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y, w, h) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + h); };
  doc.nodes.forEach(n => add(n.x, n.y, n.w, n.h));
  doc.notes.forEach(n => add(n.x, n.y, n.w, n.h));
  (doc.images || []).forEach(im => add(im.x, im.y, im.w, im.h));
  doc.strokes.forEach(s => s.pts.forEach(p => add(p[0], p[1], 0, 0)));
  return x0 === Infinity ? null : { x0, y0, x1, y1 };
}
function bounds() {
  const fb = flowBounds();
  if (!fb) return { x0: 0, y0: 0, x1: 800, y1: 600 };
  let { x0, y0, x1, y1 } = fb;
  if (doc.showLanes && doc.lanes.length) {
    const lx = laneLeft(x0);
    doc.lanes.forEach(l => { x0 = Math.min(x0, lx); y0 = Math.min(y0, l.y); y1 = Math.max(y1, l.y + l.h); });
  }
  return { x0, y0, x1, y1 };
}

/* ================= RENDER ================= */
function renderAll() { renderCanvas(); renderInspector(); applyView(); syncBar(); }
function renderCanvas() { renderLanes(); renderImages(); renderNodes(); renderEdges(); renderNotes(); renderInk(); renderLegend(); }
function applyView() {
  world.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.k})`;
  cv.style.backgroundSize = `${22 * view.k}px ${22 * view.k}px`;
  cv.style.backgroundPosition = `${view.x}px ${view.y}px`;
  $("#zoomLbl").textContent = Math.round(view.k * 100) + "%";
}
function renderLanes() {
  const L = $("#lanes");
  if (!doc.showLanes) { L.innerHTML = ""; return; }
  let x0 = Infinity, x1 = -Infinity;
  doc.nodes.concat(doc.notes).forEach(n => { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x + n.w); });
  const left = laneLeft(x0), width = (isFinite(x1) ? x1 : 800) - left + 160;
  L.innerHTML = doc.lanes.map(l => {
    const bg = l.color && l.color !== "transparent" ? `;background:color-mix(in srgb,${l.color} 10%,transparent);border-left:3px solid ${l.color}` : "";
    return `<div class="lane${l.ext ? " ext" : ""}${sel.has("lane:" + l.id) ? " sel" : ""}" data-id="${l.id}" style="left:${left}px;top:${l.y}px;width:${width}px;height:${l.h}px${bg}">
    <div class="lane-lbl" title="Kulvarı düzenlemek için tıkla"><b>${esc(l.name)}</b><span>${esc(l.who)}</span></div></div>`;
  }).join("");
}
function nodeHtml(n) {
  const t = typeOf(n), dia = t.shape === "diamond", p = shapePath(t.shape, n.w, n.h);
  const marks = (n.marks || []).map(id => doc.marks.find(m => m.id === id)).filter(Boolean)
    .map(m => `<span class="mk" style="color:${m.color};border-color:${m.color}" title="${esc(m.name)}">${esc(m.label)}</span>`).join("");
  const ports = ["t", "r", "b", "l"].map(s => { const a = anc({ x: 0, y: 0, w: n.w, h: n.h }, s); return `<i class="port" data-side="${s}" style="left:${a.x}px;top:${a.y}px"></i>`; }).join("");
  return `<div class="nd${dia ? " dia" : ""}${sel.has("n:" + n.id) ? " sel" : ""}" data-id="${n.id}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px">
    <svg width="${n.w}" height="${n.h}"><path class="bg" d="${p}"/><path class="fg" d="${p}" fill="${t.color}" fill-opacity=".1" stroke="${t.color}"${t.dash ? ' stroke-dasharray="5 4"' : ""}/></svg>
    <div class="nd-in"><div class="hd">${n.seal ? `<span class="seal">${esc(n.seal)}</span>` : ""}<span class="t">${esc(n.title || "Adsız")}</span></div>${n.sub ? `<div class="s" style="color:${t.color};font-weight:700">${esc(n.sub)}</div>` : ""}</div>
    ${marks ? `<div class="marks">${marks}</div>` : ""}${n.note ? `<span class="ndnote" title="${esc(n.note)}">✎ not</span>` : ""}${ports}<i class="rzn" title="Boyutlandır"></i></div>`;
}
function renderNodes() { $("#nodes").innerHTML = doc.nodes.map(nodeHtml).join(""); if (pl.on) paintPlayer(); }
function renderEdges() {
  const defs = doc.edgeKinds.map(k => `<marker id="ah-${k.id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="${k.color}"/></marker>`).join("")
    + `<marker id="ah-sel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" style="fill:var(--accent)"/></marker>`;
  let html = "", lbl = "", hdl = "";
  for (const e of doc.edges) {
    const g = edgeGeom(e);
    if (!g) continue;
    const k = kindOf(e), on = sel.has("e:" + e.id), ghost = drag && drag.k === "relink" && drag.eid === e.id;
    html += `<g data-id="${e.id}" class="${on ? "sel" : ""}${ghost ? " ghost" : ""}"><path class="hit" d="${g.d}"/>
      <path class="ln" d="${g.d}" style="stroke:${on ? "var(--accent)" : k.color}"${k.dash ? ' stroke-dasharray="6 5"' : ""} marker-end="url(#ah-${on ? "sel" : k.id})"/>
      </g>`;
    if (on) hdl += `<g data-id="${e.id}"><circle class="hd" data-end="from" cx="${g.p0.x}" cy="${g.p0.y}" r="7"/><circle class="hd" data-end="to" cx="${g.p1.x}" cy="${g.p1.y}" r="7"/></g>`;
    if (e.label) lbl += `<div class="elbl${on ? " sel" : ""}" data-id="${e.id}" style="left:${g.mid.x}px;top:${g.mid.y}px;${on ? "" : `border-color:${k.color}${/^(evet|hayir|hata)$/.test(k.id) ? `;color:${k.color}` : ""}`}">${esc(e.label)}</div>`;
  }
  $("#edges").innerHTML = `<defs>${defs}</defs>${html}<path class="tmp" id="tmpEdge" d=""/>`;
  $("#labels").innerHTML = lbl;
  $("#hdl").innerHTML = drag && drag.k === "relink" ? "" : hdl;
  if (pl.on) paintPlayer();
}
const PIN_SVG = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3z"/></svg>`;
const portsHtml = (w, h) => ["t", "r", "b", "l"].map(s => { const a = anc({ x: 0, y: 0, w, h }, s); return `<i class="port" data-side="${s}" style="left:${a.x}px;top:${a.y}px"></i>`; }).join("");
function renderNotes() {
  $("#notes").innerHTML = doc.notes.map(o => `<div class="note${o.color === "transparent" || o.plain ? " trans" : ""}${o.plain ? " plain" : ""}${sel.has("o:" + o.id) ? " sel" : ""}${o.pinned ? " pinned" : ""}" data-id="${o.id}" style="left:${o.x}px;top:${o.y}px;width:${o.w}px;height:${o.h}px;background:${o.plain ? "transparent" : o.color}">
    <div class="grip" title="${o.pinned ? "Sabit" : "Taşı"}"><button type="button" class="pin" title="${o.pinned ? "Sabitlemeyi kaldır" : "Sabitle (taşınmaz)"}" aria-pressed="${!!o.pinned}">${PIN_SVG}</button><button type="button" class="del-n" title="Sil">×</button></div>
    <textarea spellcheck="false" placeholder="${o.plain ? "Metin yaz…" : "Not yaz…"}"${o.fontSize ? ` style="font-size:${o.fontSize}px"` : ""}>${esc(o.text)}</textarea>${o.pinned ? "" : `<div class="rz" title="Boyutlandır"></div>`}${portsHtml(o.w, o.h)}</div>`).join("");
}
function renderImages() {
  $("#images").innerHTML = (doc.images || []).map(im => `<div class="img-item${sel.has("i:" + im.id) ? " sel" : ""}" data-id="${im.id}" style="left:${im.x}px;top:${im.y}px;width:${im.w}px;height:${im.h}px">
    <img src="${im.src}" alt="${esc(im.title || "Görsel")}" draggable="false"><div class="rz" title="Boyutlandır"></div>${portsHtml(im.w, im.h)}</div>`).join("");
}
function renderInk() {
  $("#ink").innerHTML = doc.strokes.map(s => { const d = strokeD(s.pts); return `<g data-id="${s.id}" class="${sel.has("s:" + s.id) ? "sel" : ""}"><path class="hit" d="${d}" stroke-width="${s.w + 12}"/><path class="vis" d="${d}" stroke="${s.color}" stroke-width="${s.w}"/></g>`; }).join("")
    + `<path id="tmpInk" d=""/>`;
}
function renderLegend() {
  const L = $("#legend");
  L.hidden = !legendOpen;
  if (!legendOpen) return;
  L.innerHTML = `<h4>Kutular</h4>${doc.types.map(t => `<span class="lg"><svg width="28" height="16" style="overflow:visible"><path d="${shapePath(t.shape, 28, 16)}" fill="${t.color}" fill-opacity=".15" stroke="${t.color}"${t.dash ? ' stroke-dasharray="3 2"' : ""}/></svg>${esc(t.name)}</span>`).join("")}
    <h4>Oklar</h4>${doc.edgeKinds.map(k => `<span class="lg"><svg width="30" height="10"><line x1="1" y1="5" x2="29" y2="5" stroke="${k.color}" stroke-width="2"${k.dash ? ' stroke-dasharray="5 3"' : ""}/></svg>${esc(k.name)}</span>`).join("")}
    ${doc.marks.length ? `<h4>İşaretler</h4>${doc.marks.map(m => `<span class="lg"><span class="mk" style="color:${m.color};border-color:${m.color}">${esc(m.label)}</span>${esc(m.name)}</span>`).join("")}` : ""}`;
}
/* selection change without rebuilding nodes / notes (keeps focus and the element under the pointer) */
function refreshSel() {
  document.querySelectorAll("#lanes .lane").forEach(el => el.classList.toggle("sel", sel.has("lane:" + el.dataset.id)));
  document.querySelectorAll("#nodes .nd").forEach(el => el.classList.toggle("sel", sel.has("n:" + el.dataset.id)));
  document.querySelectorAll("#notes .note").forEach(el => el.classList.toggle("sel", sel.has("o:" + el.dataset.id)));
  document.querySelectorAll("#images .img-item").forEach(el => el.classList.toggle("sel", sel.has("i:" + el.dataset.id)));
  document.querySelectorAll("#ink g[data-id]").forEach(el => el.classList.toggle("sel", sel.has("s:" + el.dataset.id)));
  renderEdges(); renderInspector();
}

/* ================= INSPECTOR ================= */
const fld = (label, inner) => `<div class="fld"><label>${label}</label>${inner}</div>`;
const txt = (o, f, v, ph = "") => `<input type="text" data-o="${o}" data-f="${f}" value="${esc(v)}" placeholder="${ph}">`;
const opts = (map, cur) => Object.entries(map).map(([v, l]) => `<option value="${v}"${v === (cur || "") ? " selected" : ""}>${esc(l)}</option>`).join("");
/* Detail sections are coloured by source: saha (field visit) · KYS / araştırma (documents, web) · teyit (assumption). */
const sec = (cls, title, body) => `<section class="sec ${cls}"><div class="sh">${title}</div>${body}</section>`;
function detailHtml(d) {
  if (!d) return "";
  const chain = doc.player && doc.player.chain || [];
  const cl = k => (chain.find(c => c.k === k) || { label: k }).label;
  const nums = (d.prod || []).map(k => `<span class="num p">${esc(cl(k))} · üretir</span>`).concat((d.use || []).map(k => `<span class="num">${esc(cl(k))}</span>`)).join("");
  const forms = (d.forms || []).length ? `<table class="forms">${d.forms.map(f => `<tr><td class="code">${esc(f[0])}</td><td>${esc(f[1])}</td><td><span class="st ${f[2]}">${f[2] === "saha" ? "sahada" : "KYS"}</span></td></tr>`).join("")}</table>` : "";
  const saha = ((d.desc || []).length ? `<ul>${d.desc.map(x => `<li>${x}</li>`).join("")}</ul>` : "") + (d.quote ? `<p class="quote">“${esc(d.quote)}”</p>` : "");
  return `<div class="h3">Detay <span class="srcs"><i class="saha"></i>saha <i class="kys"></i>KYS / araştırma <i class="teyit"></i>teyit</span></div>
    ${d.who ? `<div class="muted">${esc(d.who)}</div>` : ""}
    ${d.cond ? sec("cond", "Koşul", `<div>${d.cond}</div>`) : ""}
    ${saha ? sec("saha", "Sahada anlatılan", saha) : ""}
    ${d.warn ? sec("teyit", "Teyit edilecek", `<div>${d.warn}</div>`) : ""}
    ${(d.karar || []).length ? sec("karar", "Mimari karar", `<ul>${d.karar.map(x => `<li>${x}</li>`).join("")}</ul>`) : ""}
    ${(d.soru || []).length ? sec("soru", "Açık soru", `<ul>${d.soru.map(x => `<li>${x}</li>`).join("")}</ul>`) : ""}
    ${d.kys ? sec("kys", "KYS / araştırma", `<div>${d.kys}</div>`) : ""}
    ${forms ? sec("forms", "Formlar / belgeler", forms) : ""}
    ${nums ? sec("nums", "Numara zinciri", `<div class="nums">${nums}</div>`) : ""}`;
}
function inspNode(n) {
  const occ = pl.on ? pl.path.map((s, i) => s.id === n.id ? i : -1).filter(i => i >= 0) : [];
  const where = pl.on ? `<div class="plpos">${occ.length ? `akışta adım ${occ.map(i => i + 1).join(", ")} / ${pl.path.length}${opLabel() && pl.path[pl.idx].id === n.id ? " · " + opLabel() : ""}` : "bu senaryoda yok"}</div>` : "";
  return `<h2>${esc(n.title || "Kutu")}</h2>${where}${n.sub ? `<div class="muted">${esc(n.sub)}</div>` : ""}
    ${fld("İşaretler", `<div class="chips">${doc.marks.map(m => `<button type="button" class="chip" data-act="mark" data-id="${m.id}" aria-pressed="${(n.marks || []).includes(m.id)}"><span class="mk" style="color:${m.color};border-color:${m.color}">${esc(m.label)}</span>${esc(m.name)}</button>`).join("")}</div>`)}
    ${detailHtml(n.detail)}`;
}
function inspEdge(e) {
  const o = "e:" + e.id, a = N(e.from), b = N(e.to);
  return `<h2>Ok</h2><div class="muted">${esc(nameOf(a))} → ${esc(nameOf(b))}<br>Uçlardaki daireyi başka bir kutuya ya da nota sürükleyerek yeniden bağla.</div>
    ${fld("Etiket", txt(o, "label", e.label, "ör. stokta var"))}
    ${fld("Tip", `<select data-o="${o}" data-f="kind">${opts(Object.fromEntries(doc.edgeKinds.map(k => [k.id, k.name])), e.kind)}</select>`)}
    <div class="two">${fld("Çıkış kenarı", `<select data-o="${o}" data-f="fs">${opts(SIDES, e.fs)}</select>`)}${fld("Varış kenarı", `<select data-o="${o}" data-f="ts">${opts(SIDES, e.ts)}</select>`)}</div>
    <div class="acts"><button class="btn" type="button" data-act="rev">Yönü çevir</button><button class="btn danger" type="button" data-act="del">Oku sil</button></div>`;
}
const swatches = (list, cur) => `<div class="chips">${list.map(c => `<button type="button" class="sw${c === "transparent" ? " sw-trans" : ""}" data-act="color" data-v="${c}" style="background:${c}" aria-pressed="${c === cur}" aria-label="${c === "transparent" ? "Şeffaf" : c}" title="${c === "transparent" ? "Şeffaf" : c}"></button>`).join("")}</div>`;
function inspNote(o) {
  return `<h2>Yapışkan not</h2><div class="muted">Üstteki şeritten tutup taşı, sağ alt köşeden boyutlandır. Kenardaki noktalardan başka nota ya da kutuya ok çekebilirsin.</div>
    ${fld("Renk", swatches(NOTE_COLORS, o.color))}
    <div class="acts"><button class="btn" type="button" data-act="pin" aria-pressed="${!!o.pinned}">${PIN_SVG}${o.pinned ? "Sabitlemeyi kaldır" : "Sabitle"}</button><button class="btn danger" type="button" data-act="del">Notu sil</button></div>`;
}
function inspImg(im) {
  const o = "i:" + im.id;
  return `<h2>Görsel</h2><div class="muted">Sürükleyerek taşı, sağ alt köşeden boyutlandır. Kenardaki noktalardan ok çekebilirsin.</div>
    ${fld("Ad", txt(o, "title", im.title, "Görsel"))}
    <div class="two">${fld("Genişlik", `<input type="number" step="10" data-num="1" data-o="${o}" data-f="w" value="${im.w}">`)}${fld("Yükseklik", `<input type="number" step="10" data-num="1" data-o="${o}" data-f="h" value="${im.h}">`)}</div>
    <div class="acts"><button class="btn danger" type="button" data-act="del">Görseli sil</button></div>`;
}
function inspStroke(s) { return `<h2>Çizim</h2>${fld("Renk", swatches(INK_COLORS, s.color))}<div class="acts"><button class="btn danger" type="button" data-act="del">Çizimi sil</button></div>`; }
function inspLane(l) {
  const o = "lane:" + l.id;
  return `<h2>Aşama / Kulvar</h2><div class="muted">Ad, birim, renk, yükseklik ve dış taraf görünümünü buradan düzenle.</div>
    ${fld("Aşama adı", txt(o, "name", l.name, "ör. Planlama"))}
    ${fld("Birim / kişi", txt(o, "who", l.who || "", "ör. Planlama Birimi"))}
    ${fld("Renk", `<div class="symrow" style="margin:0">${swatches(["transparent", ...INK_COLORS], l.color || "transparent")}<input type="color" data-o="${o}" data-f="color" value="${l.color && l.color !== "transparent" ? l.color : "#38bdf8"}" title="Özel renk"></div>`)}
    ${fld("Yükseklik", `<input type="number" step="10" data-num="1" data-o="${o}" data-f="h" value="${l.h}">`)}
    <label class="chk"><input type="checkbox" data-o="${o}" data-f="ext"${l.ext ? " checked" : ""}>Dış taraf (taralı arka plan)</label>
    <div class="acts"><button class="btn danger" type="button" data-act="del">Kulvarı sil</button></div>`;
}
function inspMulti(items) {
  const nodes = items.filter(i => i.t === "n").length;
  return `<h2>${items.length} öğe seçili</h2><div class="muted">Sürükleyerek birlikte taşı. Ctrl+D çoğaltır.</div>
    ${nodes ? fld("Kutuların tipini değiştir", `<div class="chips">${doc.types.map(t => `<button type="button" class="chip" data-act="settype" data-id="${t.id}">${esc(t.name)}</button>`).join("")}</div>`) : ""}
    <div class="acts"><button class="btn danger" type="button" data-act="del">Seçilenleri sil</button></div>`;
}
function inspSym() {
  const typeRows = doc.types.map(t => { const o = "type:" + t.id; return `<div class="symrow"><svg width="26" height="18" style="flex:none;overflow:visible"><path d="${shapePath(t.shape, 26, 18)}" fill="${t.color}" fill-opacity=".15" stroke="${t.color}"${t.dash ? ' stroke-dasharray="3 2"' : ""}/></svg>
    ${txt(o, "name", t.name)}<select data-o="${o}" data-f="shape">${opts(SHAPES, t.shape)}</select><input type="color" data-o="${o}" data-f="color" value="${t.color}">
    <input type="checkbox" title="Kesik çizgi" data-o="${o}" data-f="dash"${t.dash ? " checked" : ""}><button class="x" type="button" data-act="del-type" data-id="${t.id}" title="Sil">×</button></div>`; }).join("");
  const kindRows = doc.edgeKinds.map(k => { const o = "kind:" + k.id; return `<div class="symrow"><svg width="26" height="10" style="flex:none"><line x1="1" y1="5" x2="25" y2="5" stroke="${k.color}" stroke-width="2"${k.dash ? ' stroke-dasharray="5 3"' : ""}/></svg>
    ${txt(o, "name", k.name)}<input type="color" data-o="${o}" data-f="color" value="${k.color}">
    <input type="checkbox" title="Kesik çizgi" data-o="${o}" data-f="dash"${k.dash ? " checked" : ""}><button class="x" type="button" data-act="del-kind" data-id="${k.id}" title="Sil">×</button></div>`; }).join("");
  const markRows = doc.marks.map(m => { const o = "mark:" + m.id; return `<div class="symrow"><input class="lab" type="text" data-o="${o}" data-f="label" value="${esc(m.label)}" title="Rozet metni">
    ${txt(o, "name", m.name)}<input type="color" data-o="${o}" data-f="color" value="${m.color}"><button class="x" type="button" data-act="del-mark" data-id="${m.id}" title="Sil">×</button></div>`; }).join("");
  const laneRows = doc.lanes.map(l => { const o = "lane:" + l.id; return `<div class="symrow">${txt(o, "name", l.name, "Aşama adı")}${txt(o, "who", l.who || "", "Birim / kişi")}<input type="number" step="10" data-num="1" data-o="${o}" data-f="h" value="${l.h}" title="Yükseklik" style="width:62px;flex:none"><button class="x" type="button" data-act="del-lane" data-id="${l.id}" title="Sil">×</button></div>`; }).join("");
  return `<h2>Semboloji</h2><div class="muted">Hiçbir şey seçili değilken burası açılır. Bir kutu, ok ya da not seçince onun ayarları gelir.</div>
    <label class="chk"><input type="checkbox" data-o="doc:" data-f="showLanes"${doc.showLanes ? " checked" : ""}>Kulvarları göster</label>
    <label class="chk"><input type="checkbox" data-o="doc:" data-f="showLegend"${doc.showLegend ? " checked" : ""}>Lejantı göster</label>
    <div class="h3">Kutu tipleri</div><div class="muted" style="margin:-4px 0 6px">ad · şekil · renk · kesik çizgi</div>${typeRows}<button class="add" type="button" data-act="add-type">+ Tip ekle</button>
    <div class="h3">Ok tipleri</div>${kindRows}<button class="add" type="button" data-act="add-kind">+ Ok tipi ekle</button>
    <div class="h3">İşaretler</div>${markRows}<button class="add" type="button" data-act="add-mark">+ İşaret ekle</button>
    <div class="h3">Kulvarlar</div>${laneRows}<button class="add" type="button" data-act="add-lane">+ Kulvar ekle</button>
    <div class="h3">Kısayollar</div><div class="keys">
      <span>V B N A P E</span><span>seç · kutu · not · ok · kalem · silgi</span>
      <span>çift tık</span><span>boş alana kutu · kutuda başlık · okta etiket</span>
      <span>Ctrl+V</span><span>panodan görsel / PNG yapıştır</span>
      <span>Shift+sürükle</span><span>alan seçimi</span><span>Shift+tık</span><span>seçime ekle / çıkar</span>
      <span>Boşluk+sürükle</span><span>kaydır (her araçta)</span><span>Del</span><span>seçileni sil</span>
      <span>Ctrl+Z / Ctrl+Shift+Z</span><span>geri al / yinele</span><span>Ctrl+D · Ctrl+A</span><span>çoğalt · tümünü seç</span>
      <span>0 · + · −</span><span>sığdır · yakınlaş · uzaklaş</span><span>F · L · I · W</span><span>tam ekran · lejant · panel · workspace</span></div>`;
}
function renderInspector() {
  const items = selected();
  let h;
  if (items.length === 1) h = { n: inspNode, e: inspEdge, o: inspNote, i: inspImg, s: inspStroke, lane: inspLane }[items[0].t](items[0].obj);
  else if (items.length > 1) h = inspMulti(items);
  else h = inspSym();
  I.innerHTML = h;
}
let ibefore = null;
I.addEventListener("focusin", e => { if (e.target.dataset.f) ibefore = JSON.stringify(doc); });
I.addEventListener("input", e => applyField(e.target, false));
I.addEventListener("change", e => applyField(e.target, true));
function applyField(el, commit) {
  const f = el.dataset.f;
  if (!f || (el.dataset.num && !commit)) return;
  const o = objOf(el.dataset.o);
  if (!o) return;
  if (ibefore === null) ibefore = JSON.stringify(doc);
  let v = el.type === "checkbox" ? el.checked : el.dataset.num ? Math.max(20, Number(el.value) || 0) : el.value;
  if ((f === "fs" || f === "ts") && v === "") v = null;
  /* a taller / shorter lane pushes the lanes below it (and the boxes in them), so lanes never overlap */
  const laneEnd = f === "h" && el.dataset.o.startsWith("lane:") ? o.y + o.h : null, delta = laneEnd === null ? 0 : v - o.h;
  o[f] = v;
  if (delta) {
    doc.lanes.forEach(l => { if (l !== o && l.y >= laneEnd - 1) l.y += delta; });
    doc.nodes.concat(doc.notes).forEach(n => { if (n.y + n.h / 2 >= laneEnd) n.y += delta; });
  }
  renderCanvas();
  if (commit) { if (ibefore !== JSON.stringify(doc)) pushUndo(ibefore); ibefore = JSON.stringify(doc); }
  save();
}
I.addEventListener("click", e => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const id = b.dataset.id;
  switch (b.dataset.act) {
    case "del": delSel(); break;
    case "promote-note": {
      const n = one("n"); if (!n) break;
      mutate(() => {
        const text = (n.note && n.note.trim()) ? n.note.trim() : nameOf(n);
        const o = { id: uid("o"), x: snap(n.x + n.w + 40), y: snap(n.y), w: 220, h: 140, text, color: NOTE_COLORS[1] };
        doc.notes.push(o);
        const k = doc.edgeKinds.find(x => x.id === "kosul") || doc.edgeKinds[0];
        doc.edges.push({ id: uid("e"), from: n.id, to: o.id, fs: "r", ts: "l", label: "not", kind: k.id });
        sel = new Set(["o:" + o.id]);
      });
      toast("Not tuvale alındı ve adıma bağlandı.");
      break;
    }
    case "pin": mutate(() => { const o = one("o"); o.pinned = !o.pinned; }); break;
    case "rev": mutate(() => { const ed = one("e"); [ed.from, ed.to] = [ed.to, ed.from]; [ed.fs, ed.ts] = [ed.ts, ed.fs]; }); break;
    case "mark": mutate(() => { const n = one("n"); n.marks = n.marks || []; const i = n.marks.indexOf(id); i >= 0 ? n.marks.splice(i, 1) : n.marks.push(id); }); break;
    case "color": mutate(() => selected().forEach(it => { if (it.t === "o" || it.t === "s" || it.t === "lane") it.obj.color = b.dataset.v; })); break;
    case "settype": mutate(() => selected().forEach(it => { if (it.t === "n") it.obj.type = id; })); break;
    case "add-type": mutate(() => doc.types.push({ id: uid("t"), name: "Yeni tip", shape: "rect", color: "#a78bfa", dash: false })); break;
    case "del-type": if (doc.types.length > 1) mutate(() => { doc.types = doc.types.filter(t => t.id !== id); doc.nodes.forEach(n => { if (n.type === id) n.type = doc.types[0].id; }); }); break;
    case "add-kind": mutate(() => doc.edgeKinds.push({ id: uid("k"), name: "Yeni ok tipi", color: "#a78bfa", dash: false })); break;
    case "del-kind": if (doc.edgeKinds.length > 1) mutate(() => { doc.edgeKinds = doc.edgeKinds.filter(k => k.id !== id); doc.edges.forEach(x => { if (x.kind === id) x.kind = doc.edgeKinds[0].id; }); }); break;
    case "add-mark": mutate(() => doc.marks.push({ id: uid("m"), label: "●", name: "Yeni işaret", color: "#a78bfa" })); break;
    case "del-mark": mutate(() => { doc.marks = doc.marks.filter(m => m.id !== id); doc.nodes.forEach(n => { n.marks = (n.marks || []).filter(m => m !== id); }); }); break;
    case "add-lane": mutate(() => { doc.showLanes = true; const l = doc.lanes[doc.lanes.length - 1]; doc.lanes.push({ id: uid("l"), name: "Yeni aşama", who: "", y: l ? l.y + l.h : 0, h: 140 }); }); break;
    case "del-lane": mutate(() => { doc.lanes = doc.lanes.filter(l => l.id !== id); }); break;
  }
});
function focusField(f) {
  I.hidden = false; syncBar();
  setTimeout(() => { const el = I.querySelector(`[data-f="${f}"]`); if (el) { el.focus(); if (el.select) el.select(); } });
}

/* ================= ACTIONS ================= */
function newNode(x, y) {
  const n = { id: uid("n"), x: snap(x), y: snap(y), w: 150, h: 64, title: "Yeni adım", sub: "", seal: "", type: doc.types[0].id, marks: [], note: "" };
  doc.nodes.push(n);
  return n;
}
function delSel() {
  if (!sel.size) return;
  mutate(() => {
    const ids = k => new Set([...sel].filter(x => x.startsWith(k + ":")).map(x => x.slice(k.length + 1)));
    const nn = ids("n"), ee = ids("e"), oo = ids("o"), ii = ids("i"), ss = ids("s"), ll = ids("lane");
    doc.nodes = doc.nodes.filter(n => !nn.has(n.id));
    const gone = id => nn.has(id) || oo.has(id) || ii.has(id);
    doc.edges = doc.edges.filter(e => !ee.has(e.id) && !gone(e.from) && !gone(e.to));
    doc.notes = doc.notes.filter(o => !oo.has(o.id));
    doc.images = (doc.images || []).filter(im => !ii.has(im.id));
    doc.strokes = doc.strokes.filter(s => !ss.has(s.id));
    doc.lanes = doc.lanes.filter(l => !ll.has(l.id));
    sel.clear();
  });
}
function duplicate() {
  const items = selected().filter(i => i.t === "n" || i.t === "o" || i.t === "i");
  if (!items.length) return;
  mutate(() => {
    const map = {}, next = new Set();
    for (const it of items) {
      const c = clone(it.obj);
      c.id = uid(it.t); c.x += 30; c.y += 30;
      map[it.obj.id] = c.id;
      if (it.t === "n") doc.nodes.push(c);
      else if (it.t === "o") doc.notes.push(c);
      else (doc.images = doc.images || []).push(c);
      next.add(it.t + ":" + c.id);
    }
    doc.edges.filter(e => map[e.from] && map[e.to]).forEach(e => doc.edges.push({ ...clone(e), id: uid("e"), from: map[e.from], to: map[e.to] }));
    sel = next;
  });
}
function setTool(t) {
  tool = t; cv.dataset.tool = t;
  document.querySelectorAll("#cvDock [data-tool]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tool === t)));
  $("#penOpts").hidden = t !== "pen";
  const mc = $("#modeChip");
  const names = { box: "Kutu çizimi", note: "Not ekleme", text: "Metin çizimi", arrow: "Ok çekme", pen: "Kalem", eraser: "Silgi" };
  if (mc) {
    mc.hidden = t === "select";
    mc.innerHTML = t === "select" ? "" : `<button type="button" class="btn" id="exitTool" title="Seçime dön (Esc / V)">${names[t] || t} · Çık (V)</button>`;
    const ex = $("#exitTool"); if (ex) ex.onclick = () => setTool("select");
  }
}
function clampView() {
  const fb = flowBounds(); if (!fb) return;
  const r = cv.getBoundingClientRect(), pad = 120;
  const minX = pad - fb.x1 * view.k, maxX = r.width - pad - fb.x0 * view.k;
  const minY = pad - fb.y1 * view.k, maxY = r.height - pad - fb.y0 * view.k;
  if (minX <= maxX) view.x = Math.max(minX, Math.min(maxX, view.x));
  if (minY <= maxY) view.y = Math.max(minY, Math.min(maxY, view.y));
}
function zoomAt(mx, my, k) {
  if (viewLocked) return;
  k = Math.max(.12, Math.min(2.5, k));
  const wx = (mx - view.x) / view.k, wy = (my - view.y) / view.k;
  view.k = k; view.x = mx - wx * k; view.y = my - wy * k;
  clampView(); applyView(); saveView();
}
function panBy(dx, dy) { if (viewLocked) return; view.x += dx; view.y += dy; clampView(); applyView(); saveView(); }
/* first open / reset: fit all steps cleanly into the viewport */
function home() {
  const fb = flowBounds();
  if (!fb) { view = { x: 40, y: 40, k: 1 }; applyView(); saveView(); return; }
  fit();
}
/* smooth camera move so the given box is in view (used by the player) */
let camAnim = 0;
function follow(o) {
  if (viewLocked) return;
  const r = cv.getBoundingClientRect(), m = 120;
  const sx = o.x * view.k + view.x, sy = o.y * view.k + view.y, sw = o.w * view.k, sh = o.h * view.k;
  if (sx > m && sy > m && sx + sw < r.width - m && sy + sh < r.height - m) return;
  const tx = r.width / 2 - (o.x + o.w / 2) * view.k, ty = r.height / 2 - (o.y + o.h / 2) * view.k;
  const fx = view.x, fy = view.y, t0 = performance.now(), my = ++camAnim;
  const step = now => {
    if (my !== camAnim) return;
    const t = Math.min(1, (now - t0) / 450), e = 1 - Math.pow(1 - t, 3);
    view.x = fx + (tx - fx) * e; view.y = fy + (ty - fy) * e; applyView();
    if (t < 1) requestAnimationFrame(step); else saveView();
  };
  requestAnimationFrame(step);
}
function zoomCenter(f) { const r = cv.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, view.k * f); }
function fit() {
  const b = bounds(), r = cv.getBoundingClientRect(), pad = 30;
  const W = b.x1 - b.x0 + pad * 2, H = b.y1 - b.y0 + pad * 2;
  view.k = Math.max(.12, Math.min(1.2, Math.min(r.width / W, r.height / H)));
  view.x = (r.width - W * view.k) / 2 - (b.x0 - pad) * view.k;
  view.y = (r.height - H * view.k) / 2 - (b.y0 - pad) * view.k;
  applyView(); saveView();
}
function syncBar() {
  if (!doc) return;
  $("#bTitle").textContent = doc.title || BOARD;
  $("#wsTab").textContent = $("#ws").hidden ? "›" : "‹";
  $("#lockB").setAttribute("aria-pressed", String(viewLocked));
  $("#legendB").setAttribute("aria-pressed", String(legendOpen));
  $("#panelB").setAttribute("aria-pressed", String(!I.hidden));
  $("#undoB").disabled = !undoS.length; $("#redoB").disabled = !redoS.length;
  $("#fsB").textContent = document.fullscreenElement ? "Tam ekrandan çık" : "Tam ekran";
}
function toggleLock() { viewLocked = !viewLocked; try { localStorage.setItem(KEY + "-lock", viewLocked ? "1" : "0"); } catch (_) { /* ignore */ } syncBar(); }
function toggleFs() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => { /* blocked by browser */ });
}
function toggleWs() { $("#ws").hidden = !$("#ws").hidden; try { localStorage.setItem(KEY + "-ws", $("#ws").hidden ? "0" : "1"); } catch (_) { /* ignore */ } syncBar(); }
function togglePanel() { I.hidden = !I.hidden; try { localStorage.setItem(KEY + "-panel", I.hidden ? "0" : "1"); } catch (_) { /* ignore */ } syncBar(); }
function toggleLegend() { legendOpen = !legendOpen; try { localStorage.setItem(KEY + "-legend", legendOpen ? "1" : "0"); } catch (_) { /* ignore */ } renderLegend(); syncBar(); }
const SUN_SVG = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`;
const MOON_SVG = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  const tb = $("#themeB");
  if (tb) { tb.innerHTML = t === "dark" ? SUN_SVG : MOON_SVG; tb.title = t === "dark" ? "Açık temaya geç" : "Koyu temaya geç"; }
  try { localStorage.setItem(KEY + "-theme", t); } catch (_) { /* ignore */ }
}

/* ================= POINTER ================= */
function toW(e) { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k }; }
function nodeAt(e) { const el = document.elementFromPoint(e.clientX, e.clientY), nd = el && el.closest("#nodes .nd, #notes .note, #images .img-item"); return nd ? N(nd.dataset.id) : null; }
function magnetNode(p, excludeId, pad = 26) {
  let best = null, bd = Infinity;
  for (const o of [...doc.nodes, ...doc.notes, ...(doc.images || [])]) {
    if (o.id === excludeId) continue;
    const dx = Math.max(o.x - p.x, 0, p.x - (o.x + o.w)), dy = Math.max(o.y - p.y, 0, p.y - (o.y + o.h));
    const d = Math.hypot(dx, dy);
    if (d <= pad && d < bd) { bd = d; best = o; }
  }
  return best;
}
function editNodeTitle(id) {
  const el = document.querySelector(`#nodes .nd[data-id="${id}"]`), n = doc.nodes.find(x => x.id === id);
  if (!el || !n) return;
  const existing = el.querySelector(".nd-edit"); if (existing) { existing.focus(); return; }
  const inp = document.createElement("input");
  inp.type = "text"; inp.className = "nd-edit"; inp.value = n.title || ""; inp.placeholder = "Adım adı…";
  el.appendChild(inp); inp.focus(); inp.select();
  const commit = ok => {
    if (!inp.isConnected) return;
    const val = inp.value.trim(); inp.remove();
    if (ok && val !== (n.title || "")) mutate(() => { n.title = val || "Adsız"; });
  };
  inp.addEventListener("keydown", ev => {
    if (ev.key === "Enter") { ev.preventDefault(); commit(true); }
    else if (ev.key === "Escape") { ev.preventDefault(); commit(false); }
    ev.stopPropagation();
  });
  inp.addEventListener("pointerdown", ev => ev.stopPropagation());
  inp.addEventListener("blur", () => commit(true));
}
let last = { t: 0, key: "", x: 0, y: 0 };
function isDbl(key, e) {
  const now = performance.now(), hit = key === last.key && now - last.t < 380 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 6;
  last = { t: hit ? 0 : now, key, x: e.clientX, y: e.clientY };
  return hit;
}
function pick(key, shift) {
  if (shift) { if (sel.has(key)) sel.delete(key); else sel.add(key); }
  else if (!sel.has(key)) sel = new Set([key]);
  refreshSel();
}
function startPan(e, clear) {
  if (viewLocked) {
    if (clear) { sel.clear(); I.hidden = true; refreshSel(); syncBar(); }
    return;
  }
  drag = { k: "pan", cx: e.clientX, cy: e.clientY, vx: view.x, vy: view.y, moved: false, clear }; cv.classList.add("panning"); cv.setPointerCapture(e.pointerId);
}
function eraseAt(e) {
  const el = document.elementFromPoint(e.clientX, e.clientY), g = el && el.closest("#ink g[data-id]");
  if (!g) return;
  doc.strokes = doc.strokes.filter(s => s.id !== g.dataset.id);
  g.remove(); drag.hit = true;
}

cv.addEventListener("pointerdown", e => {
  if (!$("#ctxMenu").hidden && !e.target.closest("#ctxMenu")) $("#ctxMenu").hidden = true;
  if (e.target.closest(".legend, .help, .ctx, .ws-tab, .cv-dock")) return;
  if (e.button === 1 || (e.button === 0 && spaceDown && !pl.on)) { e.preventDefault(); startPan(e, false); return; }
  if (e.button !== 0) return;
  const p = toW(e), t = e.target;
  if (!t.closest("textarea") && document.activeElement && I.contains(document.activeElement)) document.activeElement.blur();
  if (tool === "pen") { drag = { k: "ink", pts: [[r1(p.x), r1(p.y)]] }; cv.setPointerCapture(e.pointerId); return; }
  if (tool === "eraser") { drag = { k: "erase", before: JSON.stringify(doc), hit: false }; eraseAt(e); cv.setPointerCapture(e.pointerId); return; }
  if (tool === "arrow") {
    const src = nodeAt(e) || magnetNode(p, null, 26);
    if (src) { drag = { k: "link", from: src.id, fs: nearestSide(src, p), p0: p }; cv.setPointerCapture(e.pointerId); }
    return;
  }
  if (tool === "note" || tool === "box" || tool === "text") {
    const g = document.createElement("div"); g.className = "marquee draw"; world.appendChild(g);
    drag = { k: "draw", kind: tool, p0: p, el: g }; cv.setPointerCapture(e.pointerId); return;
  }
  const rzn = t.closest(".rzn");
  if (rzn) {
    const n = N(rzn.closest(".nd").dataset.id);
    drag = { k: "nresize", n, w0: n.w, h0: n.h, p0: p, before: JSON.stringify(doc) }; cv.setPointerCapture(e.pointerId); return;
  }

  if (t.closest(".note textarea")) { const id = t.closest(".note").dataset.id; if (!sel.has("o:" + id) || sel.size > 1) { sel = new Set(["o:" + id]); refreshSel(); } return; }
  const delN = t.closest(".note .del-n");
  if (delN) { const id = delN.closest(".note").dataset.id; sel = new Set(["o:" + id]); delSel(); return; }
  const pin = t.closest(".note .pin");
  if (pin) { const o = N(pin.closest(".note").dataset.id); mutate(() => { o.pinned = !o.pinned; sel = new Set(["o:" + o.id]); }); return; }
  const port = t.closest(".port");
  if (port) { drag = { k: "link", from: port.closest(".nd, .note, .img-item").dataset.id, fs: port.dataset.side, p0: p }; cv.setPointerCapture(e.pointerId); return; }
  const hd = t.closest("circle.hd");
  if (hd) { drag = { k: "relink", eid: hd.closest("g").dataset.id, end: hd.dataset.end }; renderEdges(); cv.setPointerCapture(e.pointerId); return; }
  const img = t.closest(".img-item");
  if (img && t.closest(".rz")) {
    const im = N(img.dataset.id);
    drag = { k: "resize", o: im, el: img, w0: im.w, h0: im.h, p0: p, before: JSON.stringify(doc) }; cv.setPointerCapture(e.pointerId); return;
  }
  const note = t.closest(".note");
  if (note && t.closest(".rz") && !N(note.dataset.id).pinned) {
    const o = doc.notes.find(x => x.id === note.dataset.id);
    drag = { k: "resize", o, el: note, w0: o.w, h0: o.h, fs0: o.fontSize || 18, p0: p, before: JSON.stringify(doc) }; cv.setPointerCapture(e.pointerId); return;
  }
  const nd = t.closest(".nd");
  if (nd || note || img) {
    const key = nd ? "n:" + nd.dataset.id : note ? "o:" + note.dataset.id : "i:" + img.dataset.id;
    if (nd && isDbl(key, e)) { sel = new Set([key]); refreshSel(); editNodeTitle(nd.dataset.id); return; }
    pick(key, e.shiftKey);
    if (nd && !e.shiftKey && I.hidden) { I.hidden = false; syncBar(); }
    if (nd && pl.on && !e.shiftKey) jumpTo(nd.dataset.id);
    if (!sel.has(key)) return;
    const items = selected().filter(i => (i.t === "n" || i.t === "o" || i.t === "i") && !i.obj.pinned).map(i => ({ obj: i.obj, x0: i.obj.x, y0: i.obj.y,
      el: document.querySelector(`${i.t === "n" ? "#nodes .nd" : i.t === "o" ? "#notes .note" : "#images .img-item"}[data-id="${i.obj.id}"]`) }));
    drag = { k: "move", p0: p, items, before: JSON.stringify(doc), moved: false }; cv.setPointerCapture(e.pointerId); return;
  }
  const eg = t.closest("#edges g[data-id]") || t.closest(".elbl");
  if (eg) { const key = "e:" + eg.dataset.id; pick(key, e.shiftKey); if (isDbl(key, e)) focusField("label"); return; }
  const sg = t.closest("#ink g[data-id]");
  if (sg) { pick("s:" + sg.dataset.id, e.shiftKey); return; }
  const ln = t.closest(".lane-lbl");
  if (ln) { sel = new Set(["lane:" + ln.closest(".lane").dataset.id]); I.hidden = false; refreshSel(); syncBar(); return; }
  if (e.shiftKey) {
    const m = document.createElement("div"); m.className = "marquee"; world.appendChild(m);
    drag = { k: "marquee", p0: p, base: new Set(sel), el: m }; cv.setPointerCapture(e.pointerId); return;
  }
  startPan(e, true);
});

cv.addEventListener("pointermove", e => {
  if (!drag) return;
  const p = toW(e), d = drag;
  switch (d.k) {
    case "pan":
      view.x = d.vx + e.clientX - d.cx; view.y = d.vy + e.clientY - d.cy;
      if (Math.hypot(e.clientX - d.cx, e.clientY - d.cy) > 3) d.moved = true;
      clampView(); applyView(); break;
    case "ink": {
      const l = d.pts[d.pts.length - 1];
      if (Math.hypot(p.x - l[0], p.y - l[1]) * view.k < 2) break;
      d.pts.push([r1(p.x), r1(p.y)]);
      const tmp = $("#tmpInk"); tmp.setAttribute("d", strokeD(d.pts)); tmp.setAttribute("stroke", ink.color); tmp.setAttribute("stroke-width", ink.w); break;
    }
    case "erase": eraseAt(e); break;
    case "move": {
      const dx = p.x - d.p0.x, dy = p.y - d.p0.y;
      if (!d.moved && Math.hypot(dx, dy) * view.k < 3) break;
      d.moved = true;
      for (const it of d.items) {
        it.obj.x = snap(it.x0 + dx); it.obj.y = snap(it.y0 + dy);
        if (it.el) { it.el.style.left = it.obj.x + "px"; it.el.style.top = it.obj.y + "px"; }
      }
      renderEdges(); break;
    }
    case "resize":
      d.o.w = Math.max(80, snap(d.w0 + p.x - d.p0.x)); d.o.h = Math.max(32, snap(d.h0 + p.y - d.p0.y));
      d.el.style.width = d.o.w + "px"; d.el.style.height = d.o.h + "px";
      if (d.o.plain) {
        d.o.fontSize = Math.max(12, Math.min(120, Math.round(d.fs0 * (d.o.h / d.h0))));
        const ta = d.el.querySelector("textarea"); if (ta) ta.style.fontSize = d.o.fontSize + "px";
      }
      d.el.querySelectorAll(".port").forEach(pt => { const a = anc({ x: 0, y: 0, w: d.o.w, h: d.o.h }, pt.dataset.side); pt.style.left = a.x + "px"; pt.style.top = a.y + "px"; });
      renderEdges(); break;
    case "draw": {
      const x = snap(Math.min(p.x, d.p0.x)), y = snap(Math.min(p.y, d.p0.y)), w = snap(Math.abs(p.x - d.p0.x)), h = snap(Math.abs(p.y - d.p0.y));
      Object.assign(d.el.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" }); break;
    }
    case "nresize": {
      d.n.w = Math.max(60, snap(d.w0 + p.x - d.p0.x)); d.n.h = Math.max(36, snap(d.h0 + p.y - d.p0.y));
      const el = document.querySelector(`#nodes .nd[data-id="${d.n.id}"]`);
      if (el) el.outerHTML = nodeHtml(d.n);
      renderEdges(); break;
    }
    case "link": {
      const a = N(d.from); $("#tmpEdge").setAttribute("d", curve(anc(a, d.fs), d.fs, p, null).d);
      document.querySelectorAll(".drop-tgt").forEach(el => el.classList.remove("drop-tgt"));
      const tgt = nodeAt(e) || magnetNode(p, d.from, 26);
      if (tgt && tgt.id !== d.from) {
        const el = document.querySelector(`#nodes .nd[data-id="${tgt.id}"], #notes .note[data-id="${tgt.id}"], #images .img-item[data-id="${tgt.id}"]`);
        if (el) el.classList.add("drop-tgt");
      }
      break;
    }
    case "relink": {
      const ed = doc.edges.find(x => x.id === d.eid), fixed = N(d.end === "to" ? ed.from : ed.to);
      const fside = (d.end === "to" ? ed.fs : ed.ts) || autoSides(fixed, { x: p.x, y: p.y, w: 0, h: 0 })[0];
      $("#tmpEdge").setAttribute("d", curve(anc(fixed, fside), fside, p, null).d);
      document.querySelectorAll(".drop-tgt").forEach(el => el.classList.remove("drop-tgt"));
      const tgt = nodeAt(e), other = d.end === "to" ? ed.from : ed.to;
      if (tgt && tgt.id !== other) {
        const el = document.querySelector(`#nodes .nd[data-id="${tgt.id}"], #notes .note[data-id="${tgt.id}"], #images .img-item[data-id="${tgt.id}"]`);
        if (el) el.classList.add("drop-tgt");
      }
      break;
    }
    case "marquee": {
      const x = Math.min(p.x, d.p0.x), y = Math.min(p.y, d.p0.y), w = Math.abs(p.x - d.p0.x), h = Math.abs(p.y - d.p0.y);
      Object.assign(d.el.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" });
      const hit = o => o.x < x + w && o.x + o.w > x && o.y < y + h && o.y + o.h > y;
      sel = new Set(d.base);
      doc.nodes.forEach(n => { if (hit(n)) sel.add("n:" + n.id); });
      doc.notes.forEach(n => { if (hit(n)) sel.add("o:" + n.id); });
      (doc.images || []).forEach(im => { if (hit(im)) sel.add("i:" + im.id); });
      document.querySelectorAll("#lanes .lane").forEach(el => el.classList.toggle("sel", sel.has("lane:" + el.dataset.id)));
  document.querySelectorAll("#nodes .nd").forEach(el => el.classList.toggle("sel", sel.has("n:" + el.dataset.id)));
      document.querySelectorAll("#notes .note").forEach(el => el.classList.toggle("sel", sel.has("o:" + el.dataset.id)));
      document.querySelectorAll("#images .img-item").forEach(el => el.classList.toggle("sel", sel.has("i:" + el.dataset.id)));
      break;
    }
  }
});

function endDrag(e, cancelled) {
  if (!drag) return;
  const d = drag, p = toW(e);
  drag = null;
  document.querySelectorAll(".drop-tgt").forEach(el => el.classList.remove("drop-tgt"));
  if (!spaceDown) cv.classList.remove("panning");
  switch (d.k) {
    case "pan": saveView(); if (!d.moved && d.clear) { sel.clear(); I.hidden = true; refreshSel(); syncBar(); } break;
    case "ink": $("#tmpInk").setAttribute("d", ""); if (!cancelled) mutate(() => doc.strokes.push({ id: uid("s"), pts: d.pts, color: ink.color, w: ink.w })); break;
    case "erase": if (d.hit) { pushUndo(d.before); save(); } break;
    case "move": if (d.moved) { pushUndo(d.before); save(); renderAll(); } break;
    case "resize": pushUndo(d.before); save(); break;
    case "nresize": pushUndo(d.before); save(); renderAll(); break;
    case "draw": {
      d.el.remove();
      if (cancelled) { setTool("select"); break; }
      const x0 = snap(Math.min(p.x, d.p0.x)), y0 = snap(Math.min(p.y, d.p0.y));
      const w = snap(Math.abs(p.x - d.p0.x)), h = snap(Math.abs(p.y - d.p0.y));
      const small = Math.max(Math.abs(p.x - d.p0.x), Math.abs(p.y - d.p0.y)) * view.k < 12;
      if (d.kind === "note" || d.kind === "text") {
        let oid;
        const isTxt = d.kind === "text";
        const nw = small ? (isTxt ? 200 : 220) : Math.max(isTxt ? 80 : 120, w);
        const nh = small ? (isTxt ? 50 : 140) : Math.max(isTxt ? 32 : 70, h);
        const fs = isTxt ? (small ? 18 : Math.max(13, Math.min(96, Math.round(nh * 0.44)))) : undefined;
        mutate(() => {
          const o = { id: uid("o"), x: small ? snap(d.p0.x - nw / 2) : x0, y: small ? snap(d.p0.y - 20) : y0, w: nw, h: nh, text: "", color: isTxt ? "transparent" : NOTE_COLORS[1], ...(isTxt ? { plain: true, fontSize: fs } : {}) };
          doc.notes.push(o); oid = o.id; sel = new Set(["o:" + oid]);
        });
        setTool("select");
        const ta = document.querySelector(`#notes .note[data-id="${oid}"] textarea`);
        if (ta) ta.focus();
      } else {
        let nid;
        mutate(() => {
          const n = small ? newNode(d.p0.x - 75, d.p0.y - 32) : newNode(x0, y0);
          if (!small) { n.w = Math.max(80, w); n.h = Math.max(40, h); }
          nid = n.id; sel = new Set(["n:" + n.id]);
        });
        setTool("select");
        editNodeTitle(nid);
      }
      break;
    }
    case "link": {
      const tgt = cancelled ? null : (nodeAt(e) || magnetNode(p, d.from, 26));
      if (tgt && tgt.id !== d.from) {
        mutate(() => { const ed = { id: uid("e"), from: d.from, to: tgt.id, fs: d.fs, ts: nearestSide(tgt, p), label: "", kind: doc.edgeKinds[0].id }; doc.edges.push(ed); sel = new Set(["e:" + ed.id]); });
      } else if (!tgt && !cancelled && Math.hypot(p.x - d.p0.x, p.y - d.p0.y) * view.k > 40) {
        mutate(() => {
          const n = newNode(p.x - 75, p.y - 32);
          doc.edges.push({ id: uid("e"), from: d.from, to: n.id, fs: d.fs, ts: nearestSide(n, anc(N(d.from), d.fs)), label: "", kind: doc.edgeKinds[0].id });
          sel = new Set(["n:" + n.id]);
        });
        focusField("title");
      } else renderEdges();
      break;
    }
    case "relink": {
      const tgt = cancelled ? null : nodeAt(e), ed = doc.edges.find(x => x.id === d.eid);
      const other = d.end === "to" ? ed.from : ed.to;
      if (tgt && tgt.id !== other) mutate(() => { if (d.end === "to") { ed.to = tgt.id; ed.ts = nearestSide(tgt, p); } else { ed.from = tgt.id; ed.fs = nearestSide(tgt, p); } });
      else renderEdges();
      break;
    }
    case "marquee": d.el.remove(); refreshSel(); break;
  }
}
cv.addEventListener("pointerup", e => endDrag(e, false));
cv.addEventListener("pointercancel", e => endDrag(e, true));
cv.addEventListener("wheel", e => {
  if (e.target.closest(".legend") || e.target.closest(".note textarea")) return;
  e.preventDefault();
  const r = cv.getBoundingClientRect(), u = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
  if (e.shiftKey) panBy(-(e.deltaY || e.deltaX) * u, 0);
  else zoomAt(e.clientX - r.left, e.clientY - r.top, view.k * Math.exp(-e.deltaY * u * .0025));
}, { passive: false });
/* middle button: no browser autoscroll / Linux primary-paste over the board */
cv.addEventListener("mousedown", e => { if (e.button === 1) e.preventDefault(); });
cv.addEventListener("auxclick", e => { if (e.button === 1) e.preventDefault(); });
$("#notes").addEventListener("input", e => {
  const ta = e.target.closest("textarea"); if (!ta) return;
  const o = doc.notes.find(x => x.id === ta.closest(".note").dataset.id);
  if (o) { o.text = ta.value; save(); }
});
let nbefore = null;
$("#notes").addEventListener("focusin", e => { if (e.target.matches("textarea")) nbefore = JSON.stringify(doc); });
$("#notes").addEventListener("focusout", e => { if (e.target.matches("textarea") && nbefore && nbefore !== JSON.stringify(doc)) { pushUndo(nbefore); syncBar(); } nbefore = null; });

/* ================= KEYBOARD ================= */
document.addEventListener("keydown", e => {
  const typing = e.target.closest && e.target.closest("input, textarea, select");
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (typing) { if (e.key === "Escape") e.target.blur(); return; }
  if (mod && k === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && k === "y") { e.preventDefault(); redo(); return; }
  if (mod && k === "a") { e.preventDefault(); sel = new Set([...doc.nodes.map(n => "n:" + n.id), ...doc.notes.map(o => "o:" + o.id)]); refreshSel(); return; }
  if (mod && k === "d") { e.preventDefault(); duplicate(); return; }
  if (mod || e.altKey) return;
  if (pl.on && e.key === " ") { e.preventDefault(); if (pl.playing) pause(); else play(); return; }
  if (pl.on && e.key === "ArrowRight") { e.preventDefault(); stepTo(pl.idx + 1); return; }
  if (pl.on && e.key === "ArrowLeft") { e.preventDefault(); stepTo(pl.idx - 1); return; }
  if (pl.on && e.key === "Home") { e.preventDefault(); stepTo(0); return; }
  if (e.key === " ") { e.preventDefault(); spaceDown = true; cv.classList.add("panning"); return; }
  const act = {
    o: togglePlayer,
    delete: delSel, backspace: delSel, escape: () => { if (pl.on) { togglePlayer(); return; } sel.clear(); setTool("select"); refreshSel(); },
    v: () => setTool("select"), b: () => setTool("box"), n: () => setTool("note"), t: () => setTool("text"), a: () => setTool("arrow"), p: () => setTool("pen"), e: () => setTool("eraser"),
    f: toggleFs, 0: fit, "+": () => zoomCenter(1.2), "=": () => zoomCenter(1.2), "-": () => zoomCenter(1 / 1.2),
    l: toggleLegend, i: togglePanel, w: toggleWs,
  }[k];
  if (act) { e.preventDefault(); act(); }
});
document.addEventListener("keyup", e => { if (e.key === " ") { spaceDown = false; if (!drag) cv.classList.remove("panning"); } });

/* ================= BAR & CONTEXT MENU ================= */
$("#wsTab").onclick = toggleWs;
$("#lockB").onclick = toggleLock;
function addLaneAt(y) {
  let lid;
  mutate(() => {
    doc.showLanes = true;
    const l = doc.lanes[doc.lanes.length - 1];
    const nl = { id: uid("l"), name: "Yeni aşama", who: "", y: l ? l.y + l.h : (y ?? 0), h: 140 };
    doc.lanes.push(nl);
    lid = nl.id;
    sel = new Set(["lane:" + lid]);
  });
  I.hidden = false; syncBar(); focusField("name");
  toast("Yeni aşama eklendi.");
}
$("#cvDock").addEventListener("click", e => {
  const tb = e.target.closest("#cvDock [data-tool]");
  if (tb) { setTool(tb.dataset.tool); return; }
  const db = e.target.closest("#cvDock [data-dock]");
  if (!db) return;
  if (db.dataset.dock === "lane") addLaneAt(0);
  else if (db.dataset.dock === "img") $("#imgF").click();
});
$("#penOpts").innerHTML = INK_COLORS.map(c => `<button type="button" class="sw" data-c="${c}" style="background:${c}" aria-label="${c}"></button>`).join("")
  + INK_W.map(w => `<button type="button" class="wd" data-w="${w}" title="${w}px"><i style="height:${w}px"></i></button>`).join("");
function syncPen() {
  document.querySelectorAll("#penOpts .sw").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.c === ink.color)));
  document.querySelectorAll("#penOpts .wd").forEach(b => b.setAttribute("aria-pressed", String(Number(b.dataset.w) === ink.w)));
}
$("#penOpts").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.c) ink.color = b.dataset.c; if (b.dataset.w) ink.w = Number(b.dataset.w); syncPen(); });
$("#undoB").onclick = undo; $("#redoB").onclick = redo;
$("#zIn").onclick = () => zoomCenter(1.2); $("#zOut").onclick = () => zoomCenter(1 / 1.2); $("#zFit").onclick = fit;
$("#legendB").onclick = toggleLegend;
$("#panelB").onclick = togglePanel;
$("#fsB").onclick = toggleFs;
document.addEventListener("fullscreenchange", syncBar);
$("#themeB").onclick = () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");

let ctxWorld = { x: 0, y: 0 }, ctxTargetKey = null;
cv.addEventListener("contextmenu", e => {
  e.preventDefault();
  if (e.target.closest(".legend, .help, .ws-tab, .cv-dock")) return;
  ctxWorld = toW(e);
  const nd = e.target.closest("#nodes .nd"), nt = e.target.closest("#notes .note"), im = e.target.closest("#images .img-item"), eg = e.target.closest("#edges g[data-id], .elbl");
  ctxTargetKey = nd ? "n:" + nd.dataset.id : nt ? "o:" + nt.dataset.id : im ? "i:" + im.dataset.id : eg ? "e:" + eg.dataset.id : null;
  const r = cv.getBoundingClientRect(), m = $("#ctxMenu");
  m.innerHTML = `${ctxTargetKey ? `<button type="button" data-cx="del" style="color:var(--danger)">Sil (Del)</button>` : ""}
    <button type="button" data-cx="box">+ Yeni adım (Kutu)</button>
    <button type="button" data-cx="lane">+ Yeni aşama (Kulvar)</button>
    <button type="button" data-cx="note">+ Yeni not</button>
    <button type="button" data-cx="text">+ Yeni metin (T)</button>
    <button type="button" data-cx="arrow">Ok çek (A)</button>
    <button type="button" data-cx="pen">Kalem (P)</button>
    <button type="button" data-cx="eraser">Silgi (E)</button>
    <button type="button" data-cx="img">Görsel / PNG ekle</button>
    <button type="button" data-cx="sym">Semboloji</button>
    <button type="button" data-cx="fit">Ekrana sığdır (0)</button>`;
  m.hidden = false;
  const mx = Math.min(r.width - 190, Math.max(8, e.clientX - r.left));
  const my = Math.min(r.height - 260, Math.max(8, e.clientY - r.top));
  m.style.left = mx + "px"; m.style.top = my + "px";
});
$("#ctxMenu").addEventListener("click", e => {
  const b = e.target.closest("[data-cx]"); if (!b) return;
  const act = b.dataset.cx; $("#ctxMenu").hidden = true;
  if (act === "del" && ctxTargetKey) {
    if (!sel.has(ctxTargetKey)) sel = new Set([ctxTargetKey]);
    delSel();
  } else if (act === "box") {
    let nid; mutate(() => { const n = newNode(ctxWorld.x - 75, ctxWorld.y - 32); nid = n.id; sel = new Set(["n:" + n.id]); });
    setTool("select"); editNodeTitle(nid);
  } else if (act === "lane") {
    addLaneAt(Math.max(0, snap(ctxWorld.y - 70)));
  } else if (act === "note") {
    let oid; mutate(() => { const o = { id: uid("o"), x: snap(ctxWorld.x - 100), y: snap(ctxWorld.y - 20), w: 220, h: 140, text: "", color: NOTE_COLORS[1] }; doc.notes.push(o); oid = o.id; sel = new Set(["o:" + oid]); });
    setTool("select"); const ta = document.querySelector(`#notes .note[data-id="${oid}"] textarea`); if (ta) ta.focus();
  } else if (act === "text") {
    let oid; mutate(() => { const o = { id: uid("o"), x: snap(ctxWorld.x - 100), y: snap(ctxWorld.y - 20), w: 200, h: 50, text: "", color: "transparent", plain: true, fontSize: 18 }; doc.notes.push(o); oid = o.id; sel = new Set(["o:" + oid]); });
    setTool("select"); const ta = document.querySelector(`#notes .note[data-id="${oid}"] textarea`); if (ta) ta.focus();
  } else if (act === "arrow") setTool("arrow");
  else if (act === "pen") setTool("pen");
  else if (act === "eraser") setTool("eraser");
  else if (act === "img") $("#imgF").click();
  else if (act === "sym") { sel.clear(); I.hidden = false; refreshSel(); syncBar(); }
  else if (act === "fit") fit();
});

/* ================= IMAGES (PASTE / DROP / FILE) ================= */
function addImageFromFile(file, atPos) {
  if (!file || !file.type.startsWith("image/")) return;
  const r = new FileReader();
  r.onload = () => {
    const img = new Image();
    img.onload = () => {
      let w = img.naturalWidth || 320, h = img.naturalHeight || 200;
      const maxDim = 1400;
      let src = r.result;
      if (w > maxDim || h > maxDim || src.length > 1500000) {
        const sc = Math.min(1, maxDim / Math.max(w, h));
        const cw = Math.round(w * sc), ch = Math.round(h * sc);
        const c = document.createElement("canvas"); c.width = cw; c.height = ch;
        c.getContext("2d").drawImage(img, 0, 0, cw, ch);
        src = c.toDataURL("image/webp", 0.85);
      }
      const dispScale = Math.min(1, 420 / Math.max(w, h));
      const dw = Math.max(120, snap(w * dispScale)), dh = Math.max(80, snap(h * dispScale));
      const rc = cv.getBoundingClientRect();
      const pos = atPos || { x: (rc.width / 2 - view.x) / view.k - dw / 2, y: (rc.height / 2 - view.y) / view.k - dh / 2 };
      mutate(() => {
        doc.images = doc.images || [];
        const im = { id: uid("i"), x: snap(pos.x), y: snap(pos.y), w: dw, h: dh, src, title: file.name || "Görsel" };
        doc.images.push(im);
        sel = new Set(["i:" + im.id]);
      });
      setTool("select");
      toast("Görsel tuvale eklendi.");
    };
    img.src = r.result;
  };
  r.readAsDataURL(file);
}
$("#imgF").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) addImageFromFile(f); };
window.addEventListener("paste", e => {
  if (e.target.closest && e.target.closest("input, textarea, select")) return;
  const items = e.clipboardData && e.clipboardData.items;
  if (!items) return;
  for (const it of items) {
    if (it.type.startsWith("image/")) { e.preventDefault(); addImageFromFile(it.getAsFile()); return; }
  }
});
cv.addEventListener("dragover", e => { if (e.dataTransfer && e.dataTransfer.types.includes("Files")) e.preventDefault(); });
cv.addEventListener("drop", e => {
  const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (f && f.type.startsWith("image/")) { e.preventDefault(); addImageFromFile(f, toW(e)); }
});

const slug = s => s.toLowerCase().replace(/[çğıöşü]/g, c => ({ ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u" })[c])
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "tahta";

/* ================= WORKSPACE ================= */
let wsKind = "flow", wsPendingDel = null, wsRenaming = null;
function startWsRename(id) {
  wsRenaming = id;
  initBoards().then(() => {
    const inp = $("#wsList .ws-rename");
    if (!inp) return;
    inp.focus(); inp.select();
    const finish = async ok => {
      if (!inp.isConnected) return;
      const val = inp.value.trim();
      wsRenaming = null;
      if (ok && val) {
        if (id === BOARD) {
          mutate(() => { doc.title = val; });
        } else {
          try {
            const d = await (await fetch(`/api/boards/${encodeURIComponent(id)}`)).json();
            d.title = val;
            await fetch(`/api/boards/${encodeURIComponent(id)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(d) });
          } catch (_) { toast("Ad güncellenemedi.", true); }
        }
      }
      initBoards();
    };
    inp.addEventListener("keydown", ev => {
      if (ev.key === "Enter") { ev.preventDefault(); finish(true); }
      else if (ev.key === "Escape") { ev.preventDefault(); finish(false); }
      ev.stopPropagation();
    });
    inp.addEventListener("blur", () => finish(true));
  });
}
function openWsForm(kind) {
  wsKind = kind;
  $("#wsForm").hidden = false;
  $("#wsInput").value = "";
  $("#wsInput").placeholder = kind === "note" ? "Yeni not adı…" : "Yeni akış adı…";
  $("#wsInput").focus();
}
$("#wsNewFlow").onclick = () => openWsForm("flow");
$("#wsNewNote").onclick = () => openWsForm("note");
$("#wsCancel").onclick = () => { $("#wsForm").hidden = true; };
$("#wsForm").onsubmit = e => {
  e.preventDefault();
  const title = $("#wsInput").value.trim();
  if (!title) { $("#wsInput").focus(); return; }
  const id = slug(title);
  location.search = `?b=${encodeURIComponent(id)}&t=${encodeURIComponent(title)}&k=${wsKind}`;
};
async function initBoards() {
  const listEl = $("#wsList");
  try {
    const list = await (await fetch("/api/boards")).json();
    if (!list.some(b => b.id === BOARD)) list.push({ id: BOARD, title: doc.title || BOARD, kind: doc.kind || "flow" });
    const flows = list.filter(b => b.kind !== "note");
    const notes = list.filter(b => b.kind === "note");
    const row = b => wsPendingDel === b.id
      ? `<div class="ws-confirm" data-id="${esc(b.id)}"><span>Sil: ${esc(b.title)}?</span><button type="button" class="danger" data-delok="${esc(b.id)}">Evet</button><button type="button" data-delno="1">Hayır</button></div>`
      : wsRenaming === b.id
      ? `<div class="ws-item active" data-id="${esc(b.id)}"><input class="ws-rename" type="text" value="${esc(b.id === BOARD ? (doc.title || b.title) : b.title)}" maxlength="60"></div>`
      : `<div class="ws-item${b.id === BOARD ? " active" : ""}" data-id="${esc(b.id)}" title="Sağ tık / çift tık: yeniden adlandır"><span class="ws-name">${esc(b.id === BOARD ? (doc.title || b.title) : b.title)}</span>${b.seeded ? `<span class="ws-badge">şablon</span>` : `<button type="button" class="ws-del" data-del="${esc(b.id)}" title="Sil">×</button>`}</div>`;
    listEl.innerHTML = `<div class="ws-sec">Akışlar</div>${flows.length ? flows.map(row).join("") : `<div class="ws-empty">Henüz akış yok</div>`}`
      + `<div class="ws-sec">Notlar</div>${notes.length ? notes.map(row).join("") : `<div class="ws-empty">Henüz not yok</div>`}`;
  } catch (_) { listEl.innerHTML = `<div class="ws-empty">Sunucuya ulaşılamadı</div>`; }
}
$("#wsList").addEventListener("contextmenu", e => {
  const item = e.target.closest(".ws-item");
  if (!item) return;
  e.preventDefault();
  startWsRename(item.dataset.id);
});
$("#wsList").addEventListener("dblclick", e => {
  const item = e.target.closest(".ws-item");
  if (!item || e.target.closest("[data-del]")) return;
  startWsRename(item.dataset.id);
});
$("#wsList").addEventListener("click", async e => {
  if (e.target.closest(".ws-rename")) return;
  const delBtn = e.target.closest("[data-del]");
  if (delBtn) { e.stopPropagation(); wsPendingDel = delBtn.dataset.del; initBoards(); return; }
  if (e.target.closest("[data-delno]")) { wsPendingDel = null; initBoards(); return; }
  const okBtn = e.target.closest("[data-delok]");
  if (okBtn) {
    const id = okBtn.dataset.delok; wsPendingDel = null;
    if (id === BOARD) { clearTimeout(saveT); dirty = false; }
    await fetch(`/api/boards/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    if (id === BOARD) { location.search = "?b=pmc-uretim"; return; }
    initBoards(); toast("Silindi."); return;
  }
  const item = e.target.closest(".ws-item");
  if (item && item.dataset.id !== BOARD) location.search = "?b=" + encodeURIComponent(item.dataset.id);
});

/* ================= PLAYER ================= */
/* A player walks a scenario path (node ids) over the board's own edges. PMC's scenario rules come from the static diagram. */
const PLAYERS = {
  "pmc-uretim": {
    toggles: [["denetim", "Denetimli proje"], ["stok", "Malzeme stokta"], ["ozel", "Özel proses (kaplama / ısıl)"], ["tesviye", "Tesviye"], ["markalama", "Markalama"], ["araDis", "Ara dış proses"]],
    errors: [["yok", "Normal"], ["opRed", "Operasyonda red"], ["dpFark", "Dış proses adet farkı"]],
    init: { denetim: true, stok: false, ozel: true, tesviye: true, markalama: true, araDis: false, ops: 2, hata: "yok" },
    build(scn) {
      const p = [], add = (id, op) => p.push({ id, op });
      add("s01");
      if (scn.ozel) add("s02");
      add("s03"); add("d01");
      if (!scn.stok) { add("s04"); add("s06"); add("s07"); }
      add("s08"); add("s09"); add("s10");
      for (let i = 1; i <= scn.ops; i++) {
        add("s11a", i); add("s11b", i); add("s11c", i); add("s11d", i);
        if (scn.hata === "opRed" && i === scn.ops) { add("e1", i); add("e2"); add("s08", "yeni"); return p; }
        if (scn.araDis && i === 1) add("s11x");
      }
      add("s12");
      if (scn.tesviye) add("s13");
      if (scn.ozel && scn.markalama) add("s14");
      if (scn.ozel) {
        if (scn.denetim) add("g1");
        add("s15"); add("s16"); add("s17");
        if (scn.hata === "dpFark") { add("e3"); add("s16"); add("s17"); }
      }
      add("s18");
      if (scn.denetim) add("g2");
      add("s19"); add("s20");
      return p;
    },
    chain(path, idx, sample) {
      const v = {};
      let ie = 0;
      for (let i = 0; i <= idx && i < path.length; i++) {
        const id = path[i].id;
        if (id === "s08") { ie++; if (!v.gkk) v.gkk = "GKK-26-0097 · stok"; v.ie = ie === 1 ? sample.ie : "P00111-02 · yeni"; continue; }
        const n = N(id);
        ((n && n.detail && n.detail.prod) || []).forEach(k => { v[k] = sample[k]; });
      }
      return v;
    },
  },
  /* Comprehensive board: every KYS branch (material source, MRB dispositions, events, post-shipment). */
  "pmc-kapsamli": {
    toggles: [["denetim", "Denetimli proje"], ["denetim1", "Gönderim öncesi denetim"], ["stok", "Malzeme stokta"], ["musteriMali", "Müşteri malı"], ["ozel", "Özel proses"], ["ikiOzel", "2. özel proses"], ["tesviye", "Tesviye"], ["markalama", "Markalama"], ["araDis", "Ara dış proses"], ["fai", "FAI gerekli"], ["kismiSevk", "Kısmi sevkiyat"]],
    off: (k, s) => (["markalama", "ikiOzel", "denetim1"].includes(k) && !s.ozel) || (k === "denetim1" && !s.denetim) || (k === "stok" && s.musteriMali) || (k === "araDis" && s.ops < 2),
    errors: [["yok", "Normal akış"], ["sart", "Şart belirsiz → müşteriye soru"], ["siparis", "Sipariş değişikliği"], ["gkkRed", "GKK uygunsuz → iade"], ["sahte", "Şüpheli / sahte malzeme"], ["ayarRed", "Ayar onayında red"], ["tezgah", "Tezgah arızası"], ["revDegisim", "Üretimde revizyon değişikliği"], ["kalibrasyon", "Kalibrasyon dışı ölçüm aleti"], ["opRework", "Ara ölçüm uygunsuz → yeniden işleme"], ["opSapma", "Ara ölçüm uygunsuz → müşteri onaylı kullanım"], ["opHurda", "Ara ölçüm uygunsuz → hurda + eksik adet"], ["d1Red", "Denetim 1'de bulgu"], ["dpGecikme", "Dış proses firması gecikti"], ["dpOnarim", "DP-GKK: onarım için iade"], ["dpRed", "DP-GKK red → dış kaynaklı yeniden işleme"], ["faiRed", "FAI'de uygunsuz karakteristik"], ["sonRed", "Son kontrolde uygunsuz"], ["d2Red", "Müşteri denetiminde red"], ["iade", "Sevk sonrası iade"], ["geriCagirma", "Geri çağırma"]],
    init: { denetim: true, denetim1: false, stok: false, musteriMali: false, ozel: true, ikiOzel: false, tesviye: true, markalama: true, araDis: false, fai: true, kismiSevk: false, ops: 2, hata: "yok" },
    build(s) {
      const p = [], add = (id, op) => p.push({ id, op }), h = s.hata;
      const ozel = s.ozel, den = s.denetim, fai = s.fai || h === "faiRed";
      const kaynak = s.musteriMali ? "mm" : s.stok ? "stok" : "satin";
      const temin = () => { if (kaynak === "mm") add("b03"); else { add("b01"); add("b02"); } add("b04"); add("kg"); };
      const op = (i, tag) => { add("d01", tag || i); add("d02", tag || i); add("d03", tag || i); add("d04", tag || i); add("kd2", tag || i); };
      add("a01");
      if (h === "siparis") add("x5");
      add("ka");
      if (h === "sart") add("a02");
      add("a03");
      if (ozel) add("a04");
      add("kf");
      if (fai) add("a05");
      add("km");
      if (kaynak === "stok") add("b06");
      else {
        temin();
        if (h === "gkkRed") { add("hg"); temin(); }
        if (h === "sahte") { add("hs"); temin(); }
        add("b05");
      }
      add("c01"); add("c02"); add("c03"); add("c05");
      for (let i = 1; i <= s.ops; i++) {
        const first = i === 1, last = i === s.ops;
        add("d01", i); add("d02", i);
        if (h === "ayarRed" && first) { add("d01", i); add("d02", i); }
        add("d03", i);
        if (h === "tezgah" && first) { add("x3", i); add("d01", i); add("d02", i); add("d03", i); }
        if (h === "revDegisim" && first) { add("x1", i); add("c05", i); add("d01", i); add("d02", i); add("d03", i); }
        add("d04", i);
        if (h === "kalibrasyon" && first) { add("x2", i); add("d04", i); }
        add("kd2", i);
        if (last && h === "opRework") { add("n01", i); add("kn", i); add("n02", i); op(i, "yeniden işleme"); }
        if (last && h === "opSapma") { add("n01", i); add("kn", i); add("n03", i); add("n03e", i); }
        if (last && h === "opHurda") { add("n01", i); add("kn", i); add("n04", i); add("n06", i); add("km", "eksik adet"); add("b06", "eksik adet"); add("c01", "yeni"); return p; }
        add("ks", i);
        if (s.araDis && first && s.ops > 1) { add("f01", "ara dış proses"); add("f02", "ara dış proses"); add("f03", "ara dış proses"); add("kdp", "ara dış proses"); add("kx", "ara dış proses"); }
      }
      add("e01");
      if (s.tesviye) add("e02");
      if (ozel && s.markalama) add("e03");
      add("kop");
      if (ozel) {
        if (den && s.denetim1) {
          add("g1");
          if (h === "d1Red") { add("n01"); add("kn"); add("n02"); op(s.ops, "yeniden işleme"); add("ks", "yeniden işleme"); add("e01"); add("kop"); add("g1"); }
        }
        const dp = (tag, first) => {
          add("f01", tag); add("f02", tag);
          if (first && h === "dpGecikme") { add("xf", tag); add("f01", tag); add("f02", tag); }
          add("f03", tag); add("kdp", tag);
          if (first && h === "dpOnarim") { add("f02", "onarım"); add("f03", "onarım"); add("kdp", "onarım"); }
          if (first && h === "dpRed") { add("n01"); add("kn"); add("n05"); add("f01", "yeniden işleme"); add("f02", "yeniden işleme"); add("f03", "yeniden işleme"); add("kdp", "yeniden işleme"); }
          add("kx", tag);
        };
        dp("özel proses", true);
        if (s.ikiOzel) dp("2. özel proses", false);
      }
      if (fai) {
        add("g00");
        if (h === "faiRed") { add("n01"); add("kn"); add("n02"); add("g00", "partial FAI"); }
      }
      const final = (tag, err) => {
        add("g01", tag); add("kg1", tag);
        if (err && h === "sonRed") { add("n01"); add("kn"); add("n02"); add("g01", "tekrar kontrol"); add("kg1", "tekrar kontrol"); }
        add("g02", tag); add("kdn", tag);
        if (den) {
          add("g2", tag);
          if (err && h === "d2Red") { add("n01"); add("kn"); add("n02"); add("g01", "tekrar kontrol"); add("kg1", "tekrar kontrol"); add("g02", "tekrar kontrol"); add("kdn", "tekrar kontrol"); add("g2", "tekrar kontrol"); }
          add("g03", tag); add("g04", tag);
        } else add("g03", tag);
        add("g05", tag); add("ksv", tag);
      };
      final(undefined, true);
      if (s.kismiSevk) { add("c01", "kalan adet"); return p; }
      add("g06");
      if (h === "iade" || h === "geriCagirma") {
        add("r01"); add("r02"); add("kr");
        if (h === "geriCagirma") { add("r03"); add("n01"); add("n07"); return p; }
        add("n01"); add("kn"); add("n02");
        final("iade sonrası", false);
        add("g06", "yeniden sevk");
      }
      return p;
    },
    chain(path, idx, sample) {
      const v = {};
      let ie = 0;
      for (let i = 0; i <= idx && i < path.length; i++) {
        const id = path[i].id;
        if (id === "b06" && !v.gkk) v.gkk = sample.gkkStok;
        if (id === "c01") { ie++; v.ie = ie === 1 ? sample.ie : sample.ie2; continue; }
        const n = N(id);
        ((n && n.detail && n.detail.prod) || []).forEach(k => { v[k] = sample[k]; });
      }
      return v;
    },
  },
  /* MRP board: the new flow so far (project -> work order -> stock/purchase/GKK -> material issued -> operation start). */
  mrp: {
    noOps: true,
    back: true,
    dynamic: true,
    toggles: [],
    errors: [["yok", "Normal akış"]],
    init: { ops: 1, hata: "yok" },
    /* answers (stok, islahsiz) are undefined until the viewer picks; the path stops at the question */
    build(s) {
      const p = [], add = (id, op, say) => p.push({ id, op, say });
      ["m01", "m02", "m24"].forEach(id => add(id));
      add("m02", "forma dönüş", "Planlama kaliteye plan verirken iş emri formu da KYS'de açık duruyor. KYS'de form oluştuğu anda MRP'de iş emri otomatik açılır.");
      ["m03", "m11", "m04", "m05"].forEach(id => add(id));
      if (s.stok === undefined) return p;
      if (!s.stok) {
        ["m42", "m06", "m08", "m09", "m14", "m12", "m60"].forEach(id => add(id));
        if (s.gkk === undefined) return p;
        /* incoming inspection reject: goods go back to the supplier chosen at 08, the path ends there */
        if (!s.gkk) { add("m61"); return p; }
        add("m59"); add("m13");
      }
      add("m15");
      if (s.islahsiz === undefined) return p;
      if (s.islahsiz) {
        ["m25", "m26", "m23", "m37", "m38"].forEach(id => add(id));
        /* each return from the supplier is one round: DP-GKK, then accept or send back (max 3 rounds) */
        for (let r = 1; r <= 3; r++) {
          if (s["dpuygun" + r] === undefined) return p;
          if (!s["dpuygun" + r]) {
            add("m40"); add("m41");
            if (s["dpkabul" + r] === undefined) return p;
            if (!s["dpkabul" + r]) { add("m23"); add("m37"); add("m38"); if (r === 3) return p; continue; }
            add("m38");
          }
          break;
        }
        add("m39");
      }
      ["m07", "m10", "m16"].forEach(id => add(id));
      /* Op loop: start, ara ölçüm, kalite onayı, bitir, sıradaki operasyon var mı? (one extra pass is shown as Op 2) */
      const pass = op => {
        add("m27", op);
        /* each failed measurement: label, decision, then rework (back to the measurement) or scrap; max 3 rounds */
        let ok = false;
        for (let r = 1; r <= 3 && !ok; r++) {
          add("m29", op); add("m30", op);
          const k = "olcum" + op + (r > 1 ? "_" + r : "");
          if (s[k] === undefined) return false;
          let bad = !s[k];
          if (!bad) {
            /* customer interim audit after the operation (asked once per op; a rejected audit takes the same nonconformance path as a failed measurement) */
            add("m33", op); add("m34", op); add("m64", op);
            if (s["araist" + op] === undefined) return false;
            if (s["araist" + op]) {
              add("m65", op); add("m66", op);
              const ak = "araden" + op + "_" + r;
              if (s[ak] === undefined) return false;
              bad = !s[ak];
            }
            if (!bad) { ok = true; break; }
          }
          add("m31", op); add("m32", op); add("m43", op);
          const dk = "duzelt" + op + "_" + r;
          if (s[dk] === undefined) return false;
          if (!s[dk]) { add("m45", op); return false; }
          add("m44", op); add("m27", op); /* rework goes back to the machine, then the measurement again */
        }
        if (!ok) { add("m29", op); add("m30", op); add("m31", op); add("m32", op); add("m43", op); add("m45", op); add("m51", op); return false; }
        add("m35", op);
        return true;
      };
      for (let op = 1; ; op++) {
        if (!pass(op)) return p;
        const more = s["sonraki" + op];
        if (more === undefined) return p;
        if (!more || op >= 5) break;
        add("m50", op);
      }
      ["m36", "m46", "m49"].forEach(id => add(id));
      /* audited project (known from the project): customer audit 1 before the part leaves, audit 2 after final inspection + COC */
      if (s.denetimli === undefined) return p;
      /* customer audit rejected: same nonconformance path as inside (label, decision, then rework back to the machine or scrap + restart) */
      const redReview = () => {
        ["m31", "m32", "m43"].forEach(id => add(id, "son"));
        if (s.duzeltson_0 === undefined) return;
        if (s.duzeltson_0) { add("m44", "son"); add("m27", "son"); add("m29", "son"); add("m30", "son"); }
        else { add("m45", "son"); add("m51", "son"); }
      };
      /* after rework from a customer audit rejection: the measurement at m30 must pass, then the flow walks the remaining nodes to shipment */
      const reworkResume = () => {
        if (s.olcumson === undefined) return false;
        if (!s.olcumson) { add("m31", "son"); add("m32", "son"); add("m45", "son"); add("m51", "son"); return true; }
        ["m33", "m34", "m64", "m35"].forEach(id => add(id, "son"));
        ["m36", "m46", "m49", "m53", "m47", "m48", "m54", "m55", "m56", "m62", "m57", "m52"].forEach(id => add(id));
        return true;
      };
      if (s.denetimli) {
        add("m53");
        if (s.denetim1 === undefined) return p;
        if (!s.denetim1) {
          redReview();
          if (s.duzeltson_0) { if (!reworkResume()) return p; }
          return p;
        }
      }
      ["m47", "m48"].forEach(id => add(id));
      if (s.sonkontrol === undefined) return p;
      /* failure at final inspection: no rework question, straight to scrap, the whole process restarts */
      if (!s.sonkontrol) { ["m31", "m32", "m45", "m51"].forEach(id => add(id, "son")); return p; }
      add("m54");
      if (s.denetimli) {
        add("m55"); add("m56");
        if (s.denetim2 === undefined) return p;
        if (!s.denetim2) {
          redReview();
          if (s.duzeltson_0) { if (!reworkResume()) return p; }
          return p;
        }
      }
      /* COC is prepared after the audit (user decision 2026-12-05), then stamp and shipment */
      add("m62"); add("m57"); add("m52");
      return p;
    },
    pending(path, s) {
      const last = path[path.length - 1] && path[path.length - 1].id;
      if (last === "m05" && s.stok === undefined) return { key: "stok", q: "Hammadde stokta var mı?", yes: "Evet, stokta var", no: "Hayır, stokta yok" };
      if (last === "m60" && s.gkk === undefined) return { key: "gkk", q: "Giriş kalite kontrolü (GKK) uygun mu?", yes: "Evet, uygun", no: "Hayır, red: firmaya iade" };
      if (last === "m15" && s.islahsiz === undefined) return { key: "islahsiz", q: "Hammadde ıslahsız mı? (ısıl işlem gibi bir işlem gerekiyor mu)", yes: "Evet, ıslahsız: dış prosese gider", no: "Hayır, doğrudan tezgaha" };
      const rnd = path.filter(x => x.id === "m37").length;
      if (last === "m38" && rnd <= 3 && s["dpuygun" + rnd] === undefined) return { key: "dpuygun" + rnd, q: `Dönüş ${rnd}: dış proses GKK uygun mu, adetler tam mı?`, yes: "Evet, hepsi uygun", no: "Hayır, uygunsuz parça var (örn. 5 gitti, 4 uygun)" };
      if (last === "m41" && s["dpkabul" + rnd] === undefined) return { key: "dpkabul" + rnd, q: `Dönüş ${rnd}: Kalite kararı`, yes: "Sağlam parçalar / şartlı kabul", no: "Onarım için iade / iade: firmaya geri" };
      const op = path[path.length - 1] && path[path.length - 1].op;
      const mr = path.filter(x => x.id === "m30" && x.op === op).length;
      const ok = "olcum" + op + (mr > 1 ? "_" + mr : "");
      if (last === "m30" && s[ok] === undefined) return { key: ok, q: op === "son" ? "Yeniden işleme sonrası ölçüm uygun mu?" : `Op ${op}: ara ölçüm uygun mu?` + (mr > 1 ? ` (yeniden işleme sonrası ${mr}. ölçüm)` : ""), yes: "Evet, uygun", no: "Hayır, uygunsuz" };
      if (last === "m64" && s["araist" + op] === undefined) return { key: "araist" + op, q: `Op ${op} bitti. Müşteri ara denetim istiyor mu? (portaldan çağrılır)`, yes: "Evet, ara denetim istendi", no: "Hayır, istemiyor" };
      if (last === "m66" && s["araden" + op + "_" + mr] === undefined) return { key: "araden" + op + "_" + mr, q: `Op ${op}: müşteri ara denetimi uygun mu?`, yes: "Evet, denetçi kabul etti", no: "Hayır, denetçi reddetti" };
      if (last === "m53" && s.denetim1 === undefined) return { key: "denetim1", q: "Müşteri denetimi 1 (dışarı göndermeden önce) uygun mu?", yes: "Evet, denetçi kabul etti", no: "Hayır, denetçi reddetti" };
      if (last === "m43" && s["duzelt" + op + "_" + mr] === undefined) return { key: "duzelt" + op + "_" + mr, q: `${op === "son" ? "Parça" : "Op " + op + ": parça"} düzeltilebilir mi? (Kalite karar verir, Kalite Müdürü onaylar)`, yes: "Evet, düzeltilebilir: yeniden işlenir", no: "Hayır, hurdaya ayrılır" };
      if (last === "m49" && s.denetimli === undefined) return { key: "denetimli", q: "Proje denetimli mi? (bilgi projeden gelir)", yes: "Evet, denetimli (ör. Roketsan)", no: "Hayır, denetimsiz" };
      if (last === "m56" && s.denetim2 === undefined) return { key: "denetim2", q: "Müşteri denetimi uygun mu?", yes: "Evet, denetçi kabul etti", no: "Hayır, denetçi reddetti" };
      if (last === "m48" && s.sonkontrol === undefined) return { key: "sonkontrol", q: "Son kontrol (%100 CMM) uygun mu?", yes: "Evet, uygun", no: "Hayır, uygunsuz" };
      if (last === "m35" && s["sonraki" + op] === undefined) return { key: "sonraki" + op, q: `Op ${op} bitti. Planda sıradaki operasyon var mı?`, yes: `Evet, Op ${op + 1} var`, no: "Hayır, son operasyon" };
      return null;
    },
    answers(s) {
      const a = [];
      for (let r = 1; r <= 3; r++) {
        if (s["dpuygun" + r] !== undefined) a.push(`Dönüş ${r} DP-GKK uygun: ` + (s["dpuygun" + r] ? "Evet" : "Hayır"));
        if (s["dpkabul" + r] !== undefined) a.push(`Dönüş ${r} karar: ` + (s["dpkabul" + r] ? "Sağlam parçalar kabul" : "Firmaya iade"));
      }
      for (let op = 1; op <= 5; op++) {
        for (let r = 1; r <= 3; r++) {
          const k = "olcum" + op + (r > 1 ? "_" + r : "");
          if (s[k] !== undefined) a.push(`Op ${op} ara ölçüm${r > 1 ? " (" + r + ". ölçüm)" : ""} uygun: ` + (s[k] ? "Evet" : "Hayır"));
          if (s["duzelt" + op + "_" + r] !== undefined) a.push(`Op ${op} parça düzeltilebilir: ` + (s["duzelt" + op + "_" + r] ? "Evet, yeniden işleme" : "Hayır, hurda"));
        }
        if (s["araist" + op] !== undefined) a.push(`Op ${op} sonrası müşteri ara denetimi istiyor: ` + (s["araist" + op] ? "Evet" : "Hayır"));
        for (let r = 1; r <= 3; r++) if (s["araden" + op + "_" + r] !== undefined) a.push(`Op ${op} ara denetim uygun (${r}. tur): ` + (s["araden" + op + "_" + r] ? "Evet" : "Hayır"));
        if (s["sonraki" + op] !== undefined) a.push(`Op ${op} sonrası operasyon var: ` + (s["sonraki" + op] ? "Evet" : "Hayır"));
      }
      if (s.denetimli !== undefined) a.push("Proje denetimli: " + (s.denetimli ? "Evet" : "Hayır"));
      if (s.sonkontrol !== undefined) a.push("Son kontrol uygun: " + (s.sonkontrol ? "Evet" : "Hayır"));
      if (s.denetim1 !== undefined) a.push("Müşteri denetimi 1 uygun: " + (s.denetim1 ? "Evet" : "Hayır"));
      if (s.denetim2 !== undefined) a.push("Müşteri denetimi uygun: " + (s.denetim2 ? "Evet" : "Hayır"));
      if (s.duzeltson_0 !== undefined) a.push("Denetim reddi sonrası düzeltilebilir: " + (s.duzeltson_0 ? "Evet, yeniden işleme" : "Hayır, hurda"));
      if (s.olcumson !== undefined) a.push("Yeniden işleme sonrası ölçüm uygun: " + (s.olcumson ? "Evet" : "Hayır"));
      if (s.stok !== undefined) a.push("Stokta var mı: " + (s.stok ? "Evet" : "Hayır"));
      if (s.gkk !== undefined) a.push("GKK uygun: " + (s.gkk ? "Evet" : "Hayır, firmaya iade"));
      if (s.islahsiz !== undefined) a.push("Islahsız mı: " + (s.islahsiz ? "Evet" : "Hayır"));
      return a;
    },
    reset(s) { delete s.stok; delete s.gkk; delete s.islahsiz; delete s.sonkontrol; delete s.denetimli; delete s.denetim2; delete s.denetim1; delete s.duzeltson_0; delete s.olcumson; for (let r = 1; r <= 3; r++) { delete s["dpuygun" + r]; delete s["dpkabul" + r]; } for (let op = 1; op <= 5; op++) { delete s["olcum" + op]; delete s["sonraki" + op]; for (let r = 1; r <= 3; r++) { delete s["olcum" + op + "_" + r]; delete s["duzelt" + op + "_" + r]; delete s["araden" + op + "_" + r]; } delete s["araist" + op]; } },
    chain(path, idx, sample) {
      const v = {};
      for (let i = 0; i <= idx && i < path.length; i++) {
        const id = path[i].id;
        if (id === "m02") v.ie = sample.ie;
        if (id === "m06") v.talep = sample.talep;
        if (id === "m12") v.gkk = sample.gkk;
        if (id === "m15" && !v.gkk) v.gkk = sample.gkkStok;
        if (id === "m07") v.teslim = sample.teslim;
      }
      return v;
    },
  },
};
const pl = { on: false, def: null, scn: null, path: [], idx: 0, playing: false, speed: 1, run: 0, prevChain: {} };
const ICON = {
  home: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 5v14M19 5 9 12l10 7z"/></svg>`,
  prev: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m15 18-6-6 6-6"/></svg>`,
  next: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 18 6-6-6-6"/></svg>`,
  play: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4v16l13-8z"/></svg>`,
  pause: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>`,
};
const opLabel = () => { const c = pl.path[pl.idx]; return !c ? "" : c.op === "yeni" ? "yeni iş emri" : typeof c.op === "number" ? "Op " + c.op : c.op || ""; };
/* a step may walk an edge backwards when the board's player allows it (def.back), so the token always follows a drawn line */
const edgeFor = (a, b) => doc.edges.find(e => e.from === a && e.to === b) || (pl.def && pl.def.back ? doc.edges.find(e => e.from === b && e.to === a) : undefined);
const edgePathEl = id => document.querySelector(`#edges g[data-id="${id}"] path.ln`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
function togglePlayer() {
  if (!pl.def) return;
  pl.on = !pl.on;
  if (pl.on) rebuildPath(); else pause();
  $("#player").hidden = !pl.on;
  $("#plSub").hidden = !pl.on;
  cv.classList.toggle("playing", pl.on);
  const pb = $("#playB");
  pb.setAttribute("aria-pressed", String(pl.on));
  pb.innerHTML = pl.on ? `■ Normal görünüm<kbd>O</kbd>` : `▶ Oynat<kbd>O</kbd>`;
  renderPlayerBar(); paintPlayer(); renderInspector();
}
function rebuildPath() {
  const old = pl.path[pl.idx], cur = old && old.id;
  pl.path = pl.def.build(pl.scn).filter(s => N(s.id));
  /* a node can repeat (Op loop): prefer the same position, then the same id + op, before the first match */
  const same = s => s && s.id === cur && s.op === old.op;
  const k = same(pl.path[pl.idx]) ? pl.idx : pl.path.findIndex(same) >= 0 ? pl.path.findIndex(same) : pl.path.findIndex(s => s.id === cur);
  pl.idx = k >= 0 ? k : 0;
}
function paintPlayer() {
  const on = pl.on, cur = on && pl.path[pl.idx] ? pl.path[pl.idx].id : null;
  const onIds = new Set(pl.path.map(s => s.id)), visited = new Set(pl.path.slice(0, pl.idx).map(s => s.id));
  document.querySelectorAll("#nodes .nd").forEach(el => {
    const id = el.dataset.id;
    el.classList.toggle("off", on && !onIds.has(id));
    el.classList.toggle("visited", on && visited.has(id) && id !== cur);
    el.classList.toggle("current", on && id === cur);
  });
  const onE = new Set(), doneE = new Set();
  if (on) for (let i = 0; i < pl.path.length - 1; i++) { const e = edgeFor(pl.path[i].id, pl.path[i + 1].id); if (e) { onE.add(e.id); if (i < pl.idx) doneE.add(e.id); } }
  const E = new Map(doc.edges.map(e => [e.id, e]));
  document.querySelectorAll("#edges g[data-id]").forEach(g => {
    const id = g.dataset.id, ln = g.querySelector(".ln"), e = E.get(id);
    g.classList.toggle("poff", on && !onE.has(id) && !sel.has("e:" + id));
    g.classList.toggle("pdone", on && doneE.has(id));
    if (ln && e) ln.setAttribute("marker-end", `url(#ah-${on && doneE.has(id) || sel.has("e:" + id) ? "sel" : kindOf(e).id})`);
  });
  document.querySelectorAll("#labels .elbl").forEach(l => l.classList.toggle("poff", on && !onE.has(l.dataset.id)));
  placeToken(on ? tokenRest() : null);
}
function tokenRest() {
  const c = pl.path[pl.idx];
  if (!c) return null;
  if (pl.idx > 0) { const e = edgeFor(pl.path[pl.idx - 1].id, c.id), p = e && edgePathEl(e.id); if (p) return p.getPointAtLength(e.to === c.id ? p.getTotalLength() : 0); }
  const n = N(c.id);
  return n ? anc(n, "l") : null;
}
function placeToken(pt) {
  for (const s of ["#tk", "#tkRing"]) { const c = $(s); c.style.display = pt ? "" : "none"; if (pt) { c.setAttribute("cx", pt.x); c.setAttribute("cy", pt.y); } }
  const tag = $("#tkTag"), op = opLabel();
  tag.hidden = !pt || !op;
  if (pt) { tag.textContent = op; tag.style.left = pt.x + "px"; tag.style.top = pt.y + "px"; }
}
function animateEdge(a, b, dur, my) {
  const e = edgeFor(a, b), el = e && edgePathEl(e.id);
  if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
  const len = el.getTotalLength(), back = e.from !== a;
  return new Promise(res => {
    const t0 = performance.now();
    const tick = now => {
      if (my !== pl.run) return res();
      const t = Math.min(1, (now - t0) / dur), k = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      placeToken(el.getPointAtLength(len * (back ? 1 - k : k)));
      if (t < 1) requestAnimationFrame(tick); else res();
    };
    requestAnimationFrame(tick);
  });
}
function showCurrent() {
  const c = pl.path[pl.idx];
  if (!c) return;
  sel = new Set(["n:" + c.id]);
  refreshSel();
  const n = N(c.id);
  if (n) follow(n);
  renderPlayerBar();
}
async function play() {
  if (!pl.path.length) return;
  if (pl.idx >= pl.path.length - 1) { pl.idx = 0; pl.prevChain = {}; showCurrent(); await sleep(250); }
  pl.playing = true;
  const my = ++pl.run;
  renderPlayerBar();
  while (pl.playing && my === pl.run && pl.idx < pl.path.length - 1) {
    const a = pl.path[pl.idx].id, b = pl.path[pl.idx + 1].id, nb = N(b);
    if (nb) follow(nb);
    await animateEdge(a, b, 720 / pl.speed, my);
    if (my !== pl.run) return;
    pl.idx++;
    showCurrent();
    await sleep(520 / pl.speed);
  }
  if (my === pl.run) { pl.playing = false; renderPlayerBar(); }
}
function pause() { pl.playing = false; pl.run++; renderPlayerBar(); if (pl.on) placeToken(tokenRest()); }
function stepTo(i) { if (i < 0 || i >= pl.path.length) return; pause(); pl.idx = i; showCurrent(); }
function jumpTo(id) {
  const f = pl.path.findIndex((s, i) => s.id === id && i >= pl.idx), any = f >= 0 ? f : pl.path.findIndex(s => s.id === id);
  if (any < 0 || any === pl.idx) return;
  pause(); pl.idx = any; renderPlayerBar(); paintPlayer(); renderInspector();
}
/* dynamic boards ask a yes / no question in a modal when the path reaches a branch the viewer has not chosen yet */
function answerQuestion(yes) {
  const pq = pl.def && pl.def.pending ? pl.def.pending(pl.path, pl.scn) : null;
  if (!pq) return;
  pl.scn[pq.key] = yes;
  rebuildPath(); pl.prevChain = {};
  showQuestion(null);
  play();
}
function showQuestion(q) {
  let m = $("#plModal");
  if (!q) { if (m) m.hidden = true; return; }
  if (!m) {
    m = document.createElement("div");
    m.id = "plModal"; m.className = "pl-modal";
    m.addEventListener("click", e => { const b = e.target.closest("button[data-ans]"); if (b) answerQuestion(b.dataset.ans === "yes"); });
    document.body.appendChild(m);
  }
  m.hidden = false;
  m.innerHTML = `<div class="pl-box" role="dialog" aria-modal="true" aria-label="Soru"><div class="pl-q">${esc(q.q)}</div><div class="pl-btns"><button type="button" class="pbtn" data-ans="yes">${esc(q.yes)}</button><button type="button" class="pbtn" data-ans="no">${esc(q.no)}</button></div></div>`;
  const first = m.querySelector("button");
  if (first) first.focus();
}
function renderPlayerBar() {
  if (!pl.on) { showQuestion(null); return; }
  const d = pl.def, s = pl.scn, n = pl.path.length, op = opLabel();
  const q = d.dynamic && pl.idx >= n - 1 && !pl.playing ? d.pending(pl.path, s) : null;
  if (d.dynamic) showQuestion(q);
  const dyn = d.dynamic ? `<span class="rl">Seçimler</span>${d.answers(s).map(t => `<span class="chip-tg" aria-pressed="true">${esc(t)}</span>`).join("") || `<span class="muted">Sorular akış ilerledikçe sorulur; başa sarınca seçimler silinir.</span>`}` : "";
  $("#plScn").innerHTML = d.dynamic ? dyn : `<span class="rl">Senaryo</span>${d.toggles.map(([k, l]) => `<button type="button" class="chip-tg" data-tg="${k}" aria-pressed="${!!s[k]}"${(d.off ? d.off(k, s) : k === "markalama" && !s.ozel) ? " disabled" : ""}>${l}</button>`).join("")}
    ${d.noOps ? "" : `<span class="stepper" title="Operasyon sayısı (iş emrinde 1–5)"><button type="button" data-ops="-1" aria-label="Operasyon azalt">−</button><b>${s.ops}</b><button type="button" data-ops="1" aria-label="Operasyon artır">+</button></span><span class="muted">operasyon</span>
    <span class="rl gap">Hata yolu</span>`}${d.noOps ? "" : d.errors.length > 4
      ? `<select class="plsel" data-errsel aria-label="Hata yolu">${d.errors.map(([v, l]) => `<option value="${v}"${s.hata === v ? " selected" : ""}>${l}</option>`).join("")}</select>`
      : `<span class="seg">${d.errors.map(([v, l]) => `<button type="button" data-err="${v}" aria-pressed="${s.hata === v}"${v !== "yok" ? ' data-tone="err"' : ""}>${l}</button>`).join("")}</span>`}`;
  $("#plCtl").innerHTML = `<span class="rl">Oynat</span>
    <button class="ib" type="button" data-pc="home" title="Başa sar (Home)">${ICON.home}</button>
    <button class="ib" type="button" data-pc="prev" title="Önceki adım (←)"${pl.idx === 0 ? " disabled" : ""}>${ICON.prev}</button>
    <button class="pbtn" type="button" data-pc="play" title="Oynat / duraklat (boşluk)">${pl.playing ? ICON.pause + "Duraklat" : ICON.play + (pl.idx >= n - 1 ? "Yeniden oynat" : "Oynat")}</button>
    <button class="ib" type="button" data-pc="next" title="Sonraki adım (→)"${pl.idx >= n - 1 ? " disabled" : ""}>${ICON.next}</button>
    <span class="seg">${[.25, .5, 1].map(v => `<button type="button" data-sp="${v}" aria-pressed="${pl.speed === v}">${v}×</button>`).join("")}</span>`;
  $("#plProg").textContent = `${String(pl.idx + 1).padStart(2, "0")} / ${String(n).padStart(2, "0")}${op ? " · " + op : ""}`;
  const sub = $("#plSub"), curStep = pl.path[pl.idx], nd = curStep && N(curStep.id);
  if (nd) {
    const desc = curStep.say ? curStep.say : (nd.detail && nd.detail.say) ? nd.detail.say : (nd.detail && nd.detail.desc && nd.detail.desc[0]) ? nd.detail.desc[0].replace(/<[^>]+>/g, "") : (nd.detail && nd.detail.who) || nd.sub || "";
    sub.hidden = false;
    sub.innerHTML = `<div class="sub-hd"><span class="sub-num">${String(pl.idx + 1).padStart(2, "0")} / ${String(n).padStart(2, "0")}${op ? " · " + esc(op) : ""}</span><span>${esc(nd.title || "Adım")}</span></div>${desc ? `<div class="sub-tx">${esc(desc)}</div>` : ""}`;
  } else sub.hidden = true;
  const chain = (doc.player && doc.player.chain) || [];
  const v = d.chain(pl.path, pl.idx, (doc.player && doc.player.sample) || {});
  $("#plChain").innerHTML = chain.length ? `<span class="rl">Numaralar</span>` + chain.map(c => `<div class="link${v[c.k] ? " filled" : ""}${v[c.k] && pl.prevChain[c.k] !== v[c.k] ? " flash" : ""}"><div class="k">${esc(c.label)}</div><div class="v">${esc(v[c.k] || "—")}</div></div>`).join("") : "";
  pl.prevChain = v;
}
$("#player").addEventListener("click", e => {
  const b = e.target.closest("button");
  if (!b || b.disabled) return;
  const s = pl.scn;
  if (b.dataset.tg) { s[b.dataset.tg] = !s[b.dataset.tg]; scenarioChanged(); }
  else if (b.dataset.ops) { s.ops = Math.max(1, Math.min(5, s.ops + Number(b.dataset.ops))); scenarioChanged(); }
  else if (b.dataset.err) { s.hata = b.dataset.err; scenarioChanged(); }
  else if (b.dataset.sp) { pl.speed = Number(b.dataset.sp); renderPlayerBar(); }
  else if (b.dataset.pc === "play") { if (pl.playing) pause(); else play(); }
  else if (b.dataset.pc === "prev") stepTo(pl.idx - 1);
  else if (b.dataset.pc === "next") stepTo(pl.idx + 1);
  else if (b.dataset.pc === "home") { if (pl.def.reset) { pause(); pl.def.reset(s); rebuildPath(); } pl.prevChain = {}; stepTo(0); }
});
$("#player").addEventListener("change", e => {
  if (e.target.matches("[data-errsel]")) { pl.scn.hata = e.target.value; scenarioChanged(); }
});
function scenarioChanged() { pause(); rebuildPath(); pl.prevChain = {}; showCurrent(); }
$("#playB").onclick = togglePlayer;

/* ================= INIT ================= */
let loadFailed = false;
function setupBoard() {
  document.title = "Flowboard";
  pl.def = doc.player ? PLAYERS[doc.player.kind] || null : null;
  if (pl.def && !pl.scn) pl.scn = { ...pl.def.init };
  if (!pl.def && pl.on) togglePlayer();
  $("#playB").hidden = !pl.def;
}
/* ================= AUTH & SETTINGS ================= */
let me = null;
async function initAuth() {
  try {
    const r = await fetch("/api/auth/me");
    if (r.status === 401) { location.replace("/login"); return false; }
    if (!r.ok) return true;
    const d = await r.json();
    me = d.user;
    $("#meName").textContent = me.username;
    $("#meRole").textContent = me.role === "admin" ? "admin" : "";
    $("#setB").hidden = me.role !== "admin";
    return true;
  } catch (_) { return true; }
}
$("#logoutB").onclick = async () => {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
  location.replace("/login");
};
async function loadUsers() {
  const ul = $("#uList");
  try {
    const r = await fetch("/api/users");
    if (!r.ok) { ul.innerHTML = `<div class="ws-empty">Yetkisiz</div>`; return; }
    const list = await r.json();
    ul.innerHTML = list.map(u => `<div class="u-row"><span class="u-name">${esc(u.username)}</span>
      <span class="u-tag${u.role === "admin" ? " adm" : ""}">${esc(u.role)}</span>
      ${me && u.id === me.id ? "" : `<button type="button" class="x" data-udel="${esc(u.id)}" title="Kullanıcıyı sil">×</button>`}</div>`).join("");
  } catch (_) { ul.innerHTML = `<div class="ws-empty">Yüklenemedi</div>`; }
}
$("#setB").onclick = () => { $("#setModal").hidden = false; $("#uErr").hidden = true; loadUsers(); };
$("#setClose").onclick = () => { $("#setModal").hidden = true; };
$("#setModal").addEventListener("click", e => { if (e.target === $("#setModal")) $("#setModal").hidden = true; });
$("#uForm").onsubmit = async e => {
  e.preventDefault();
  const err = $("#uErr"); err.hidden = true;
  try {
    const r = await fetch("/api/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: $("#nuName").value.trim(), password: $("#nuPass").value, role: $("#nuRole").value }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { err.textContent = d.error || "Oluşturulamadı."; err.hidden = false; return; }
    $("#nuName").value = ""; $("#nuPass").value = "";
    loadUsers(); toast("Kullanıcı oluşturuldu.");
  } catch (_) { err.textContent = "Sunucuya ulaşılamadı."; err.hidden = false; }
};
$("#uList").addEventListener("click", async e => {
  const b = e.target.closest("[data-udel]"); if (!b) return;
  const r = await fetch(`/api/users/${encodeURIComponent(b.dataset.udel)}`, { method: "DELETE" }).catch(() => null);
  if (r && r.ok) { loadUsers(); toast("Kullanıcı silindi."); }
});

(async function init() {
  let t = "dark";
  try {
    t = localStorage.getItem(KEY + "-theme") || "dark";
    I.hidden = true;
    $("#ws").hidden = localStorage.getItem(KEY + "-ws") === "0";
    legendOpen = localStorage.getItem(KEY + "-legend") === "1";
    viewLocked = localStorage.getItem(KEY + "-lock") === "1";
  } catch (_) { /* ignore */ }
  setTheme(t);
  if (!(await initAuth())) return;
  setTool("select"); syncPen();
  const qp = new URLSearchParams(location.search);
  const nt = qp.get("t"), nk = qp.get("k");
  let isNew = false;
  try { doc = await load(); }
  catch (_) { loadFailed = true; doc = blankBoard(BOARD, nk === "note" ? "note" : "flow"); setSaved("SUNUCUYA ULAŞILAMADI — değişiklikler kaydedilmez", true); }
  if (!Array.isArray(doc.images)) doc.images = [];
  if (nt && !doc.nodes.length && doc.title === BOARD) { doc.title = nt; if (nk === "note") doc.kind = "note"; isNew = true; }
  setupBoard();
  renderAll();
  if (isNew && !loadFailed) save();
  let v = null;
  try { v = JSON.parse(localStorage.getItem(VIEW_KEY)); } catch (_) { /* ignore */ }
  if (v && isFinite(v.k) && isFinite(v.x) && isFinite(v.y) && v.k >= 0.4) { view = v; clampView(); applyView(); } else home();
  initBoards();
})();
