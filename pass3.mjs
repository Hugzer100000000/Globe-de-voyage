import { readFileSync, writeFileSync, statSync } from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

let fail = 0;
const T = (l, c, x = "") => { if (!c) fail++; console.log(`  ${c ? "ok " : "KO "} ${l}${x ? "  → " + x : ""}`); };

const html = readFileSync("index.html", "utf8");

/* Simule un telephone : 390×844 css, densite 3 (Pixel/Galaxy typique),
 * ecran tactile (hover:none). */
const CSS_W = 390, CSS_H = 844;
const GLOBE_W = 390, GLOBE_H = 400;      // ce que la mise en page laisse au globe

const erreurs = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (e) => erreurs.push(e.message));

const dom = new JSDOM(html, {
  runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(win) {
    win.devicePixelRatio = 3;
    win.matchMedia = (q) => ({
      matches: /hover:\s*none/.test(q),        // ecran tactile
      media: q, addEventListener() {}, removeEventListener() {},
      addListener() {}, removeListener() {},
    });
    win.ResizeObserver = class { constructor(cb) { this.cb = cb; } observe() { this.cb([]); } unobserve() {} disconnect() {} };
    Object.defineProperty(win.HTMLElement.prototype, "clientWidth",  { get() { return GLOBE_W; } });
    Object.defineProperty(win.HTMLElement.prototype, "clientHeight", { get() { return GLOBE_H; } });
    win.HTMLElement.prototype.getBoundingClientRect = function () {
      return { left: 0, top: 0, right: GLOBE_W, bottom: GLOBE_H, width: GLOBE_W, height: GLOBE_H, x: 0, y: 0 };
    };
  },
});
const win = dom.window, doc = win.document;
await new Promise((r) => setTimeout(r, 150));

const cvs = doc.getElementById("globe");
T("canvas dimensionné au format téléphone", cvs.width > 0, `${cvs.width}×${cvs.height} px physiques`);
T("densité plafonnée à 2 malgré un écran ×3", cvs.width === GLOBE_W * 2,
  `${cvs.width / GLOBE_W}× au lieu de 3× — un tiers de pixels en moins à rasteriser`);

/* rotation auto : doit etre desactivee au tactile (batterie) */
const spinBtn = doc.getElementById("spinBtn");
T("rotation auto désactivée sur écran tactile",
  spinBtn && !spinBtn.classList.contains("on"),
  spinBtn ? (spinBtn.classList.contains("on") ? "active" : "inactive") : "bouton absent");

/* le globe tient dans la zone qui lui est laissee */
const ctx = cvs.getContext("2d");
const img = ctx.getImageData(0, 0, cvs.width, cvs.height).data;
const w = cvs.width, h = cvs.height;
let minX = w, maxX = 0, minY = h, maxY = 0, peints = 0;
for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
  if (img[(y * w + x) * 4 + 3] > 10) {
    peints++;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
}
T("le globe est peint", peints > 500, `${peints} pixels échantillonnés`);
T("le globe ne déborde pas du canvas", minX >= 0 && maxX <= w && minY >= 0 && maxY <= h);
const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
T("le globe est centré", Math.abs(cx - w / 2) < w * 0.06 && Math.abs(cy - h / 2) < h * 0.06,
  `centre à (${Math.round(cx)},${Math.round(cy)}) pour un canvas ${w}×${h}`);
const diam = Math.max(maxX - minX, maxY - minY);
T("le globe occupe l'espace disponible", diam > Math.min(w, h) * 0.8,
  `${Math.round(100 * diam / Math.min(w, h))} % du petit côté`);

/* pincement : deux doigts doivent changer l'echelle */
const avant = ctx.getImageData(0, 0, w, h).data.join(",");
const touche = (x, y) => ({ clientX: x, clientY: y, identifier: x, target: cvs });
const evt = (type, touches) => {
  const e = new win.Event(type, { bubbles: true, cancelable: true });
  e.touches = touches; e.changedTouches = touches;
  cvs.dispatchEvent(e);
};
evt("touchstart", [touche(150, 200), touche(250, 200)]);
evt("touchmove",  [touche(100, 200), touche(300, 200)]);   // ecartement ×2
evt("touchend",   []);
await new Promise((r) => setTimeout(r, 120));
T("le pincement modifie le rendu (zoom tactile fonctionnel)",
  avant !== ctx.getImageData(0, 0, w, h).data.join(","));

/* garde-fous mobiles presents dans la feuille de style */
T("overscroll-behavior:none (pas de tirer-pour-rafraîchir)", /overscroll-behavior:none/.test(html));
T("touch-action:none sur le canvas", /#globe\{[^}]*touch-action:none/.test(html));
T("zone sûre prise en compte (encoche, barre de gestes)", /env\(safe-area-inset-top\)/.test(html));
T("viewport-fit=cover", /viewport-fit=cover/.test(html));
T("rotation auto suspendue quand l'onglet est caché", /document\.hidden/.test(html));

T("aucune erreur JS", erreurs.length === 0, erreurs.slice(0, 1).join("").slice(0, 100));

try {
  writeFileSync("rendu-mobile.png", Buffer.from(cvs.toDataURL("image/png").split(",")[1], "base64"));
  console.log("       rendu téléphone → rendu-mobile.png");
} catch (e) { console.log("       export impossible :", e.message.slice(0, 50)); }

const ko = (f) => Math.round(statSync(f).size / 1024);
console.log(`\n       original.html ${ko("original.html")} ko  →  index.html ${ko("index.html")} ko`
  + `  (-${Math.round(100 - 100 * ko("index.html") / ko("original.html"))} %)`);

console.log(fail ? `\n${fail} problème(s)` : "\nComportement mobile conforme");
process.exit(fail ? 1 : 0);
