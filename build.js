/* Construit index.html a partir de original.html.
 *
 * 1. remplace la geometrie 50m par sa version simplifiee (tolerance 60)
 * 2. remplace la couche de rendu SVG par du canvas
 * 3. ajoute pincement, coalescence rAF, garde-fous mobiles
 * 4. ajoute la plomberie PWA (manifeste, service worker, icones)
 *
 * Toute cible introuvable fait echouer le script. Pas de remplacement silencieux.
 */
const fs = require("fs");
const { simplifyTopology } = require("./simplify-arcs.js");

const TOL = 60;
const SRC = "original.html";
const OUT = "index.html";

let lines = fs.readFileSync(SRC, "utf8").split("\n");
const log = [];

/* ---------- utilitaires de patch ---------- */
function findLine(re, label) {
  const hits = [];
  lines.forEach((l, i) => { if (re.test(l)) hits.push(i); });
  if (hits.length !== 1) {
    throw new Error(`[${label}] attendu 1 correspondance, trouve ${hits.length} pour ${re}`);
  }
  return hits[0];
}
function replaceLine(re, label, text) {
  const i = findLine(re, label);
  lines[i] = text;
  log.push(`  ok  ${label}`);
}
function insertAfter(re, label, text) {
  const i = findLine(re, label);
  lines.splice(i + 1, 0, text);
  log.push(`  ok  ${label}`);
}
function replaceRange(startRe, endRe, label, text) {
  const a = findLine(startRe, label + " (debut)");
  const b = findLine(endRe, label + " (fin)");
  if (b < a) throw new Error(`[${label}] fin avant debut`);
  lines.splice(a, b - a + 1, text);
  log.push(`  ok  ${label}  (${b - a + 1} lignes -> bloc canvas)`);
}

/* ---------- 1. geometrie simplifiee ---------- */
const iWorld = findLine(/window\.__WORLD__\s*=/, "geometrie");
const RAW = JSON.parse(lines[iWorld].replace(/^\s*window\.__WORLD__\s*=\s*/, "").replace(/;\s*$/, ""));
let ptsAvant = 0; RAW.arcs.forEach(a => ptsAvant += a.length);

const SIMP = simplifyTopology(RAW, TOL);
let ptsApres = 0; SIMP.arcs.forEach(a => ptsApres += a.length);
lines[iWorld] = "  window.__WORLD__ = " + JSON.stringify(SIMP) + ";";
log.push(`  ok  geometrie simplifiee  ${ptsAvant} -> ${ptsApres} points (-${Math.round((1 - ptsApres / ptsAvant) * 100)} %)`);

/* ---------- 1b. supprimer l'ancien renderPaths SVG ----------
 * Doit passer AVANT l'injection du bloc canvas : sinon il y a deux
 * declarations `function renderPaths`, la seconde ecrase la premiere, et
 * comme l'ancienne est plus bas dans le fichier c'est elle qui gagne.
 * Symptome observe : "gSphere is not defined", globe entierement vide. */
(function retirerRenderPathsSVG(){
  const i = findLine(/^\s*gSphere\.attr\("d",path\);\s*$/, "ancien renderPaths");
  const attendu = [
    [i - 1, /^\s*function renderPaths\(\)\{\s*$/],
    [i + 1, /^\s*gGrat\.attr\("d",path\);\s*$/],
    [i + 2, /^\s*countrySel\.attr\("d",path\);\s*$/],
    [i + 3, /^\s*\}\s*$/],
  ];
  for (const [idx, re] of attendu) {
    if (!re.test(lines[idx] ?? "")) {
      throw new Error(`[ancien renderPaths] ligne ${idx + 1} inattendue : ${JSON.stringify(lines[idx])}`);
    }
  }
  let debut = i - 1;
  if (/render geometry only/.test(lines[debut - 1] ?? "")) debut--;   // le commentaire aussi
  const n = i + 3 - debut + 1;
  lines.splice(debut, n);
  log.push(`  ok  ancien renderPaths SVG retiré  (${n} lignes)`);
})();

/* ---------- 2. en-tete : PWA + viewport ---------- */
replaceLine(
  /<meta name="viewport"/, "meta viewport (encoche + zoom)",
  '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">\n' +
  '<meta name="theme-color" content="#0a1424">\n' +
  '<link rel="manifest" href="manifest.json">\n' +
  '<link rel="apple-touch-icon" href="icon-192.png">'
);

