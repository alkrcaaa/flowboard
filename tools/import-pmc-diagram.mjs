// Builds seeds/pmc-uretim.json from the static PMC flow diagram (LANES / STEPS / edges / number chain).
// Usage: node tools/import-pmc-diagram.mjs public/pmc-diagram.html seeds/pmc-uretim.json
import fs from "fs";
import vm from "vm";

const [, , oldPath, outPath] = process.argv;
const html = fs.readFileSync(oldPath, "utf8");
const a = html.indexOf("/* ================= DATA ================= */");
const b = html.indexOf("/* ================= GEOMETRY ================= */");
if (a < 0 || b < 0) throw new Error("data markers not found");
const code = html.slice(a, b) + "\n;({ LANES, STEPS, EDGE_LABELS, ALL_EDGES, BASE_EDGES, LI, S, CHAIN, SAMPLE })";
const D = vm.runInContext(code, vm.createContext({ matchMedia: () => ({ matches: false }) }));

const COLW = 200, LANEH = 140;
const typeOf = s => s.kind === "error" ? "hata" : s.kind === "decision" ? "karar" : s.kind === "external" ? "dis" : s.cond ? "kosullu" : "adim";
const nodes = D.STEPS.map(s => {
  const dia = s.kind === "decision", w = dia ? 170 : 150, h = dia ? 90 : 64;
  return {
    id: s.id, x: s.c * COLW + (COLW - w) / 2, y: D.LI[s.l] * LANEH + (LANEH - h) / 2, w, h,
    title: s.t, sub: s.s || "", seal: s.seal, type: typeOf(s), marks: s.warn ? ["teyit"] : [], note: "",
    detail: { who: s.who || "", cond: s.cond || "", desc: s.desc || [], forms: s.forms || [], quote: s.quote || "", kys: s.kys || "", warn: s.warn || "", prod: s.prod || [], use: s.use || [] },
  };
});
// Port sides that reproduce the static diagram's hand-tuned routes.
const SPECIAL = { "s11d>s11a": ["b", "b"], "s11x>s11a": ["l", "b"], "e2>s08": ["l", "b"], "e1>e2": ["l", "r"], "s11d>s11x": ["b", "r"], "e3>s16": ["b", "r"] };
const isErr = (x, y) => D.S[x].kind === "error" || D.S[y].kind === "error";
const edges = D.ALL_EDGES.map((k, i) => {
  const [f, t] = k.split(">"), A = D.S[f], B = D.S[t];
  let sides = SPECIAL[k];
  if (!sides) sides = B.c < A.c ? ["b", "b"] : B.c === A.c ? (D.LI[B.l] > D.LI[A.l] ? ["b", "t"] : ["t", "b"]) : ["r", "l"];
  return { id: "e" + i, from: f, to: t, fs: sides[0], ts: sides[1], label: D.EDGE_LABELS[k] || "",
    kind: isErr(f, t) ? "hata" : D.BASE_EDGES.has(k) ? "akis" : "kosul" };
});

const seed = {
  v: 1, title: "PMC üretim akışı", showLanes: true, showLegend: true, view: null,
  player: { kind: "pmc-uretim", chain: D.CHAIN, sample: D.SAMPLE },
  links: [{ label: "Formlar · sorular", href: "pmc-diagram.html" }],
  lanes: D.LANES.map((l, i) => ({ id: l.id, name: l.name, who: l.who, ext: !!l.ext, y: i * LANEH, h: LANEH })),
  types: [
    { id: "adim", name: "Adım", shape: "round", color: "#94a3b8", dash: false },
    { id: "kosullu", name: "Koşullu adım", shape: "round", color: "#94a3b8", dash: true },
    { id: "karar", name: "Karar", shape: "diamond", color: "#818cf8", dash: false },
    { id: "dis", name: "Dış taraf / denetim", shape: "hex", color: "#38bdf8", dash: true },
    { id: "hata", name: "Hata / uygunsuzluk", shape: "round", color: "#f43f5e", dash: false },
    { id: "belge", name: "Belge / form", shape: "doc", color: "#10b981", dash: false },
  ],
  edgeKinds: [
    { id: "akis", name: "Akış", color: "#94a3b8", dash: false },
    { id: "kosul", name: "Koşullu geçiş", color: "#94a3b8", dash: true },
    { id: "hata", name: "Hata yolu", color: "#f43f5e", dash: false },
    { id: "belge", name: "Belge / numara bağı", color: "#38bdf8", dash: true },
  ],
  marks: [
    { id: "teyit", label: "TEYİT", name: "Sahada teyit edilecek", color: "#f59e0b" },
    { id: "ok", label: "✓", name: "Teyit edildi", color: "#10b981" },
    { id: "soru", label: "?", name: "Soru var", color: "#38bdf8" },
    { id: "sorun", label: "!", name: "Sorun / risk", color: "#f43f5e" },
    { id: "onemli", label: "★", name: "Önemli", color: "#fba23f" },
  ],
  nodes, edges,
  notes: [
    { id: "o1", x: 0, y: -190, w: 360, h: 150, color: "#fde68a",
      text: "Çalışma tahtası\n• Boş alanı ya da orta tuşla sürükle: kaydır · Ctrl+tekerlek: yakınlaş · F: tam ekran\n• B: sürükleyerek kutu çiz · kenardaki noktadan ok çek (notlardan da)\n• O: akışı oynat · sağ panelde saha / KYS / teyit renkli\n• Not şeridindeki iğne: notu sabitle\nBu notu silebilirsin (seç, Delete)." },
    { id: "o2", x: 2010, y: 160, w: 300, h: 96, color: "#93c5fd",
      text: "10 → 13 her operasyon için tekrarlanır (iş emrinde Op 1–5 + tesviye). Ara dış proses gerekirse operasyonlar arasında." },
  ],
  strokes: [],
};

fs.writeFileSync(outPath, JSON.stringify(seed, null, 1) + "\n");
console.log(`ok: ${nodes.length} nodes, ${edges.length} edges -> ${outPath}`);
