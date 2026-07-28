import { readFileSync, writeFileSync } from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

const W = 780, H = 620;
let fail = 0;
const T = (l, c, x = "") => { if (!c) fail++; console.log(`  ${c ? "ok " : "KO "} ${l}${x ? "  → " + x : ""}`); };

const html = readFileSync("index.html", "utf8");

const erreurs = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (e) => erreurs.push(e.message));
vc.on("error", (...a) => erreurs.push(a.join(" ")));

const dom = new JSDOM(html, {
  runScripts: "dangerously",
  pretendToBeVisual: true,          // fournit requestAnimationFrame
  resources: "usable",
  virtualConsole: vc,
  beforeParse(win) {
    // AVANT l'execution du script : resize() est appele au demarrage via
    // ResizeObserver, il lui faut donc deja des dimensions.
    Object.defineProperty(win.HTMLElement.prototype, "clientWidth",  { get(){ return W; } });
    Object.defineProperty(win.HTMLElement.prototype, "clientHeight", { get(){ return H; } });
    win.HTMLElement.prototype.getBoundingClientRect = function(){
      return { left:0, top:0, right:W, bottom:H, width:W, height:H, x:0, y:0 };
    };
    win.matchMedia = (q) => ({
      matches: false, media: q,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    });
    win.ResizeObserver = class {
      constructor(cb) { this.cb = cb; }
      observe() { this.cb([]); }        // declenche immediatement, comme note precedemment
      unobserve() {} disconnect() {}
    };
    // le conteneur doit avoir une taille, sinon la projection reste a 0
    win.document.addEventListener("DOMContentLoaded", () => {});
  },
});
const win = dom.window, doc = win.document;

const wrap = doc.getElementById("wrap");
await new Promise((r) => setTimeout(r, 120));   // laisse le script s'executer

const cvs = doc.getElementById("globe");
T("la balise est bien un <canvas>", cvs && cvs.tagName === "CANVAS", cvs && cvs.tagName);

T("le canvas a été dimensionné", cvs.width > 0 && cvs.height > 0, `${cvs.width}×${cvs.height}`);
T("densité de pixels plafonnée à 2", cvs.width <= W * 2, `${cvs.width} pour ${W} css`);

// ---- le globe a-t-il vraiment été peint ? ----
const ctx = cvs.getContext("2d");
const data = ctx.getImageData(0, 0, cvs.width, cvs.height).data;
let opaques = 0, teintes = new Set();
for (let i = 0; i < data.length; i += 4 * 31) {           // echantillonnage
  if (data[i + 3] > 10) { opaques++; teintes.add(`${data[i]>>4},${data[i+1]>>4},${data[i+2]>>4}`); }
}
T("des pixels ont été peints", opaques > 100, `${opaques} échantillons opaques`);
T("plusieurs couleurs de pays présentes", teintes.size > 20, `${teintes.size} teintes distinctes`);

// centre du canvas = Bruxelles (rotation initiale [-4.35,-50.85])
const clic = (x, y) => {
  for (const type of ["mousedown", "mouseup", "click"]) {
    cvs.dispatchEvent(new win.MouseEvent(type, { clientX: x, clientY: y, bubbles: true, view: win }));
  }
};
clic(W / 2, H / 2);
await new Promise((r) => setTimeout(r, 60));

const card = doc.getElementById("card");
const nomFiche = card && card.querySelector(".pname") ? card.querySelector(".pname").textContent.trim() : "(aucune)";
T("un clic au centre sélectionne la Belgique",
  card && card.style.display !== "none" && nomFiche === "Belgique", nomFiche);

// clic hors de la sphère → désélection
clic(6, 6);
await new Promise((r) => setTimeout(r, 60));
T("un clic hors de la sphère désélectionne",
  doc.getElementById("card").style.display === "none");

// survol
cvs.dispatchEvent(new win.MouseEvent("mousemove", { clientX: W/2, clientY: H/2, bubbles: true, view: win }));
await new Promise((r) => setTimeout(r, 40));
T("le survol met le curseur en pointeur", cvs.style.cursor === "pointer", cvs.style.cursor || "(vide)");

// glissement : la rotation doit changer le rendu
const avant = ctx.getImageData(0, 0, cvs.width, cvs.height).data.join(",");
cvs.dispatchEvent(new win.MouseEvent("mousedown", { clientX: 300, clientY: 300, bubbles: true, view: win, buttons: 1 }));
for (const x of [340, 380, 420]) {
  win.dispatchEvent(new win.MouseEvent("mousemove", { clientX: x, clientY: 300, bubbles: true, view: win, buttons: 1 }));
}
win.dispatchEvent(new win.MouseEvent("mouseup", { clientX: 420, clientY: 300, bubbles: true, view: win }));
await new Promise((r) => setTimeout(r, 120));
const apres = ctx.getImageData(0, 0, cvs.width, cvs.height).data.join(",");
T("le glissement fait tourner le globe", avant !== apres);

// un glissement ne doit pas être interprété comme un clic
T("un glissement ne sélectionne pas de pays",
  doc.getElementById("card").style.display === "none");

// contrôles présents et peuplés
const dep = doc.getElementById("dep") || doc.querySelector("select");
T("le sélecteur de départ est peuplé", dep && dep.options.length > 90,
  dep ? dep.options.length + " options" : "absent");
T("le compteur affiche 101 pays", (doc.getElementById("stCount") || {}).textContent === "101",
  (doc.getElementById("stCount") || {}).textContent);

// aucune erreur JS non capturée
T("aucune erreur JS non capturée", erreurs.length === 0,
  erreurs.slice(0, 2).join(" | ").slice(0, 120));

// export du rendu pour contrôle visuel
try {
  const url = cvs.toDataURL("image/png");
  writeFileSync("rendu.png", Buffer.from(url.split(",")[1], "base64"));
  console.log("       rendu exporté → rendu.png");
} catch (e) { console.log("       export PNG impossible :", e.message.slice(0, 60)); }

console.log(fail ? `\n${fail} test(s) en échec` : "\nDémarrage canvas conforme");
process.exit(fail ? 1 : 0);