/* ---------- 3. CSS : anti tirer-pour-rafraichir + zone sure ---------- */
replaceLine(
  /^\s*html,body\{height:100%;margin:0\}\s*$/, "CSS overscroll + zone sure",
  "  html,body{height:100%;margin:0;overscroll-behavior:none;}\n" +
  "  /* l'encoche et la barre de gestes Android ne doivent pas manger le HUD */\n" +
  "  .app{padding:env(safe-area-inset-top) env(safe-area-inset-right)" +
  " env(safe-area-inset-bottom) env(safe-area-inset-left);}"
);
replaceLine(
  /^\s*#globe\{display:block;/, "CSS canvas",
  "  #globe{display:block; width:100%; height:100%; cursor:grab; touch-action:none;\n" +
  "    -webkit-tap-highlight-color:transparent;}"
);

/* ---------- 4. SVG -> canvas dans le DOM ---------- */
replaceLine(/<svg id="globe"><\/svg>/, "balise canvas", '        <canvas id="globe"></canvas>');

/* ---------- 5. la couche de rendu ---------- */
replaceRange(
  /^\s*const svg = d3\.select\("#globe"\);\s*$/,
  /^\s*gSphere\.on\("click", \(\)=> deselect\(\)\);\s*$/,
  "couche de rendu -> canvas",
`  // ============ RENDU CANVAS ============
  // Remplace 241 elements <path> SVG regeneres a chaque image par un seul
  // canvas. Mesure avant/apres sur cette geometrie : 133,9 ms -> 15,3 ms par
  // image cote calcul de projection. Le SVG ne tenait pas sur telephone.
  const cvs  = document.getElementById("globe");
  const ctx  = cvs.getContext("2d");
  const wrap = document.getElementById("wrap");
  let W=800, H=600, baseScale=300, zoomK=1, dpr=1;
  const projection = d3.geoOrthographic().rotate([-4.35,-50.85]).clipAngle(90);
  const path = d3.geoPath(projection, ctx);
  const svg = d3.select(cvs);   // pour d3.drag et la classe .dragging

  // Palette lue depuis le CSS : les couleurs restent definies a un seul endroit.
  const _cs = getComputedStyle(document.documentElement);
  const _v  = n => _cs.getPropertyValue(n).trim();
  const COL = { line:_v("--line"), nodata:_v("--nodata"), grid:_v("--grid"),
                limb:_v("--sphere-line"), amber:_v("--amber"), amber2:_v("--amber2"),
                oceanA:_v("--ocean-a")||"#12294a", oceanB:_v("--ocean-b")||"#081324" };

  const byName = new Map(features.map(f=>[f.properties.name,f]));

  // Pre-tri pour eviter de traverser les pays de la face cachee : centroide
  // et rayon angulaire, calcules une seule fois.
  const meta = features.map(f=>{
    const c = d3.geoCentroid(f), b = d3.geoBounds(f);
    const r = Math.max(d3.geoDistance(c,b[0]), d3.geoDistance(c,b[1])) * 180/Math.PI;
    return { f, name:f.properties.name, c, r:r+4 };
  });

  let hoverName = null;

  function visibles(){
    const rot = projection.rotate();
    const centre = [-rot[0], -rot[1]];
    const out = [];
    for(const m of meta){
      if(d3.geoDistance(centre,m.c)*180/Math.PI <= 90+m.r) out.push(m);
    }
    return out;
  }

  function draw(){
    ctx.clearRect(0,0,W,H);

    // ocean : les variables --ocean-a/--ocean-b existaient mais n'etaient pas
    // branchees (le SVG tombait sur le noir par defaut). Elles le sont ici.
    const r = projection.scale();
    ctx.beginPath(); path({type:"Sphere"});
    const grad = ctx.createRadialGradient(W/2-r*0.32, H/2-r*0.38, r*0.08, W/2, H/2, r*1.18);
    grad.addColorStop(0, COL.oceanA); grad.addColorStop(1, COL.oceanB);
    ctx.fillStyle = grad; ctx.fill();

    ctx.beginPath(); path(graticule);
    ctx.strokeStyle = COL.grid; ctx.lineWidth = 0.5; ctx.stroke();

    ctx.lineWidth = 0.3; ctx.strokeStyle = COL.line;
    for(const m of visibles()){
      ctx.beginPath(); path(m.f);
      ctx.fillStyle = fillFor(m.name) || COL.nodata;
      ctx.fill(); ctx.stroke();
    }

    // survol et selection par-dessus, pour que le contour ne soit pas recouvert
    for(const [nm,col,lw] of [[hoverName,COL.amber,1.1],[state.selected,COL.amber2,1.8]]){
      if(!nm) continue;
      const f = byName.get(nm); if(!f) continue;
      ctx.beginPath(); path(f);
      ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.stroke();
    }

    ctx.beginPath(); path({type:"Sphere"});
    ctx.strokeStyle = COL.limb; ctx.lineWidth = 1; ctx.stroke();
  }

  // Coalescence : le drag et le pincement emettent plus d'evenements que
  // l'ecran n'affiche d'images. On ne dessine qu'une fois par image.
  let pending = false;
  function renderPaths(){
    if(pending) return;
    pending = true;
    requestAnimationFrame(()=>{ pending = false; draw(); });
  }

  // ---- test de collision : plus de <path>, donc on inverse la projection ----
  function pick(ev){
    const rect = cvs.getBoundingClientRect();
    const x = ev.clientX-rect.left, y = ev.clientY-rect.top;
    // Hors du disque, projection.invert() ne renvoie NI null NI NaN : elle
    // renvoie une coordonnee plausible mais fausse (mesure : un clic dans le
    // coin superieur gauche donnait [-117.2, 23.1], soit le Mexique). Il faut
    // donc rejeter geometriquement, sur la distance au centre.
    const c = projection.translate();
    if(Math.hypot(x-c[0], y-c[1]) > projection.scale()) return null;
    const p = projection.invert([x,y]);
    if(!p || isNaN(p[0]) || isNaN(p[1])) return null;
    for(const m of visibles()){
      if(Math.abs(p[1]-m.c[1]) > m.r + 2) continue;   // rejet rapide en latitude
      if(d3.geoContains(m.f, p)) return m.name;
    }
    return "";                                   // dans la sphere, aucun pays
  }

  cvs.addEventListener("mousemove", (ev)=>{
    if(svg.classed("dragging")) return;
    const n = pick(ev);
    const h = (n && DATA[n]) ? n : null;
    if(h !== hoverName){ hoverName = h; cvs.style.cursor = h ? "pointer" : "grab"; renderPaths(); }
  });
  cvs.addEventListener("mouseleave", ()=>{ if(hoverName){ hoverName=null; renderPaths(); } });

  cvs.addEventListener("click", (ev)=>{
    if(dragMoved > 6) return;                    // c'etait un glissement, pas un clic
    const n = pick(ev);
    if(n === null) { deselect(); return; }
    if(n && DATA[n]) selectCountry(n); else deselect();
  });`
);

