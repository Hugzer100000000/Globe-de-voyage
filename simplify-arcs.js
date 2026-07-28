/* Simplification Douglas-Peucker appliquee arc par arc.
 *
 * Pourquoi au niveau des arcs et pas des polygones : dans un TopoJSON, une
 * frontiere commune a deux pays est UN SEUL arc reference deux fois. En
 * simplifiant l'arc, les deux pays restent cousus. Simplifier les polygones
 * independamment ferait apparaitre des fentes le long des frontieres.
 *
 * Les deux extremites de chaque arc sont toujours conservees : c'est ce qui
 * garantit que les anneaux restent fermes et qu'aucun ne degenere.
 */

// Les arcs sont delta-encodes en entiers. On repasse en absolu.
function decode(arc) {
  let x = 0, y = 0;
  return arc.map(([dx, dy]) => [x += dx, y += dy]);
}
function encode(pts) {
  let x = 0, y = 0;
  return pts.map(([px, py]) => { const d = [px - x, py - y]; x = px; y = py; return d; });
}

// y est comprime ~2x par rapport a x dans ce quantifiage : on le repondere
// pour que la tolerance soit isotrope en degres.
function douglasPeucker(pts, tol, ky) {
  const n = pts.length;
  if (n <= 2) return pts.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];

  while (stack.length) {
    const [i0, i1] = stack.pop();
    if (i1 - i0 < 2) continue;
    const [x0, y0] = pts[i0], [x1, y1] = pts[i1];
    const dx = x1 - x0, dy = (y1 - y0) * ky;
    const len2 = dx * dx + dy * dy;
    let best = -1, bestD = -1;

    for (let i = i0 + 1; i < i1; i++) {
      const [px, py] = pts[i];
      const ax = px - x0, ay = (py - y0) * ky;
      let d;
      if (len2 === 0) {                       // arc ferme sur lui-meme
        d = ax * ax + ay * ay;
      } else {
        let t = (ax * dx + ay * dy) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = ax - t * dx, ey = ay - t * dy;
        d = ex * ex + ey * ey;
      }
      if (d > bestD) { bestD = d; best = i; }
    }
    if (bestD > tol * tol) {
      keep[best] = 1;
      stack.push([i0, best], [best, i1]);
    }
  }

  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

/* Un arc ferme (premiere == derniere coordonnee) doit garder au moins 4 points,
 * sinon l'anneau n'a plus de surface et d3-geo produit des NaN. */
function guardClosed(simplified, original) {
  const [fx, fy] = original[0], [lx, ly] = original[original.length - 1];
  const closed = fx === lx && fy === ly;
  if (!closed || simplified.length >= 4) return simplified;

  const out = [original[0]];
  const step = (original.length - 1) / 3;
  for (let k = 1; k <= 3; k++) out.push(original[Math.min(original.length - 1, Math.round(k * step))]);
  return out;
}

/* Un anneau assemble a partir de PLUSIEURS arcs peut degenerer meme si chaque
 * arc pris isolement reste valide : deux arcs reduits chacun a leurs deux
 * extremites donnent un anneau de 2 points distincts, donc d'aire nulle.
 *
 * Le dessin ne bronche pas (le canvas remplit quand meme), mais geoContains
 * s'inverse et le pays se met a "contenir" la moitie de la planete. C'est
 * invisible a l'oeil et fatal au clic. On restaure donc les arcs d'origine
 * de tout anneau tombe sous 4 points distincts. */
function ringsOf(geom) {
  if (geom.type === "Polygon") return geom.arcs;
  if (geom.type === "MultiPolygon") return geom.arcs.flat();
  return [];
}
function ringPointCount(ringArcs, arcsAbs) {
  const vus = new Set();
  for (const idx of ringArcs) {
    const arc = arcsAbs[idx < 0 ? ~idx : idx];
    for (const p of arc) vus.add(p[0] + "," + p[1]);
  }
  return vus.size;
}

function simplifyTopology(topo, tol) {
  const ky = topo.transform
    ? topo.transform.scale[1] / topo.transform.scale[0]
    : 1;

  const origAbs = topo.arcs.map(decode);

  /* Tolerance adaptative. Appliquer la meme tolerance absolue a la cote
   * siberienne et a Monaco n'a pas de sens : la premiere encaisse, le second
   * disparait. On plafonne donc la tolerance a une fraction de l'etendue
   * propre de l'arc, ce qui preserve naturellement les petites geometries. */
  function etendue(abs) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of abs) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return Math.hypot(x1 - x0, (y1 - y0) * ky);
  }

  const simpAbs = origAbs.map((abs) => {
    if (abs.length <= 2) return abs;
    const t = Math.min(tol, etendue(abs) / 10);
    return guardClosed(douglasPeucker(abs, t, ky), abs);
  });

  // Passe de reparation : tout anneau degenere fait restaurer ses arcs.
  let restaures = 0;
  for (const geom of topo.objects.countries.geometries) {
    for (const ring of ringsOf(geom)) {
      if (ringPointCount(ring, simpAbs) >= 4) continue;
      for (const idx of ring) {
        const i = idx < 0 ? ~idx : idx;
        if (simpAbs[i] !== origAbs[i]) { simpAbs[i] = origAbs[i]; restaures++; }
      }
    }
  }

  const out = JSON.parse(JSON.stringify(topo));
  out.arcs = simpAbs.map(encode);
  out.__restaures = restaures;
  return out;
}

module.exports = { simplifyTopology };
