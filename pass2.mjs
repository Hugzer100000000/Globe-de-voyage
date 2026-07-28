import { readFileSync, existsSync } from "node:fs";
import { geoContains, geoOrthographic, geoPath } from "d3-geo";
import * as topojson from "topojson-client";

let fail = 0;
const T = (l, c, x = "") => { if (!c) fail++; console.log(`  ${c ? "ok " : "KO "} ${l}${x ? "  → " + x : ""}`); };

const blob = (txt, key) => {
  const re = new RegExp(`^\\s*window\\.__${key}__\\s*=\\s*`);
  const line = txt.split("\n").find((l) => re.test(l));
  if (!line) throw new Error("blob introuvable : " + key);
  return line.replace(re, "").replace(/;\s*$/, "");
};

const ORIG = readFileSync("original.html", "utf8");
const BUILT = readFileSync("index.html", "utf8");

/* ---------- 1. le jeu de donnees ne doit pas avoir bouge d'un octet ---------- */
const dOrig = blob(ORIG, "DATA"), dBuilt = blob(BUILT, "DATA");
T("__DATA__ identique à l'octet près", dOrig === dBuilt,
  dOrig === dBuilt ? "101 pays intacts" : `${dOrig.length} vs ${dBuilt.length} octets`);

const DATA = JSON.parse(dOrig);
T("101 pays", Object.keys(DATA).length === 101, Object.keys(DATA).length);

/* ---------- 2. le modele de prix ne doit pas avoir bouge ---------- */
const code = (t) => t.split("\n").filter((l) => !/window\.__(WORLD|DATA)__\s*=/.test(l)).join("\n");
for (const [label, motif] of [
  ["coefficient de base 34", /34\*Math\.pow\(km\/100,0\.72\)/],
  ["exposant de distance 0,72", /Math\.pow\(km\/100,0\.72\)/],
  ["plancher de prix 45 €", /Math\.max\(45,/],
]) {
  T("modèle de prix — " + label, motif.test(code(ORIG)) && motif.test(code(BUILT)));
}

/* ---------- 3. non-regression geometrique ---------- */
const wOrig = JSON.parse(blob(ORIG, "WORLD")), wBuilt = JSON.parse(blob(BUILT, "WORLD"));
const feats = (w) => topojson.feature(w, w.objects.countries).features.filter((f) => f.properties?.name);
const fOrig = feats(wOrig), fBuilt = feats(wBuilt);

T("même nombre de pays dans la géométrie", fOrig.length === fBuilt.length,
  `${fOrig.length} → ${fBuilt.length}`);

const noms = new Set(fBuilt.map((f) => f.properties.name));
const perdus = Object.keys(DATA).filter((n) => !noms.has(n));
T("les 101 pays restent mappés", perdus.length === 0, perdus.join(", ") || "aucun orphelin");

// anneaux degeneres : la cause du bug de collision, doit rester a zero
let degen = 0, ouverts = 0;
for (const f of fBuilt) {
  const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
  for (const p of polys) for (const r of p) {
    if (new Set(r.map((q) => q.join(","))).size < 3) degen++;
    const a = r[0], b = r[r.length - 1];
    if (a[0] !== b[0] || a[1] !== b[1]) ouverts++;
  }
}
T("aucun anneau dégénéré", degen === 0, degen);
T("aucun anneau ouvert", ouverts === 0, ouverts);

// audit de collision : doit egaler la reference, pas seulement "etre bon"
const audit = (F) => {
  let faux = 0, rates = 0;
  for (const [nom, d] of Object.entries(DATA)) {
    const dedans = F.filter((f) => geoContains(f, [d.lon, d.lat])).map((f) => f.properties.name);
    if (!dedans.includes(nom)) rates++;
    faux += dedans.filter((x) => x !== nom).length;
  }
  return { faux, rates };
};
const aO = audit(fOrig), aB = audit(fBuilt);
T("faux positifs de collision : pas de régression", aB.faux <= aO.faux,
  `origine ${aO.faux} · construit ${aB.faux}`);
T("capitales hors de leur pays : pas de régression", aB.rates <= aO.rates,
  `origine ${aO.rates} · construit ${aB.rates}`);

// pas de NaN sur un tour complet du globe
const proj = geoOrthographic().clipAngle(90).translate([195, 195]).scale(180);
const pth = geoPath(proj);
let nan = 0;
for (let lon = -180; lon < 180; lon += 15) {
  for (const lat of [-60, 0, 60]) {
    proj.rotate([lon, lat]);
    for (const f of fBuilt) { const d = pth(f); if (d && d.includes("NaN")) nan++; }
  }
}
T("aucun NaN sur 72 orientations du globe", nan === 0, nan);

let pO = 0, pB = 0;
wOrig.arcs.forEach((a) => pO += a.length);
wBuilt.arcs.forEach((a) => pB += a.length);
console.log(`       géométrie : ${pO.toLocaleString("fr-FR")} → ${pB.toLocaleString("fr-FR")} points `
  + `(-${Math.round((1 - pB / pO) * 100)} %)`);

/* ---------- 4. plomberie PWA ---------- */
const man = JSON.parse(readFileSync("manifest.json", "utf8"));
T("manifest : JSON valide", true);
T("manifest : icônes présentes sur le disque",
  man.icons.every((i) => existsSync(i.src)), man.icons.map((i) => i.src).join(" "));
T("manifest : une icône maskable", man.icons.some((i) => i.purpose === "maskable"));
T("manifest : chemins relatifs (fonctionne en sous-dossier)",
  man.start_url.startsWith("./") && man.scope.startsWith("./"));

const sw = readFileSync("sw.js", "utf8");
const assets = [...sw.matchAll(/"\.\/([^"]+)"/g)].map((m) => m[1]).filter(Boolean);
T("service worker : tous les assets cachés existent",
  assets.every((a) => existsSync(a)), assets.join(" "));
T("service worker : stale-while-revalidate", /hit \|\| net/.test(sw));
T("service worker : liens externes non interceptés", /u\.origin !== self\.location\.origin/.test(sw));

T("index.html : manifeste lié", /<link rel="manifest"/.test(BUILT));
T("index.html : service worker enregistré", /serviceWorker.*register\("sw\.js"\)/s.test(BUILT));
T("index.html : chemins relatifs uniquement",
  !/(href|src)="\//.test(BUILT.replace(/window\.__(WORLD|DATA)__[^\n]*/g, "")));
T("index.html : plus aucune balise svg#globe", !/<svg id="globe">/.test(BUILT));

console.log(fail ? `\n${fail} problème(s)` : "\nDonnées et géométrie conformes");
process.exit(fail ? 1 : 0);