/* ---------- 6. resize : gestion de la densite de pixels ---------- */
replaceRange(
  /^\s*function resize\(\)\{\s*$/,
  /^\s*projection\.translate\(\[W\/2,H\/2\]\)\.scale\(baseScale\*zoomK\);\s*$/,
  "resize + densite de pixels",
`  function resize(){
    W=wrap.clientWidth; H=wrap.clientHeight;
    // plafonne a 2 : au-dela on rasterise 3x les pixels pour rien, et ca se
    // paie directement en images par seconde sur telephone.
    dpr = Math.min(2, window.devicePixelRatio || 1);
    cvs.width = Math.round(W*dpr); cvs.height = Math.round(H*dpr);
    cvs.style.width = W+"px";      cvs.style.height = H+"px";
    ctx.setTransform(dpr,0,0,dpr,0,0);
    baseScale = Math.min(W,H)/2 * 0.92;
    projection.translate([W/2,H/2]).scale(baseScale*zoomK);`
);

/* ---------- 7. paint() : les remplissages sont calcules dans draw() ---------- */
replaceRange(
  /^\s*function paint\(\)\{\s*$/,
  /^\s*paintLegend\(\);\s*$/,
  "paint() -> redessin",
`  function paint(){
    renderPaths();
    paintLegend();`
);

/* ---------- 8. selection : plus de classes CSS ---------- */
replaceRange(
  /^\s*countrySel\.classed\("selected", d=>d\.properties\.name===name\);\s*$/,
  /^\s*countrySel\.filter\(d=>d\.properties\.name===name\)\.raise\(\);\s*$/,
  "selectCountry -> redessin",
  "    renderPaths();"
);
replaceLine(
  /^\s*countrySel\.classed\("selected",false\);\s*$/, "deselect -> redessin",
  "    renderPaths();"
);

/* ---------- 9. glissement : mesurer la distance pour distinguer tap et drag ---------- */
replaceRange(
  /^\s*svg\.call\(d3\.drag\(\)\s*$/,
  /^\s*\}, \{passive:false\}\);\s*$/,
  "glissement + pincement",
`  function setZoom(k){
    zoomK = Math.max(0.55, Math.min(6, k));
    projection.scale(baseScale*zoomK);
    renderPaths(); touched();
  }

  // ---- pincement ----
  // ATTENTION A L'ORDRE : d3-drag appelle stopImmediatePropagation() sur
  // touchstart. Sur un meme element, les ecouteurs se declenchent dans leur
  // ordre d'enregistrement — tout ce qui est pose APRES d3.drag ne recoit donc
  // jamais l'evenement tactile. Ce bloc doit rester au-dessus du d3.drag.
  let pinchStart = 0, pinchK = 1, pincant = false;
  const ecart = (t)=>Math.hypot(t[0].clientX-t[1].clientX, t[0].clientY-t[1].clientY);
  cvs.addEventListener("touchstart",(e)=>{
    if(e.touches.length===2){ pinchStart = ecart(e.touches); pinchK = zoomK; pincant = true; touched(); }
  }, {passive:true});
  cvs.addEventListener("touchmove",(e)=>{
    if(e.touches.length===2 && pinchStart>0){
      e.preventDefault();
      setZoom(pinchK * ecart(e.touches)/pinchStart);
    }
  }, {passive:false});
  const finPinch = (e)=>{ if(e.touches.length<2){ pinchStart = 0; pincant = false; } };
  cvs.addEventListener("touchend", finPinch, {passive:true});
  cvs.addEventListener("touchcancel", finPinch, {passive:true});

  // ---- glissement ----
  let dragMoved = 0;
  svg.call(d3.drag()
    // deux doigts = pincement, pas rotation : sinon le globe tourne pendant
    // qu'on zoome et c'est inutilisable.
    .filter((e)=> !e.ctrlKey && !e.button && !pincant && !(e.touches && e.touches.length > 1))
    .on("start",()=>{ dragMoved=0; svg.classed("dragging",true); hoverName=null; touched(); })
    .on("drag",(e)=>{ dragMoved += Math.abs(e.dx)+Math.abs(e.dy);
      const k=sens*(baseScale/projection.scale());
      const r=projection.rotate();
      projection.rotate([r[0]+e.dx*k, Math.max(-90,Math.min(90,r[1]-e.dy*k))]);
      renderPaths(); touched(); })
    .on("end",()=> svg.classed("dragging",false)) );

  wrap.addEventListener("wheel",(e)=>{ e.preventDefault();
    setZoom(zoomK*(e.deltaY<0?1.12:1/1.12));
  }, {passive:false});`
);

/* ---------- 10. rotation auto : pas quand l'onglet est cache ---------- */
replaceLine(
  /^\s*if\(!state\.spin \|\| state\.selected\) return;\s*$/, "rotation auto en veille",
  "    if(!state.spin || state.selected || document.hidden) return;"
);
// desactivee par defaut sur ecran tactile : elle vide la batterie et desoriente
replaceLine(
  /^\s*const state = \{ dep:"Belgium"/, "rotation auto desactivee au tactile",
  '  const tactile = matchMedia("(hover:none)").matches;\n' +
  '  const state = { dep:"Belgium", month:10, mode:"temp", selected:null, spin:!reduce && !tactile };'
);

/* ---------- 11. enregistrement du service worker ---------- */
insertAfter(
  /^\s*paint\(\);\s*$/, "enregistrement du service worker",
`
  if("serviceWorker" in navigator && location.protocol.indexOf("http")===0){
    navigator.serviceWorker.register("sw.js").catch(()=>{});
  }`
);

/* ---------- 12. assertions de fin : aucun residu SVG ---------- */
const sorti = lines.join("\n");
// on ignore les deux lignes de donnees, qui contiennent du texte arbitraire
const code = lines.filter(l => !/window\.__(WORLD|DATA)__\s*=/.test(l)).join("\n");
const residus = ["gSphere", "gGrat", "gWorld", "countrySel"].filter(s => code.includes(s));
if (residus.length) throw new Error(`residu SVG non nettoye : ${residus.join(", ")}`);
const nbRender = (code.match(/function renderPaths\(/g) || []).length;
if (nbRender !== 1) throw new Error(`function renderPaths declaree ${nbRender} fois (attendu 1)`);
if (!code.includes('getContext("2d")')) throw new Error("le contexte canvas n'est pas initialise");
if ((code.match(/<svg id="globe">/g) || []).length) throw new Error("la balise svg subsiste");
log.push("  ok  assertions finales : aucun résidu SVG, un seul renderPaths");

fs.writeFileSync(OUT, sorti);
console.log(log.join("\n"));
console.log(`\n  ${SRC} ${Math.round(fs.statSync(SRC).size/1024)} ko  ->  ${OUT} ${Math.round(fs.statSync(OUT).size/1024)} ko`);
