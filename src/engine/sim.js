/*
 * Gravedad · motor de simulación.
 * Recibe una escena descrita en píxeles de composición (y hacia abajo) y devuelve, fotograma a fotograma,
 * la posición y la rotación de cada cuerpo. Usa planck.js (Box2D) internamente en metros.
 * Funciona igual en el panel (navegador de CEP) y en Node (pruebas).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./planck.min.js'));
  else root.GravedadSim = factory(root.planck);
}(typeof self !== 'undefined' ? self : this, function (planck) {
  'use strict';

  var PPM = 50;            // píxeles por metro: objetos de 25-500 px quedan en el rango óptimo de Box2D
  var MAX_VERTS = 8;       // vértices por pieza convexa
  var MIN_AREA = 1;        // px²: piezas menores se descartan
  var WELD = 0.6;          // px: puntos más cercanos se funden (Box2D los fundiría a 0.25 px)
  var Vec2 = planck.Vec2;
  // Box2D limita lo que un cuerpo avanza y gira por subpaso (2 m y 90°). Con los impulsos que admite el panel
  // (hasta 100000 px/s y 100000°/s) ese límite frenaba los cuerpos en silencio: se amplía para cubrir esos rangos.
  planck.Settings.maxTranslation = 40;
  planck.Settings.maxRotation = 12 * Math.PI;
  // Box2D duerme un cuerpo que va a menos de 0,5 px/s (y 2°/s) durante medio segundo: una deriva lenta en el espacio o una
  // gravedad mínima se detenían solas. Umbrales imperceptibles: 0,1 px/s y 0,4°/s.
  planck.Settings.linearSleepTolerance = 0.1 / PPM;
  planck.Settings.angularSleepTolerance = 0.4 * Math.PI / 180;
  // Margen de las cajas del árbol de colisiones: 0,1 m (5 px) por defecto. Con piezas pequeñas (letras de 20 px en 12
  // piezas, partículas) casi todas las vecinas se solapaban y se mantenían miles de contactos vacíos. Con 1 px: montones
  // de 100 letras ×2,2 más rápidos y el mismo resultado en la batería (el movimiento rápido ya lo cubre aabbMultiplier).
  planck.Settings.aabbExtension = 1 / PPM;
  var VEL_ITERS = 12, POS_ITERS = 10;
  var SKIN = 0.01 * PPM;   // polygonRadius de Box2D (0,01 m) en píxeles

  // ---------- Geometría ----------
  function area(p) { var a = 0; for (var i = 0, n = p.length; i < n; i++) { var q = p[(i + 1) % n]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; }
  function cross(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
  function dist2(a, b) { var dx = a[0] - b[0], dy = a[1] - b[1]; return dx * dx + dy * dy; }

  function simplify(points, eps) {
    if (points.length < 3) return points.slice();
    var first = points[0], last = points[points.length - 1], dx = last[0] - first[0], dy = last[1] - first[1], len = Math.sqrt(dx * dx + dy * dy), max = 0, index = 0;
    for (var i = 1; i < points.length - 1; i++) {
      // Distancia al segmento, no a la recta: un punto que sobresale por un extremo (la punta de una «D» o una púa) a
      // menos de eps de la recta pero lejos del segmento se perdía (hasta 1,3 px de contorno sin piezas).
      var t = len > 1e-9 ? Math.max(0, Math.min(1, ((points[i][0] - first[0]) * dx + (points[i][1] - first[1]) * dy) / (len * len))) : 0;
      var d = Math.sqrt(dist2(points[i], [first[0] + t * dx, first[1] + t * dy]));
      if (d > max) { max = d; index = i; }
    }
    if (max <= eps) return [first, last];
    return simplify(points.slice(0, index + 1), eps).slice(0, -1).concat(simplify(points.slice(index), eps));
  }

  // Contorno cerrado limpio: sin puntos repetidos ni colineales, en sentido positivo.
  function selfCrossing(p) {
    var n = p.length;
    if (n < 4 || n > 2000) return false;
    var hit = function (a, b, c, d) {
      var d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
      return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
    };
    for (var i = 0; i < n; i++) {
      var a = p[i], b = p[(i + 1) % n], x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
      for (var j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        var c = p[j], d = p[(j + 1) % n];
        if (Math.max(c[0], d[0]) < x0 || Math.min(c[0], d[0]) > x1 || Math.max(c[1], d[1]) < y0 || Math.min(c[1], d[1]) > y1) continue;
        if (hit(a, b, c, d)) return [i, j];
      }
    }
    return false;
  }
  // Trazado que se cruza (un Bézier con tiradores largos hace un lazo; una figura en 8): se parte en cada cruce y se
  // queda cada lóbulo, como los rellena After (regla no nula). Antes se usaba el casco convexo y se perdían puntas de
  // 7 px o se rellenaban huecos. Si hay demasiados cruces, se deja como estaba (casco, con aviso).
  function uncross(poly) {
    if (poly.length > 2000) return [poly];
    var todo = [poly], out = [], guard = 0;
    while (todo.length) {
      var p = todo.pop(), hitAt = selfCrossing(p);
      if (!hitAt) { if (p.length >= 3 && Math.abs(area(p)) > 1e-9) out.push(p); continue; }
      if (++guard > 64) return [poly];
      var i = hitAt[0], j = hitAt[1], n = p.length, a = p[i], b = p[(i + 1) % n], c = p[j], d = p[(j + 1) % n];
      var den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]), t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den;
      var x = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      todo.push(p.slice(0, i + 1).concat([x], p.slice(j + 1)), [x].concat(p.slice(i + 1, j + 1)));
    }
    return out.length ? out : [poly];
  }
  // Si simplificar crea un cruce (un tramo fino de una letra), se reintenta con menos simplificación antes del casco.
  function clean(poly, eps) {
    var out = cleanOnce(poly, eps);
    if (out.crossed && eps > 0) { var finer = cleanOnce(poly, eps / 3); if (!finer.crossed) return finer; finer = cleanOnce(poly, 0); if (!finer.crossed) return finer; }
    return out;
  }
  function cleanOnce(poly, eps) {
    var p = [], i;
    for (i = 0; i < poly.length; i++) {
      var v = [Number(poly[i][0]), Number(poly[i][1])];
      if (!isFinite(v[0]) || !isFinite(v[1])) continue;
      // Solo se quitan repetidos exactos: soldar a 0,6 px antes de simplificar se comía las esquinas de los contornos en
      // escalera (peldaños de 0,59 px: la punta de una «D» quedaba 1,3 px fuera). Los lados cortos se quitan abajo.
      if (!p.length || dist2(p[p.length - 1], v) > 1e-6) p.push(v);
    }
    while (p.length > 2 && dist2(p[0], p[p.length - 1]) <= 1e-6) p.pop();
    if (p.length < 3) return [];
    if (eps > 0 && p.length > 8) {
      // Simplificación cerrada: se parte por el punto más lejano al primero.
      var far = 0, best = 0;
      for (i = 1; i < p.length; i++) { var d = dist2(p[0], p[i]); if (d > best) { best = d; far = i; } }
      p = simplify(p.slice(0, far + 1), eps).slice(0, -1).concat(simplify(p.slice(far).concat([p[0]]), eps).slice(0, -1));
    }
    var changed = true;
    while (changed && p.length > 3) {
      changed = false;
      for (i = 0; i < p.length && p.length > 3; i++) {
        var a = p[(i + p.length - 1) % p.length], b = p[i], c = p[(i + 1) % p.length];
        var lab = Math.sqrt(dist2(a, b)), lbc = Math.sqrt(dist2(b, c));
        if (Math.abs(cross(a, b, c)) <= 1e-3 * Math.max(1, lab * lbc) || lab < WELD || lbc < WELD) { p.splice(i, 1); changed = true; i--; }
      }
    }
    if (p.length < 3) return [];
    // Un trazado que se cruza (área neta casi nula, o dos lados no vecinos que se cortan: un Bézier con tiradores largos
    // hace bucles) se triangulaba mal y perdía lóbulos en silencio: se usa su casco convexo, con aviso.
    if (Math.abs(area(p)) < MIN_AREA || selfCrossing(p)) { var h = hull(p); if (h.length < 3 || Math.abs(area(h)) < MIN_AREA) return []; h.crossed = true; return h; }
    if (area(p) < 0) p.reverse();
    return p;
  }

  function hull(points) {
    var pts = points.map(function (q) { return [q[0], q[1]]; }).sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    if (pts.length < 3) return pts;
    var lower = [], upper = [], i;
    for (i = 0; i < pts.length; i++) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pts[i]) <= 0) lower.pop(); lower.push(pts[i]); }
    for (i = pts.length - 1; i >= 0; i--) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pts[i]) <= 0) upper.pop(); upper.push(pts[i]); }
    upper.pop(); lower.pop();
    return lower.concat(upper);
  }

  function pointInTriangle(p, a, b, c) {
    var d1 = cross(a, b, p), d2 = cross(b, c, p), d3 = cross(c, a, p);
    return d1 >= -1e-9 && d2 >= -1e-9 && d3 >= -1e-9;
  }

  // Triangulación por orejas (polígono simple, sentido positivo). Devuelve índices o null si el contorno se cruza.
  function triangulate(p) {
    var idx = [], tris = [], i;
    for (i = 0; i < p.length; i++) idx.push(i);
    var guard = 0;
    while (idx.length > 3 && guard++ < 10000) {
      var found = false;
      for (i = 0; i < idx.length; i++) {
        var ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length];
        var a = p[ia], b = p[ib], c = p[ic];
        if (cross(a, b, c) <= 1e-9) continue;
        var inside = false;
        for (var j = 0; j < idx.length; j++) {
          var k = idx[j];
          if (k === ia || k === ib || k === ic) continue;
          if (pointInTriangle(p[k], a, b, c)) { inside = true; break; }
        }
        if (inside) continue;
        tris.push([ia, ib, ic]); idx.splice(i, 1); found = true; break;
      }
      if (!found) {
        // Sin oreja: suele quedar un vértice alineado con sus vecinos (contornos trazados de píxeles). Se quita y se sigue;
        // antes el contorno válido acababa en el casco convexo con un falso aviso de «trazado cruzado» (una «u» rellena).
        var worst = -1, flat = Infinity;
        for (i = 0; i < idx.length; i++) { var f = Math.abs(cross(p[idx[(i + idx.length - 1) % idx.length]], p[idx[i]], p[idx[(i + 1) % idx.length]])); if (f < flat) { flat = f; worst = i; } }
        if (worst < 0 || flat > 1e-6 * Math.max(1, Math.abs(area(idx.map(function (q) { return p[q]; }))))) return null;
        idx.splice(worst, 1);
      }
    }
    if (idx.length === 3 && cross(p[idx[0]], p[idx[1]], p[idx[2]]) > 0) tris.push(idx.slice());
    return tris;
  }

  function isConvex(poly, p) {
    for (var i = 0, n = poly.length; i < n; i++) if (cross(p[poly[i]], p[poly[(i + 1) % n]], p[poly[(i + 2) % n]]) < -1e-9) return false;
    return true;
  }

  // Hertel-Mehlhorn: une triángulos vecinos mientras el resultado siga siendo convexo y quepa en Box2D.
  function mergeConvex(tris, p) {
    var pieces = tris.map(function (t) { return t.slice(); }), merged = true;
    while (merged) {
      merged = false;
      for (var a = 0; a < pieces.length && !merged; a++) {
        for (var b = a + 1; b < pieces.length && !merged; b++) {
          var A = pieces[a], B = pieces[b];
          if (A.length + B.length - 2 > MAX_VERTS) continue;
          for (var i = 0; i < A.length && !merged; i++) {
            var u = A[i], v = A[(i + 1) % A.length];
            for (var j = 0; j < B.length; j++) {
              if (B[j] === v && B[(j + 1) % B.length] === u) {
                // A recorre u→v, B recorre v→u: se cose B dentro de A.
                var join = A.slice(0, i + 1);
                for (var k = 2; k < B.length; k++) join.push(B[(j + k) % B.length]);
                join = join.concat(A.slice(i + 1));
                if (isConvex(join, p)) { pieces[a] = join; pieces.splice(b, 1); merged = true; }
                break;
              }
            }
          }
        }
      }
    }
    return pieces.map(function (q) { return q.map(function (k) { return p[k]; }); });
  }

  // Pieza convexa demasiado grande para Box2D: abanico desde el primer vértice.
  function splitLarge(poly) {
    if (poly.length <= MAX_VERTS) return [poly];
    var out = [], start = 1;
    while (start < poly.length - 1) {
      var end = Math.min(poly.length - 1, start + MAX_VERTS - 2);
      out.push([poly[0]].concat(poly.slice(start, end + 1)));
      start = end;
    }
    return out;
  }

  function contains(poly, pt) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      if (((poly[i][1] > pt[1]) !== (poly[j][1] > pt[1])) && (pt[0] < (poly[j][0] - poly[i][0]) * (pt[1] - poly[i][1]) / (poly[j][1] - poly[i][1]) + poly[i][0])) inside = !inside;
    }
    return inside;
  }

  // Contornos (posiblemente cóncavos, con agujeros) → piezas convexas. Los agujeros se rellenan.
  // Contorno «pellizcado» (pasa dos veces por el mismo vértice: una muesca de un píxel unida en diagonal, dos zonas que se
  // tocan por una esquina): se parte en lazos simples. Los lazos con la orientación contraria son muescas o agujeros, que
  // se rellenan igualmente; sin partir, la triangulación fallaba y la letra acababa en su casco convexo.
  function splitPinches(poly) {
    var key = function (v) { return Math.round(v[0] * 1000) + ',' + Math.round(v[1] * 1000); };
    for (var i = 0; i < poly.length; i++) for (var j = i + 1; j < poly.length; j++) if (key(poly[i]) === key(poly[j])) {
      var inner = poly.slice(i, j), outer = poly.slice(0, i).concat(poly.slice(j));
      return splitPinches(outer).concat(splitPinches(inner));
    }
    return poly.length >= 3 ? [poly] : [];
  }
  function unpinch(contours) {
    var out = [];
    contours.forEach(function (c) {
      var loops = splitPinches(c);
      // Un único lazo: el resto eran púas de ida y vuelta (área nula) que el trazado deja en un píxel tocado por la esquina.
      if (loops.length < 2) { out.push(loops.length ? loops[0] : c); return; }
      var main = loops.reduce(function (b, l) { return Math.abs(area(l)) > Math.abs(area(b)) ? l : b; }), sign = area(main) >= 0;
      loops.forEach(function (l) { if ((area(l) >= 0) === sign && Math.abs(area(l)) > 1e-9) out.push(l); });
    });
    return out;
  }
  function decompose(contours, tolerance) {
    contours = unpinch(contours);
    contours = [].concat.apply([], contours.map(function (c) { return uncross(c.map(function (v) { return [Number(v[0]), Number(v[1])]; })); }));
    var cleaned = [], pieces = [], warnings = [];
    for (var i = 0; i < contours.length; i++) {
      // Tolerancia de simplificación: 0,75 px, pero nunca más del 4 % del tamaño del contorno (una «%» de 8 px perdía sus
      // círculos, que quedaban en triángulos con 3 px de hueco).
      var src = contours[i], x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (var v = 0; v < src.length; v++) { x0 = Math.min(x0, src[v][0]); x1 = Math.max(x1, src[v][0]); y0 = Math.min(y0, src[v][1]); y1 = Math.max(y1, src[v][1]); }
      var tol = Math.min(tolerance === undefined ? 0.75 : tolerance, 0.04 * Math.max(x1 - x0, y1 - y0));
      var c = clean(src, tol); if (c.crossed) warnings.push('contorno-cruzado'); if (c.length) cleaned.push(c);
    }
    cleaned.sort(function (a, b) { return Math.abs(area(b)) - Math.abs(area(a)); });
    var outers = [];
    for (i = 0; i < cleaned.length; i++) {
      var hole = false;
      for (var j = 0; j < outers.length; j++) {
        var inside = 0; for (var k = 0; k < cleaned[i].length; k++) if (contains(outers[j], cleaned[i][k])) inside++;
        if (inside === cleaned[i].length) { hole = true; break; }
      }
      if (!hole) outers.push(cleaned[i]);
    }
    for (i = 0; i < outers.length; i++) {
      var p = outers[i], tris = triangulate(p), convex;
      if (tris) convex = mergeConvex(tris, p);
      else { convex = [hull(p)]; warnings.push('contorno-cruzado'); }
      for (j = 0; j < convex.length; j++) {
        var parts = splitLarge(convex[j]);
        for (k = 0; k < parts.length; k++) { var q = parts[k]; if (q.length >= 3 && Math.abs(area(q)) >= MIN_AREA * 0.25) pieces.push(q); }
      }
    }
    return { pieces: pieces, warnings: warnings };
  }

  // Curvas muy densas (círculos pequeños con 24+ puntos): se quitan puntos mientras ningún punto original se aleje más de
  // eps del trazado nuevo. Menos piezas = menos contactos; el contorno visible cambia ≤ eps.
  var STROKE_EPS = 0.3;
  function segDist(p, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
    var x = a[0] + dx * t - p[0], y = a[1] + dy * t - p[1]; return Math.sqrt(x * x + y * y);
  }
  function coarsen(pts, closed, eps) {
    if (pts.length < (closed ? 8 : 4)) return pts;
    var src = closed ? pts.concat([pts[0]]) : pts, out = [src[0]], i = 0;
    while (i < src.length - 1) {
      var j = i + 1;
      while (j + 1 < src.length) {
        var ok = true;
        for (var k = i + 1; k <= j && ok; k++) if (segDist(src[k], src[i], src[j + 1]) > eps) ok = false;
        if (!ok) break;
        j++;
      }
      out.push(src[j]); i = j;
    }
    if (closed) out.pop();
    return out.length >= (closed ? 3 : 2) ? out : pts;
  }

  // Trazo: cada segmento se convierte en una caja del grosor del trazo. En las uniones se alarga medio grosor para
  // cubrir la esquina (como la unión en inglete de After); en los extremos de un trazado abierto no (remate plano).
  function strokeBoxes(paths, thickness) {
    var out = [];
    for (var i = 0; i < paths.length; i++) {
      var pts = paths[i].points, closed = !!paths[i].closed, h = Math.max(1, paths[i].thickness || thickness) / 2;
      // Puntos casi repetidos (curvas muy densas) se funden para no crear cajas diminutas.
      var clean = [];
      for (var c = 0; c < pts.length; c++) if (!clean.length || dist2(clean[clean.length - 1], pts[c]) > 0.25) clean.push(pts[c]);
      if (closed && clean.length > 2 && dist2(clean[0], clean[clean.length - 1]) <= 0.25) clean.pop();
      clean = coarsen(clean, closed, Math.min(STROKE_EPS, h / 2));
      var n = clean.length, count = closed ? n : n - 1;
      for (var s = 0; s < count; s++) {
        var a = clean[s], b = clean[(s + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.sqrt(dx * dx + dy * dy);
        if (len < 0.5) continue;
        var ux = dx / len, uy = dy / len, nx = -uy * h, ny = ux * h;
        var ea = closed || s > 0 ? h : 0, eb = closed || s < count - 1 ? h : 0;
        var q = [[a[0] - ux * ea + nx, a[1] - uy * ea + ny], [a[0] - ux * ea - nx, a[1] - uy * ea - ny], [b[0] + ux * eb - nx, b[1] + uy * eb - ny], [b[0] + ux * eb + nx, b[1] + uy * eb + ny]];
        out.push(area(q) < 0 ? q.reverse() : q);
      }
    }
    return out;
  }

  // Trazo cerrado y convexo sin relleno (un aro): datos para sellarlo si su hueco es demasiado pequeño para que entre nada.
  // Un aro de N segmentos son N piezas, y dos aros que se tocan crean hasta N² contactos (P1: emisores de aros de 3 px).
  function ringInfo(shape) {
    if (!shape.paths || shape.paths.length !== 1 || !shape.paths[0].closed) return null;
    var pts = shape.paths[0].points, t = Math.max(1, shape.paths[0].thickness || shape.thickness);
    if (!pts || pts.length < 3) return null;
    var hp = hull(pts), a = Math.abs(area(pts));
    if (hp.length < 3 || a < Math.abs(area(hp)) * 0.98) return null; // cóncavo: se deja hueco
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (var i = 0; i < pts.length; i++) { x0 = Math.min(x0, pts[i][0]); x1 = Math.max(x1, pts[i][0]); y0 = Math.min(y0, pts[i][1]); y1 = Math.max(y1, pts[i][1]); }
    return { path: hp, thickness: t, opening: Math.min(x1 - x0, y1 - y0) - t, outer: Math.min(x1 - x0, y1 - y0) + t };
  }

  // Tamaño mínimo con el que un cuerpo podría meterse por un hueco: un aro rígido no entra por un hueco menor que él.
  // Para el resto, la anchura mínima de su envolvente convexa (calibre): por un hueco más estrecho no pasa entero.
  function fitSize(built) {
    if (built.ring) return built.ring.outer;
    var pts = [], i, k;
    if (built.circle) { var c = built.circle; for (k = 0; k < 16; k++) pts.push([c.x + c.r * Math.cos(k * Math.PI / 8), c.y + c.r * Math.sin(k * Math.PI / 8)]); }
    for (i = 0; i < built.pieces.length; i++) for (k = 0; k < built.pieces[i].length; k++) pts.push(built.pieces[i][k]);
    var h = pts.length >= 3 ? hull(pts) : [], best = Infinity;
    if (h.length < 3) return thickness(built);
    for (i = 0; i < h.length; i++) {
      var a = h[i], b = h[(i + 1) % h.length], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.sqrt(dx * dx + dy * dy), far = 0;
      if (len < 1e-9) continue;
      for (k = 0; k < h.length; k++) far = Math.max(far, Math.abs((h[k][0] - a[0]) * dy - (h[k][1] - a[1]) * dx) / len);
      best = Math.min(best, far);
    }
    return isFinite(best) ? best : thickness(built);
  }

  // Sella el aro: el contorno exterior relleno, con la densidad rebajada para conservar la masa del aro.
  function sealRing(built) {
    // El aro es convexo: su contorno exterior es la envolvente de las piezas del trazo (con las esquinas en inglete).
    var all = []; built.pieces.forEach(function (q) { all = all.concat(q); });
    var filled = decompose([hull(all)], 0);
    if (!filled.pieces.length) return built;
    var ringArea = 0, fullArea = 0;
    built.pieces.forEach(function (q) { ringArea += Math.abs(area(q)); });
    filled.pieces.forEach(function (q) { fullArea += Math.abs(area(q)); });
    return { pieces: filled.pieces, warnings: built.warnings, sealed: true, densityScale: Math.min(1, ringArea / Math.max(1e-9, fullArea)) };
  }

  // ---------- Formas → fixtures ----------
  // shape: {kind:'circle', x,y,r} | {kind:'box', x,y,w,h} | {kind:'poly', contours:[...]} | {kind:'stroke', paths:[{points,closed}], thickness}
  function orientedBox(contours) {
    var pts = [], i, mx = 0, my = 0;
    contours.forEach(function (c) { (c || []).forEach(function (p) { if (isFinite(p[0]) && isFinite(p[1])) pts.push([+p[0], +p[1]]); }); });
    if (pts.length < 2) return null;
    for (i = 0; i < pts.length; i++) { mx += pts[i][0]; my += pts[i][1]; }
    mx /= pts.length; my /= pts.length;
    var sxx = 0, syy = 0, sxy = 0;
    for (i = 0; i < pts.length; i++) { var dx = pts[i][0] - mx, dy = pts[i][1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    var th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(th), uy = Math.sin(th), a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (i = 0; i < pts.length; i++) { var qx = pts[i][0] - mx, qy = pts[i][1] - my, a = qx * ux + qy * uy, b = -qx * uy + qy * ux; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
    if (a1 - a0 < 1e-6 && b1 - b0 < 1e-6) return null;
    if (a1 - a0 < 1) { var ca = (a0 + a1) / 2; a0 = ca - 0.5; a1 = ca + 0.5; }
    if (b1 - b0 < 1) { var cb = (b0 + b1) / 2; b0 = cb - 0.5; b1 = cb + 0.5; }
    var at = function (a, b) { return [mx + a * ux - b * uy, my + a * uy + b * ux]; };
    return [at(a0, b0), at(a1, b0), at(a1, b1), at(a0, b1)];
  }

  function buildPieces(shape) {
    if (!shape) throw Error('Cuerpo sin forma.');
    if (shape.kind === 'circle') return { circle: { x: shape.x || 0, y: shape.y || 0, r: Math.max(0.5, shape.r) }, pieces: [], warnings: [] };
    if (shape.kind === 'box') {
      var x = shape.x || 0, y = shape.y || 0, w = Math.max(1, shape.w) / 2, hh = Math.max(1, shape.h) / 2;
      return { pieces: [[[x - w, y - hh], [x + w, y - hh], [x + w, y + hh], [x - w, y + hh]]], warnings: [] };
    }
    if (shape.kind === 'stroke') return { pieces: strokeBoxes(shape.paths, shape.thickness), warnings: [], ring: ringInfo(shape) };
    var res = decompose(shape.contours || [], shape.tolerance);
    // Relleno con trazo (o máscara expandida): se añaden las cajas del trazo, que sobresalen medio grosor.
    if (shape.strokes && shape.strokes.paths && shape.strokes.paths.length) res.pieces = res.pieces.concat(strokeBoxes(shape.strokes.paths, shape.strokes.thickness));
    // Una forma visible demasiado fina para trocearla («/» de 14 px, 0,4 px de grosor) se quedaba sin piezas y el cuerpo
    // desaparecía de la simulación: se usa su caja orientada (eje principal), de al menos 1 px de grosor.
    if (!res.pieces.length) {
      // Una caja por contorno («:» son dos puntos, no una barra), sin los agujeros (contornos dentro de otro mayor).
      var cs = (shape.contours || []).filter(function (c) { return c && c.length >= 3 && Math.abs(area(c)) >= 0.25; }), visible = 0;
      cs.forEach(function (c) { visible += Math.abs(area(c)); });
      if (visible >= 0.5) cs.forEach(function (c) {
        var a = Math.abs(area(c)), hole = cs.some(function (o) { return o !== c && Math.abs(area(o)) > a && contains(o, c[0]); });
        var ob = hole ? null : orientedBox([c]); if (ob) res.pieces.push(ob);
      });
    }
    return res;
  }

  function scalePieces(built, s) {
    if (s === 1) return built;
    return {
      circle: built.circle ? { x: built.circle.x * s, y: built.circle.y * s, r: built.circle.r * s } : null,
      pieces: built.pieces.map(function (q) { return q.map(function (v) { return [v[0] * s, v[1] * s]; }); }),
      warnings: built.warnings
    };
  }

  // Box2D añade una piel de polygonRadius alrededor de cada polígono: se encoge la pieza lo mismo
  // para que los objetos se toquen exactamente por su contorno visible.
  function inset(q, d) {
    var n = q.length, lines = [], out = [], i;
    for (i = 0; i < n; i++) {
      var a = q[i], b = q[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-9) return q;
      var nx = -dy / len, ny = dx / len; // interior a la izquierda en sentido positivo
      lines.push([a[0] + nx * d, a[1] + ny * d, dx, dy]);
    }
    for (i = 0; i < n; i++) {
      var L1 = lines[(i + n - 1) % n], L2 = lines[i], den = L1[2] * L2[3] - L1[3] * L2[2];
      if (Math.abs(den) < 1e-12) return q;
      var t = ((L2[0] - L1[0]) * L2[3] - (L2[1] - L1[1]) * L2[2]) / den;
      var v = [L1[0] + L1[2] * t, L1[1] + L1[3] * t], o = q[i], mx = v[0] - o[0], my = v[1] - o[1], m = Math.sqrt(mx * mx + my * my);
      // En una punta afilada el desplazamiento crece mucho (d / sin(ángulo/2)) y la piel redonda no lo recupera:
      // la punta se mete solo la piel, para que el borde siga llegando hasta el pico visible.
      if (m > d * 1.5) v = [o[0] + mx / m * d, o[1] + my / m * d];
      out.push(v);
    }
    return Math.abs(area(out)) > Math.abs(area(q)) * 0.25 && area(out) > 0 ? out : q;
  }

  // Grosor mínimo de una forma (px): lo que un cuerpo puede avanzar por subpaso sin riesgo de atravesar a otro.
  // Extensión máxima (px): un cuerpo es «compacto» si no es mucho más largo que grueso.
  function span(built) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    if (built.circle) { x0 = built.circle.x - built.circle.r; x1 = built.circle.x + built.circle.r; y0 = built.circle.y - built.circle.r; y1 = built.circle.y + built.circle.r; }
    for (var i = 0; i < built.pieces.length; i++) for (var k = 0; k < built.pieces[i].length; k++) { var v = built.pieces[i][k]; x0 = Math.min(x0, v[0]); x1 = Math.max(x1, v[0]); y0 = Math.min(y0, v[1]); y1 = Math.max(y1, v[1]); }
    return isFinite(x0) ? Math.max(x1 - x0, y1 - y0) : 1;
  }
  function thickness(built) {
    var t = Infinity;
    if (built.circle) t = built.circle.r * 2;
    for (var i = 0; i < built.pieces.length; i++) {
      var q = built.pieces[i], minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (var k = 0; k < q.length; k++) { minX = Math.min(minX, q[k][0]); maxX = Math.max(maxX, q[k][0]); minY = Math.min(minY, q[k][1]); maxY = Math.max(maxY, q[k][1]); }
      t = Math.min(t, maxX - minX, maxY - minY);
    }
    return isFinite(t) ? Math.max(0.5, t) : 1;
  }

  function attach(body, built, material) {
    var def = { density: Math.max(0.0001, material.density === undefined ? 1 : material.density), friction: Math.max(0, material.friction === undefined ? 0.4 : material.friction), restitution: Math.min(1, Math.max(0, material.restitution === undefined ? 0.2 : material.restitution)) };
    var n = 0;
    if (built.densityScale) def.density *= built.densityScale;
    if (built.circle) { body.createFixture(new planck.Circle(Vec2(built.circle.x / PPM, built.circle.y / PPM), built.circle.r / PPM), def); n++; }
    // Aro de un grupo (ver create): el trazo choca con todo menos con los aros del grupo; entre ellos, el contorno lleno sin masa.
    if (built.shell) {
      def.filterCategoryBits = RING_HOLLOW; def.filterMaskBits = 0xFFFF & ~(RING_HOLLOW | RING_SOLID);
      addPieces(body, built.shell, { density: 0, friction: def.friction, restitution: def.restitution, filterCategoryBits: RING_SOLID, filterMaskBits: RING_SOLID });
    }
    n += addPieces(body, built.pieces, def);
    ownRestitution(body);
    return n;
  }
  // El rebote se aplica aparte (ver create): Box2D resuelve el contacto sin rebote y guardamos la restitución del material.
  function ownRestitution(body) {
    for (var f = body.getFixtureList(); f; f = f.getNext()) if (f.gravedadE === undefined) { f.gravedadE = f.getRestitution(); f.setRestitution(0); }
  }
  var RING_SOLID = 2, RING_HOLLOW = 4;
  // Vértices alineados o casi repetidos: el cálculo de envolvente de planck entra en un bucle sin fin con tres o más
  // puntos alineados (letras con trazos rectos partidos en varios vértices: «X» de DejaVu Serif colgaba 5 s y rompía con
  // «Invalid array length»). Se quitan antes de crear la pieza; la forma no cambia (están sobre el mismo lado).
  function tidy(q) {
    var out = q.slice(), changed = true;
    while (changed && out.length >= 3) {
      changed = false;
      for (var i = 0; i < out.length && out.length >= 3; i++) {
        var a = out[(i + out.length - 1) % out.length], b = out[i], c = out[(i + 1) % out.length];
        var abx = b[0] - a[0], aby = b[1] - a[1], bcx = c[0] - b[0], bcy = c[1] - b[1];
        var cross = abx * bcy - aby * bcx, lab = Math.sqrt(abx * abx + aby * aby), lbc = Math.sqrt(bcx * bcx + bcy * bcy);
        // Casi repetido (planck funde puntos a menos de 0,25 px) o sobre la recta de sus vecinos (desvío < 0,01 px).
        if (lbc < 0.3 || Math.abs(cross) <= 0.01 * (lab + lbc)) { out.splice(i, 1); changed = true; i--; }
      }
    }
    return out;
  }
  function addPieces(body, pieces, def) {
    var n = 0;
    for (var i = 0; i < pieces.length; i++) {
      var q = pieces[i];
      if (area(q) < 0) q = q.slice().reverse();
      q = tidy(inset(q, SKIN));
      // Astilla que se queda en una aguja (dos vértices: un trazo finísimo de una letra pequeña). Antes se descartaba y esa
      // parte atravesaba el suelo (el brazo de una «¥» de Inter Thin de 12 px, 5 px dentro); ahora es una caja fina.
      if (q.length === 2) {
        var ndx = q[1][0] - q[0][0], ndy = q[1][1] - q[0][1], nl = Math.sqrt(ndx * ndx + ndy * ndy);
        if (nl < 1) continue;
        var ox = -ndy / nl * 0.3, oy = ndx / nl * 0.3;
        q = [[q[0][0] + ox, q[0][1] + oy], [q[0][0] - ox, q[0][1] - oy], [q[1][0] - ox, q[1][1] - oy], [q[1][0] + ox, q[1][1] + oy]];
        if (area(q) < 0) q.reverse();
      }
      if (q.length < 3) continue;
      var verts = [];
      for (var k = 0; k < q.length; k++) verts.push(Vec2(q[k][0] / PPM, q[k][1] / PPM));
      var h = hull(q);
      if (h.length < 3 || Math.abs(area(h)) < MIN_AREA * 0.25) continue;
      body.createFixture(new planck.Polygon(verts), def); n++;
    }
    return n;
  }

  // Densidades de los cuerpos que se mueven (dinámicos y partículas): calidad mínima y límite de relación.
  // 150:1 medido con impactos: un aro 145× más denso que cae a 950 px/s sobre una letra la dejaba 7 px dentro para siempre
  // desde 400:1, y un aro grueso sobre un trazo en U, 16 px desde ~190:1 (en pilas quietas aguantaba 1000:1).
  var MAX_RATIO = 150, STEPS = [120, 240, 480, 960];
  function massPlan(scene) {
    var ds = [];
    (scene.bodies || []).forEach(function (b) { if (b.type === 'dynamic') ds.push(density(b.material)); });
    (scene.emitters || []).forEach(function (e) { if (!e.max) return; (e.materials || [e.material]).forEach(function (m) { ds.push(density(m)); }); });
    // Límite de relación: 150:1 con la gravedad terrestre y proporcionalmente menos con más gravedad.
    var g = Math.abs((scene.world && scene.world.gravity !== undefined) ? scene.world.gravity : 980), limit = Math.max(50, MAX_RATIO * Math.min(1, 980 / Math.max(1, g)));
    var max = ds.length ? Math.max.apply(null, ds) : 1, min = ds.length ? Math.min.apply(null, ds) : 1, raw = max / min, floor = max / limit, ratio = Math.min(raw, limit);
    // Con el límite en 150:1 el tramo de 960 debe empezar antes (60:1): dos letras de 115:1 a 240 pasos/s quedaban 11 px
    // una dentro de otra.
    var base = ratio <= 10 ? 0 : ratio <= 40 ? 120 : ratio <= 60 ? 240 : 960;
    // Umbrales medidos con la gravedad terrestre: la penetración crece con g·dt², así que con más gravedad hacen falta más pasos.
    var need = base * Math.max(1, Math.sqrt(g / 980)), hz = 0;
    if (base) { hz = 960; for (var q = 0; q < STEPS.length; q++) if (STEPS[q] >= need) { hz = STEPS[q]; break; } }
    return { ratio: ratio, raw: raw, hz: hz, clamped: raw > limit * 1.0001, limit: limit, material: function (m) { m = m || {}; var d = density(m); if (d >= floor) return m; var c = {}; for (var k in m) c[k] = m[k]; c.density = floor; return c; } };
  }
  function thinWallHz(scene, pending) {
    var thin = Infinity, speed = 0;
    for (var i = 0; i < pending.length; i++) {
      var b = pending[i].def;
      if (b.type !== 'dynamic') continue;
      if (b.velocity) speed = Math.max(speed, Math.sqrt((b.velocity.x || 0) * (b.velocity.x || 0) + (b.velocity.y || 0) * (b.velocity.y || 0)));
      // Grosor de la pared: el del trazo si la forma es hueca; si está rellena (aunque tenga trazo), su anchura mínima
      // (un rectángulo relleno con trazo de 8 px no es una pared fina; una barra de 3 px sí).
      var t = b.shape && b.shape.kind === 'stroke' ? thickness(pending[i].built) : Math.max(thickness(pending[i].built), fitSize(pending[i].built));
      if (span(pending[i].built) > 3 * t) thin = Math.min(thin, t);
    }
    (scene.emitters || []).forEach(function (e) { if (!e.max || !e.track) return; e.track.forEach(function (f) { speed = Math.max(speed, Math.abs(f[4] || 0) * (1 + (e.speedVariation || 0))); }); });
    // También la velocidad que da la caída dentro de la composición: un cuerpo que cae sobre un trazo en U de 8 px lo
    // atravesaba apretado por otro (calidad 480) aunque nada empezara rápido.
    var g = Math.abs((scene.world && scene.world.gravity !== undefined) ? scene.world.gravity : 980);
    if (isFinite(thin) && thin < 12 && pending.length > 1) speed = Math.max(speed, Math.sqrt(2 * g * Math.max(scene.width || 0, scene.height || 0)));
    if (!isFinite(thin) || speed <= 0) return { hz: 0, thickness: thin, speed: speed };
    return { hz: Math.min(960, Math.ceil(2 * speed / thin)), thickness: thin, speed: speed };
  }
  function maxRestitution(scene) {
    var e = 0;
    (scene.bodies || []).forEach(function (b) { if (b.material && b.material.restitution > e) e = b.material.restitution; });
    (scene.emitters || []).forEach(function (em) { (em.materials || [em.material]).forEach(function (m) { if (m && m.restitution > e) e = m.restitution; }); });
    return Math.min(1, e);
  }
  function density(m) { return Math.max(0.0001, m && m.density !== undefined ? m.density : 1); }
  // Velocidad máxima con causa física (px/s): impulsos iniciales, emisores, el doble de la capa animada más rápida (rebotar
  // contra una pala que se mueve) y lo que pueden acelerar la gravedad y todas las fuerzas juntas durante la escena.
  // Un cuerpo unido a la vez a una capa animada y a otra restricción (el mundo, el suelo) no puede cumplir las dos y Box2D
  // respondía con impulsos sin límite (saltos de 40000 px en un fotograma). Por encima del doble de este valor se recorta.
  function reach(built) {
    var r = built.circle ? Math.sqrt(built.circle.x * built.circle.x + built.circle.y * built.circle.y) + built.circle.r : 0;
    for (var i = 0; i < built.pieces.length; i++) for (var k = 0; k < built.pieces[i].length; k++) { var v = built.pieces[i][k]; r = Math.max(r, Math.sqrt(v[0] * v[0] + v[1] * v[1])); }
    return r;
  }
  function speedLimit(scene, pending, fps) {
    var v0 = 0, kin = 0, acc = Math.abs((scene.world && scene.world.gravity !== undefined) ? scene.world.gravity : 980);
    for (var i = 0; i < pending.length; i++) {
      var b = pending[i].def;
      if (b.velocity) v0 = Math.max(v0, Math.sqrt((b.velocity.x || 0) * (b.velocity.x || 0) + (b.velocity.y || 0) * (b.velocity.y || 0)));
      if (b.type === 'kinematic' && b.track) {
        var r = pending[i].built ? reach(pending[i].built) : 0;
        for (var k = 1; k < b.track.length; k++) {
          var a = b.track[k - 1], c = b.track[k];
          kin = Math.max(kin, (Math.sqrt((c[0] - a[0]) * (c[0] - a[0]) + (c[1] - a[1]) * (c[1] - a[1])) + Math.abs(rad(c[2] - a[2])) * r) * fps);
        }
      }
    }
    (scene.emitters || []).forEach(function (e) { if (!e.max || !e.track) return; e.track.forEach(function (f) { v0 = Math.max(v0, Math.abs(f[4] || 0) * (1 + (e.speedVariation || 0))); }); });
    (scene.forces || []).forEach(function (f) { var m = 0; (f.track || []).forEach(function (t) { m = Math.max(m, Math.abs(t[3] || 0)); }); acc += m; });
    var legit = v0 + 2 * kin + acc * (scene.frames || 1) / fps;
    return 2 * legit + 2000;
  }

  // ---------- Utilidades ----------
  function rng(seed) {
    var a = (seed >>> 0) || 1;
    return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function at(track, k) { return track[Math.max(0, Math.min(track.length - 1, k))]; }
  function rad(d) { return d * Math.PI / 180; }
  function round(v, d) { var m = Math.pow(10, d); return Math.round(v * m) / m; }

  // ---------- Simulación ----------
  // Ejecuta por tramos para que el panel pueda mostrar el progreso: run() devuelve un objeto con step(n).
  function create(scene) {
    var fps = scene.fps, frames = Math.max(1, Math.round(scene.frames)), dtFrame = 1 / fps;
    var w = scene.world || {}, warnings = [], hz = Math.max(60, Math.min(960, w.quality || 240));
    // Relación de masas: Box2D apila mal cuerpos de densidades muy distintas. Se sube la calidad lo justo (medido:
    // ≤1 px de penetración) y, por encima de 150:1, que Box2D no resuelve en un choque, se limita la relación.
    var pending = (scene.bodies || []).map(function (b) {
      var built = buildPieces(b.shape);
      if (built.warnings.length) warnings.push({ id: b.id, code: built.warnings[0] });
      return { def: b, built: built, body: null, record: null };
    });
    // Aros pequeños: si ningún cuerpo que se mueve cabe por su hueco, se sellan (mismo resultado, muchos menos contactos).
    var emitterBuilt = (scene.emitters || []).map(function (e) { return (e.shapes || [e.shape]).map(buildPieces); });
    var smallest = Infinity;
    pending.forEach(function (p) { if (p.def.type !== 'static') smallest = Math.min(smallest, fitSize(p.built)); });
    emitterBuilt.forEach(function (list) { list.forEach(function (b) { smallest = Math.min(smallest, fitSize(b)); }); });
    function seal(b) { return b.ring && b.ring.opening < smallest ? sealRing(b) : b; }
    pending.forEach(function (p) { p.built = seal(p.built); });
    emitterBuilt = emitterBuilt.map(function (list) { return list.map(seal); });
    // Los aros que quedan huecos (algo pequeño cabe dentro) forman un grupo si ninguno cabe por el hueco de otro del grupo:
    // entre ellos chocan por el contorno lleno y con lo demás por el trazo. Mismo resultado, sin los N² contactos.
    var rings = [];
    pending.forEach(function (p) { if (p.built.ring && !p.built.sealed) rings.push(p.built); });
    emitterBuilt.forEach(function (list) { list.forEach(function (b) { if (b.ring && !b.sealed) rings.push(b); }); });
    for (var changed = true; changed && rings.length;) {
      var minOuter = Math.min.apply(null, rings.map(function (b) { return b.ring.outer; }));
      var keep = rings.filter(function (b) { return b.ring.opening < minOuter; });
      changed = keep.length !== rings.length; rings = keep;
    }
    rings.forEach(function (b) { var solid = sealRing(b); if (solid.sealed) b.shell = solid.pieces; });
    var masses = massPlan(scene), fixedQuality = !!w.fixedQuality; // fixedQuality: solo para mediciones
    if (!fixedQuality && masses.hz > hz) { warnings.push({ id: null, code: 'calidad-subida', hz: masses.hz, from: hz, ratio: masses.ratio }); hz = masses.hz; }
    // Paredes dinámicas finas (anillos, tablas, vasos que se mueven) frente a cuerpos o partículas rápidos: el solucionador
    // puede apretar un cuerpo a través de la pared en un choque múltiple. Cada subpaso debe avanzar menos de medio grosor.
    var walls = thinWallHz(scene, pending);
    // Pared fina + un cuerpo mucho más pesado encima: no es la velocidad sino la presión la que la atraviesa (un trazo en U
    // de 8 px bajo un cuerpo 92× más denso dejaba otro cuerpo cruzado en la pared). Calidad máxima.
    if (walls.thickness < 12 && masses.ratio > 20) walls.hz = Math.max(walls.hz, 960);
    if (!fixedQuality && walls.hz > hz) { warnings.push({ id: null, code: 'calidad-paredes', hz: walls.hz, from: hz, thickness: walls.thickness, speed: walls.speed }); hz = walls.hz; }
    if (masses.clamped) warnings.push({ id: null, code: 'masa-limitada', ratio: masses.raw, limit: masses.limit });
    // Emisores que llenan más de lo que cabe: con suelo y lados, las partículas se apilan unas dentro de otras, el
    // resultado no sirve y cada paso cuesta muchísimo (miles de contactos). Se avisa antes de calcular.
    if (w.floor && w.sides && (scene.emitters || []).length) {
      var fill = 0, worst = null, worstArea = 0;
      (scene.emitters || []).forEach(function (e, i) {
        if (!e.max) return;
        var list = emitterBuilt[i], mean = 0;
        list.forEach(function (b) { var pts = []; if (b.circle) pts.push([b.circle.x - b.circle.r, b.circle.y - b.circle.r], [b.circle.x + b.circle.r, b.circle.y - b.circle.r], [b.circle.x + b.circle.r, b.circle.y + b.circle.r], [b.circle.x - b.circle.r, b.circle.y + b.circle.r]); b.pieces.forEach(function (q) { pts = pts.concat(q); }); mean += pts.length >= 3 ? Math.abs(area(hull(pts))) * (b.circle ? 0.785 : 1) : 0; });
        mean /= Math.max(1, list.length);
        var alive = e.max, k = (e.size || 1), rate = 0;
        (e.track || []).forEach(function (f) { rate = Math.max(rate, f[3] || 0); });
        if (e.lifetime > 0) alive = Math.min(alive, Math.ceil(rate * e.lifetime) + 1);
        var a = alive * mean * k * k * (1 + (e.sizeVariation || 0) * (e.sizeVariation || 0) / 3);
        fill += a; if (a > worstArea) { worstArea = a; worst = e.id; }
      });
      var room = scene.width * scene.height;
      if (fill > room * 0.8) warnings.push({ id: worst, code: 'particulas-no-caben', ratio: fill / room });
    }
    // Al menos 2 subpasos por fotograma: con 1 (calidad Rápida a 60 fps) un montón apretado de letras podía sacar una
    // partícula a través de la pared durante un fotograma (9 px fuera, 242° de giro, y volvía).
    // Rebotes muy elásticos (≥ 0,8): con 2 subpasos por fotograma Box2D devuelve algo de energía de más en cada bote (+2 %
    // de altura por rebote, acumulado: la pelota subía cada vez más). Con 4 o más queda en ±0,5 %.
    var bouncy = Math.max(w.wallBounce || 0, maxRestitution(scene));
    if (!fixedQuality && bouncy >= 0.8 && hz < 4 * fps) { warnings.push({ id: null, code: 'calidad-rebote', hz: Math.ceil(4 * fps), from: hz, restitution: bouncy }); hz = Math.ceil(4 * fps); }
    var sub = Math.max(2, Math.ceil(hz / fps)), dt = dtFrame / sub, vmax = speedLimit(scene, pending, fps) / PPM, governed = {};
    // Cuerpos que empiezan solapados: Box2D los separa hasta 0,2 m por subpaso, así que a más calidad más violento era el
    // «salto» (hasta 14000 px/s medidos). Se limita la corrección a 800 px/s, sea cual sea la calidad. Pilas: sin cambios.
    // El tope de planck es por iteración: se reparte entre las POS_ITERS iteraciones con la misma cuenta que con las 3 de
    // antes (si no, con 10 una cadena de cuerpos solapados al 90 % salía a 10 000 px/s).
    planck.Settings.maxLinearCorrection = Math.min(0.2, 800 / PPM * dt) * 3 / POS_ITERS;
    var g = (w.gravity === undefined ? 980 : w.gravity) / PPM, ga = rad(w.gravityAngle || 0);
    var world = new planck.World({ gravity: Vec2(-Math.sin(ga) * g, Math.cos(ga) * g) });
    var drag = Math.max(0, w.airDrag || 0), out = { frames: frames, fps: fps, bodies: {}, particles: [], contacts: {}, warnings: warnings };
    var ground = world.createBody({ type: 'static' }), byId = {};
    // Rebote en una pasada aparte (como Box2D 3): la restitución dentro del solucionador de Box2D 2.x, punto a punto, metía
    // energía en polígonos que giran (con rebote 0,97 un polígono acababa un 20 % por encima de donde empezó; con 1, un
    // 44 %). Antes de resolver se guarda la velocidad de acercamiento de cada punto; Box2D resuelve el choque sin rebote y
    // después se aplica el impulso justo para salir a e × esa velocidad, sin tirar nunca de los cuerpos.
    var gWorld = world.getGravity(), vThreshold = planck.Settings.velocityThreshold, stepId = 0, gLen = Math.sqrt(world.getGravity().x * world.getGravity().x + world.getGravity().y * world.getGravity().y);
    // Energía cinética (traslación + giro) de un cuerpo dinámico, en J (unidades de Box2D).
    function kinetic(b) { var v = b.getLinearVelocity(), w = b.getAngularVelocity(), m = b.getMass(), lc = b.getLocalCenter(), I = b.getInertia() - m * (lc.x * lc.x + lc.y * lc.y); return 0.5 * m * (v.x * v.x + v.y * v.y) + 0.5 * I * w * w; }
    function potential(b) { var c = b.getWorldCenter(); return -b.getMass() * (gWorld.x * c.x + gWorld.y * c.y); }
    function rememberKE(b) { if (b.isDynamic() && b.gravedadKEStep !== stepId) { b.gravedadKE = kinetic(b); b.gravedadKEStep = stepId; } }
    // Tras el subpaso: un cuerpo que ha rebotado contra algo fijo no acaba con más energía mecánica (cinética + potencial)
    // de la que tenía al empezarlo. El límite por contacto no bastaba: con dos contactos a la vez y el paso de impacto
    // (TOI) de Box2D, un trazo con rebote 1 salía del bote un 1,4 % más rápido y girando (28 px por encima de su salida).
    var bouncedBodies = [];
    function settleBounces() {
      for (var i = 0; i < bouncedBodies.length; i++) {
        var b = bouncedBodies[i];
        if (b.gravedadE0Step !== stepId || b.getJointList() || b.gravedadForced === stepId) continue;
        var other = false;
        for (var ce = b.getContactList(); ce && !other; ce = ce.next) if (ce.contact.isTouching() && !ce.other.isStatic()) other = true;
        if (other) continue;
        var ke = kinetic(b), room = b.gravedadE0 - potential(b);
        if (ke > room + 1e-9 && ke > 0) { var f = Math.sqrt(Math.max(0, room) / ke), v = b.getLinearVelocity(); b.setLinearVelocity(Vec2(v.x * f, v.y * f)); b.setAngularVelocity(b.getAngularVelocity() * f); }
      }
      bouncedBodies.length = 0;
    }
    world.on('pre-solve', function (contact) {
      var fA = contact.getFixtureA(), fB = contact.getFixtureB(), e = Math.max(fA.gravedadE || 0, fB.gravedadE || 0);
      contact.gravedadBounce = null;
      if (e <= 0) return;
      var wm = contact.getWorldManifold(null);
      if (!wm || !wm.points || !wm.points.length) return;
      var bA = fA.getBody(), bB = fB.getBody(), n = Vec2(wm.normal.x, wm.normal.y), pts = [];
      rememberKE(bA); rememberKE(bB);
      for (var i = 0; i < wm.points.length; i++) {
        var p = Vec2(wm.points[i].x, wm.points[i].y), vA = bA.getLinearVelocityFromWorldPoint(p), vB = bB.getLinearVelocityFromWorldPoint(p);
        pts.push({ p: p, vn: n.x * (vB.x - vA.x) + n.y * (vB.y - vA.y) });
      }
      contact.gravedadBounce = { e: e, n: n, pts: pts };
    });
    world.on('post-solve', function (contact, impulse) {
      var B = contact.gravedadBounce;
      if (!B) return;
      contact.gravedadBounce = null;
      var bA = contact.getFixtureA().getBody(), bB = contact.getFixtureB().getBody(), n = B.n, imp = impulse.normalImpulses, bounced = false;
      // Varias pasadas con impulso acumulado por punto: converge al reparto simultáneo entre los puntos (una caja que cae
      // plana rebota recta; aplicándolos de uno en uno la primera esquina se llevaba todo y la caja salía girando).
      var gn = ((bB.isDynamic() ? 1 : 0) - (bA.isDynamic() ? 1 : 0)) * (n.x * gWorld.x + n.y * gWorld.y) * dt, acc = [], live = [];
      for (var i = 0; i < B.pts.length; i++) {
        var pt = B.pts[i]; acc.push(0);
        if (pt.vn > -vThreshold || !(imp[i] > 0)) { live.push(null); continue; }
        var p = pt.p, rA = Vec2(p.x - bA.m_sweep.c.x, p.y - bA.m_sweep.c.y), rB = Vec2(p.x - bB.m_sweep.c.x, p.y - bB.m_sweep.c.y);
        var cA = rA.x * n.y - rA.y * n.x, cB = rB.x * n.y - rB.y * n.x, k = bA.m_invMass + bB.m_invMass + bA.m_invI * cA * cA + bB.m_invI * cB * cB;
        // El cuerpo pasa un subpaso parado en el contacto: se devuelve media gravedad del subpaso (Box2D 2.x devolvía la
        // entera y ganaba altura; sin nada se perdía un 2,8 % por bote a 12 fps).
        live.push(k > 0 ? { p: p, k: k, target: -B.e * (pt.vn + 0.5 * Math.min(0, gn)), low: -imp[i] } : null);
      }
      for (var it = 0; it < 8; it++) for (i = 0; i < live.length; i++) {
        var L = live[i]; if (!L) continue;
        var vA2 = bA.getLinearVelocityFromWorldPoint(L.p), vB2 = bB.getLinearVelocityFromWorldPoint(L.p), vn2 = n.x * (vB2.x - vA2.x) + n.y * (vB2.y - vA2.y);
        var next = Math.max(L.low, acc[i] + (L.target - vn2) / L.k), d = next - acc[i];
        if (Math.abs(d) < 1e-12) continue;
        acc[i] = next;
        bB.applyLinearImpulse(Vec2(n.x * d, n.y * d), L.p, true);
        bA.applyLinearImpulse(Vec2(-n.x * d, -n.y * d), L.p, true);
        bounced = true;
      }
      // Un cuerpo que rebota contra algo fijo no sale con más energía de la que traía (más lo que la gravedad le dio en el
      // subpaso): varias piezas tocando a la vez (un trazo en U, una letra) podían sumar giro y ganar altura en cada bote.
      if (!bounced) return;
      var dyn = bA.isDynamic() && !bB.isDynamic() ? bA : bB.isDynamic() && !bA.isDynamic() ? bB : null;
      if (!dyn || dyn.gravedadKEStep !== stepId) return;
      if (dyn.gravedadBounced !== stepId) { dyn.gravedadBounced = stepId; bouncedBodies.push(dyn); }
      var v = dyn.getLinearVelocity(), now = kinetic(dyn), allowed = dyn.gravedadKE + dyn.getMass() * gLen * Math.sqrt(v.x * v.x + v.y * v.y) * dt + 1e-12;
      if (now > allowed) { var k2 = Math.sqrt(allowed / now); dyn.setLinearVelocity(Vec2(v.x * k2, v.y * k2)); dyn.setAngularVelocity(dyn.getAngularVelocity() * k2); }
    });

    // Paredes en los bordes de la composición: cajas gruesas por fuera para que nada las atraviese.
    if (w.floor || w.sides || w.ceiling) {
      // Se apartan SKIN píxeles para que la piel de Box2D quede justo en el borde.
      var wall = world.createBody({ type: 'static' }), W = scene.width, H = scene.height, T = Math.max(W, H), o = SKIN;
      var boxes = [];
      if (w.floor) boxes.push([W / 2, H + T / 2 + o, W / 2 + T, T / 2]);
      if (w.ceiling) boxes.push([W / 2, -T / 2 - o, W / 2 + T, T / 2]);
      if (w.sides) { boxes.push([-T / 2 - o, H / 2, T / 2, H / 2 + T]); boxes.push([W + T / 2 + o, H / 2, T / 2, H / 2 + T]); }
      boxes.forEach(function (b) { wall.createFixture(new planck.Box(b[2] / PPM, b[3] / PPM, Vec2(b[0] / PPM, b[1] / PPM), 0), { friction: w.wallFriction === undefined ? 0.5 : w.wallFriction, restitution: w.wallBounce || 0 }); });
      ownRestitution(wall);
    }

    var live = [];

    function spawn(item, k) {
      var b = item.def, pose = b.type === 'kinematic' && b.track ? at(b.track, k - (b.spawn || 0)) : [b.pose.x, b.pose.y, b.pose.a || 0];
      var type = b.type === 'static' ? 'static' : b.type === 'kinematic' ? 'kinematic' : 'dynamic';
      var body = world.createBody({ type: type, position: Vec2(pose[0] / PPM, pose[1] / PPM), angle: rad(pose[2]), linearDamping: drag, angularDamping: drag, bullet: !!b.bullet });
      var n = attach(body, item.built, masses.material(b.material));
      if (!n) { warnings.push({ id: b.id, code: 'sin-forma' }); world.destroyBody(body); return false; }
      if (type === 'dynamic' && b.velocity) { body.setLinearVelocity(Vec2((b.velocity.x || 0) / PPM, (b.velocity.y || 0) / PPM)); body.setAngularVelocity(rad(b.velocity.a || 0)); }
      body.setUserData(b.id);
      body.gravedadThin = thickness(item.built) / PPM;
      body.gravedadCompact = span(item.built) <= 3 * thickness(item.built);
      item.body = body; item.record = { from: k, data: [] }; item.spawnFrame = k; byId[b.id] = item;
      out.bodies[b.id] = item.record;
      live.push(item);
      return true;
    }

    // Partículas: emisores que crean cuerpos dinámicos copiando la forma de una capa plantilla.
    var emitters = (scene.emitters || []).map(function (e, i) {
      var shapes = e.shapes || [e.shape];
      return { def: e, built: emitterBuilt[i], random: rng(e.seed || (i + 1) * 7919), carry: 0, count: 0 };
    });

    // ¿Se solapa (cajas de colisión) con alguna de las partículas nacidas en este fotograma?
    function crowded(body, list) {
      if (!list.length) return false;
      for (var f = body.getFixtureList(); f; f = f.getNext()) {
        var a = f.getAABB(0);
        for (var i = 0; i < list.length; i++) for (var g = list[i].getFixtureList(); g; g = g.getNext()) {
          var b = g.getAABB(0);
          if (a.lowerBound.x < b.upperBound.x && b.lowerBound.x < a.upperBound.x && a.lowerBound.y < b.upperBound.y && b.lowerBound.y < a.upperBound.y) {
            // Las cajas se tocan: se comprueba el solape real de las piezas.
            if (planck.testOverlap(f.getShape(), 0, g.getShape(), 0, body.getTransform(), list[i].getTransform())) return true;
          }
        }
      }
      return false;
    }
    function inside(px, py) { return px >= 0 && px <= scene.width && py >= 0 && py <= scene.height && (w.sides || w.floor || w.ceiling); }
    function emit(k) {
      for (var i = 0; i < emitters.length; i++) {
        var em = emitters[i], e = em.def, f = at(e.track, k), x = f[0], y = f[1], angle = f[2], rate = f[3], speed = f[4], spread = f[5], width = f[6];
        if (k < (e.from || 0) || (e.to !== undefined && e.to !== null && k >= e.to)) continue;
        em.carry += Math.max(0, rate) / fps;
        // Varias partículas en el mismo fotograma (mucho ritmo, pocos fps) nacían a la vez en el mismo punto, unas dentro de
        // otras: Box2D tardaba segundos en separarlas (100 letras a 12 fps: 200 s). Cada una nace en su instante dentro del
        // fotograma y ya ha recorrido lo suyo (velocidad · edad + ½ · gravedad · edad²).
        var batch = Math.min(Math.floor(em.carry), e.max - em.count), slot = 0, born = [];
        while (em.carry >= 1 && em.count < e.max) {
          em.carry -= 1; em.count++;
          var age = batch > 1 ? (batch - 1 - slot) / batch * dtFrame : 0; slot++;
          var r = em.random, which = em.built.length > 1 ? Math.min(em.built.length - 1, Math.floor(r() * em.built.length)) : 0, size = Math.max(0.05, (e.size || 1) * (1 + (r() * 2 - 1) * (e.sizeVariation || 0)));
          var dir = rad(angle + (r() * 2 - 1) * spread / 2), along = (r() - 0.5) * width, base = rad(angle);
          var px = x - Math.sin(base) * along, py = y + Math.cos(base) * along, v = speed * (1 + (r() * 2 - 1) * (e.speedVariation || 0));
          // Solo si así quedan separadas (hueco entre nacimientos ≥ su tamaño): medio solapadas, Box2D las separaba de golpe.
          if (age && v * dtFrame / batch < fitSize(em.built[which]) * size) age = 0;
          if (age) {
            var gw = world.getGravity(), ax = Math.cos(dir) * v * age + 0.5 * gw.x * PPM * age * age, ay = Math.sin(dir) * v * age + 0.5 * gw.y * PPM * age * age;
            var nx = px + ax, ny = py + ay, hit = 1;
            // Ni fuera de la composición ni a través de un obstáculo (un rayo desde el emisor: se queda antes del primero).
            if ((w.sides && (nx < 0 || nx > scene.width)) || (w.floor && ny > scene.height) || (w.ceiling && ny < 0)) hit = 0;
            else world.rayCast(Vec2(px / PPM, py / PPM), Vec2(nx / PPM, ny / PPM), function (fx, point, normal, fraction) { hit = Math.min(hit, fraction); return fraction; });
            if (hit < 1) age = 0; else { px = nx; py = ny; }
          }
          var body = world.createBody({ type: 'dynamic', position: Vec2(px / PPM, py / PPM), angle: e.randomRotation ? r() * Math.PI * 2 : 0, linearDamping: drag, angularDamping: drag });
          var n = attach(body, scalePieces(em.built[which], size), masses.material((e.materials && e.materials[which]) || e.material));
          if (!n) { world.destroyBody(body); continue; }
          // Con el emisor dentro de la composición cerrada, la partícula nace entera dentro: un emisor ancho o pegado al
          // borde la creaba medio metida en la pared, y Box2D la expulsaba hacia fuera (hasta 30 px más allá del borde).
          if (inside(px, py)) {
            var bb = null;
            for (var fx0 = body.getFixtureList(); fx0; fx0 = fx0.getNext()) { var ab = fx0.getAABB(0); bb = bb ? [Math.min(bb[0], ab.lowerBound.x), Math.min(bb[1], ab.lowerBound.y), Math.max(bb[2], ab.upperBound.x), Math.max(bb[3], ab.upperBound.y)] : [ab.lowerBound.x, ab.lowerBound.y, ab.upperBound.x, ab.upperBound.y]; }
            var Wm = scene.width / PPM, Hm = scene.height / PPM, sx = 0, sy = 0;
            if (bb && w.sides && bb[2] - bb[0] < Wm) { if (bb[0] < 0) sx = -bb[0]; else if (bb[2] > Wm) sx = Wm - bb[2]; }
            if (bb && bb[3] - bb[1] < Hm) { if (w.ceiling && bb[1] < 0) sy = -bb[1]; else if (w.floor && bb[3] > Hm) sy = Hm - bb[3]; }
            if (sx || sy) { var bp = body.getPosition(); body.setPosition(Vec2(bp.x + sx, bp.y + sy)); px += sx * PPM; py += sy * PPM; }
          }
          // Dos partículas no pueden nacer una dentro de otra en el mismo fotograma: Box2D las separaba de golpe (una
          // «explosión» falsa y, con letras de 12 piezas, segundos por fotograma). La que no cabe espera al siguiente
          // fotograma; si tampoco cabe entonces, el emisor no da más de sí (no se acumulan atrasos).
          if (crowded(body, born)) { world.destroyBody(body); em.count--; em.carry = Math.min(em.carry + 1, 1.999); break; }
          born.push(body);
          var gv = world.getGravity();
          body.setLinearVelocity(Vec2(Math.cos(dir) * v / PPM + gv.x * age, Math.sin(dir) * v / PPM + gv.y * age));
          body.gravedadEmitter = e.id;
          body.gravedadThin = thickness(em.built[which]) * size / PPM;
          body.gravedadCompact = span(em.built[which]) <= 3 * thickness(em.built[which]);
          if (e.spin) body.setAngularVelocity(rad((r() * 2 - 1) * e.spin));
          var rec = { emitter: e.id, template: which, index: em.count, from: k, to: null, scale: round(size, 4), data: [] };
          out.particles.push(rec);
          live.push({ def: { id: null, type: 'dynamic', despawn: e.lifetime > 0 ? k + Math.max(1, Math.round(e.lifetime * fps)) : null }, body: body, record: rec, particle: true });
        }
        if (em.count >= e.max) em.carry = 0;
      }
    }

    var forces = scene.forces || [];
    function applyForces(k) {
      if (!forces.length) return;
      for (var i = 0; i < forces.length; i++) {
        var f = at(forces[i].track, k), fx = f[0] / PPM, fy = f[1] / PPM, fa = rad(f[2]), strength = f[3] / PPM, radius = (f[4] || 0) / PPM, type = forces[i].type, only = forces[i].only;
        if (!strength) continue;
        for (var j = 0; j < live.length; j++) {
          var body = live[j].body;
          if (!body || body.getType() !== 'dynamic') continue;
          // Fuerza acotada a una capa: ese cuerpo, o las partículas de ese emisor.
          if (only && body.getUserData() !== only && body.gravedadEmitter !== only) continue;
          var p = body.getWorldCenter(), dx = fx - p.x, dy = fy - p.y, d = Math.sqrt(dx * dx + dy * dy), fall = 1;
          if (radius > 0) { if (d >= radius) continue; var t = d / radius; fall = 1 - t * t * (3 - 2 * t); }
          var m = body.getMass() * strength * fall, ax, ay;
          if (type === 'attract') { if (d < 1e-4) continue; ax = dx / d; ay = dy / d; }
          else { ax = Math.cos(fa); ay = Math.sin(fa); }
          body.applyForceToCenter(Vec2(ax * m, ay * m), true); body.gravedadForced = stepId + 1;
        }
      }
    }

    function drive(k) {
      // Cuerpos animados: la velocidad lleva la pose actual a la del siguiente fotograma, así empujan con fuerza real.
      for (var i = 0; i < live.length; i++) {
        var it = live[i];
        if (it.particle || it.def.type !== 'kinematic' || !it.def.track) continue;
        var next = at(it.def.track, k + 1 - (it.def.spawn || 0)), body = it.body, p = body.getPosition();
        body.setLinearVelocity(Vec2((next[0] / PPM - p.x) / dtFrame, (next[1] / PPM - p.y) / dtFrame));
        body.setAngularVelocity((rad(next[2]) - body.getAngle()) / dtFrame);
      }
    }

    // Uniones: se crean en cuanto existen los dos cuerpos. El punto de unión es el anclaje de cada capa (el origen del cuerpo).
    var joints = (scene.joints || []).map(function (j) { return { def: j, made: false }; });
    function connect(k) {
      for (var i = 0; i < joints.length; i++) {
        var J = joints[i], j = J.def;
        if (J.made || J.failed) continue;
        var A = byId[j.a], B = j.b ? byId[j.b] : null;
        if (!A || !A.body || (j.b && (!B || !B.body))) { if (j.b && !(scene.bodies || []).some(function (b) { return b.id === j.b; })) { J.failed = true; warnings.push({ id: j.a, code: 'union-sin-capa' }); } continue; }
        var bodyB = B ? B.body : ground, pa = A.body.getPosition(), pb = B ? B.body.getPosition() : pa;
        if (A.body.getType() !== 'dynamic' && bodyB.getType() !== 'dynamic') { J.failed = true; warnings.push({ id: j.a, code: 'union-sin-dinamico' }); continue; }
        var joint;
        if (j.type === 'pivot') joint = new planck.RevoluteJoint({ collideConnected: false }, A.body, bodyB, Vec2(pa.x, pa.y));
        else {
          // Un muelle sin otra capa tira hacia el punto de partida; una barra rígida sin otra capa sería un pivote.
          if (!B && j.type !== 'spring') { joint = new planck.RevoluteJoint({ collideConnected: false }, A.body, bodyB, Vec2(pa.x, pa.y)); }
          else joint = new planck.DistanceJoint({ collideConnected: true, frequencyHz: j.type === 'spring' ? Math.max(0.05, j.frequency || 2) : 0, dampingRatio: j.type === 'spring' ? Math.max(0, j.damping === undefined ? 0.2 : j.damping) : 0 }, A.body, bodyB, Vec2(pa.x, pa.y), Vec2(pb.x, pb.y));
        }
        world.createJoint(joint); J.made = true;
      }
    }

    // Choques para marcadores: el primer contacto fuerte de cada cuerpo dinámico, sin repetir en menos de 0,1 s.
    var current = 0, lastHit = {}, gap = Math.max(2, Math.round(fps / 10)), minSpeed = (w.markerSpeed || 80) / PPM;
    if (w.markers) world.on('post-solve', function (contact, impulse) {
      var n = impulse.normalImpulses, peak = 0;
      for (var q = 0; q < n.length; q++) peak = Math.max(peak, n[q] || 0);
      [contact.getFixtureA().getBody(), contact.getFixtureB().getBody()].forEach(function (b) {
        var id = b.getUserData();
        if (!id || b.getType() !== 'dynamic' || peak / Math.max(1e-6, b.getMass()) < minSpeed) return;
        if (lastHit[id] !== undefined && current - lastHit[id] < gap) return;
        lastHit[id] = current; (out.contacts[id] = out.contacts[id] || []).push(current);
      });
    });

    // Colisión continua solo donde hace falta: Box2D no la aplica entre cuerpos dinámicos salvo que sean «bala».
    // Un cuerpo que en un subpaso avanza más de la mitad de su grosor mínimo pasa a bala; al frenar deja de serlo.
    // Solo los compactos: Box2D no calcula el choque continuo entre dos balas, así que un anillo o una tabla finos nunca
    // lo son (las balas pequeñas que chocan con ellos sí tienen choque continuo).
    function guardTunneling() {
      for (var i = 0; i < live.length; i++) {
        var b = live[i].body;
        if (!b || b.getType() !== 'dynamic') continue;
        var v = b.getLinearVelocity(), travel = Math.sqrt(v.x * v.x + v.y * v.y) * dt, fast = b.gravedadCompact !== false && travel > 0.5 * (b.gravedadThin || 0.02);
        if (fast !== b.isBullet()) b.setBullet(fast);
      }
    }

    function anchored(id) {
      return (scene.joints || []).some(function (j) {
        if (j.a !== id && j.b !== id) return false;
        var other = j.a === id ? j.b : j.a, o = other ? byId[other] : null;
        return !other || (o && o.def && o.def.type !== 'dynamic');
      });
    }
    // El corrector de posiciones de las uniones de Box2D no tiene tope (los contactos sí): con dos uniones incompatibles
    // teletransportaba el cuerpo cientos de px en un subpaso. Se limita también el desplazamiento por subpaso.
    var before = [], governedIds = [], finished = false;
    // Un solo aviso, y solo si hay una capa unida a algo que no cede (capa animada, fija o el mundo): es la causa y se
    // nombra; las demás capas frenadas son las que golpeó. Sin uniones así, el recorte solo quita algún pico de energía
    // numérico (partículas apretadas) y no se avisa; queda contado en out.limited.
    function finish() {
      if (finished) return; finished = true;
      out.limited = governedIds.length;
      var cause = governedIds.filter(anchored)[0];
      if (cause) warnings.push({ id: cause, code: 'velocidad-limitada', limit: vmax * PPM, others: governedIds.length - 1 });
    }
    function remember() { for (var i = 0; i < live.length; i++) { var b = live[i].body, p = b.getPosition(); before[i] = b.getType() === 'dynamic' ? [b, p.x, p.y] : null; if (before[i]) { b.gravedadE0 = kinetic(b) + potential(b); b.gravedadE0Step = stepId + 1; } } }
    function govern() {
      for (var i = 0; i < live.length; i++) {
        var b = live[i].body;
        if (!b || b.getType() !== 'dynamic') continue;
        var v = b.getLinearVelocity(), sp = Math.sqrt(v.x * v.x + v.y * v.y), was = before[i], over = sp > vmax;
        if (was && was[0] === b) {
          var p = b.getPosition(), dx = p.x - was[1], dy = p.y - was[2], d = Math.sqrt(dx * dx + dy * dy), cap = vmax * dt;
          if (d > cap) { b.setTransform(Vec2(was[1] + dx * cap / d, was[2] + dy * cap / d), b.getAngle()); over = true; }
        }
        if (!over) continue;
        if (sp > vmax) b.setLinearVelocity(Vec2(v.x * vmax / sp, v.y * vmax / sp));
        var id = b.gravedadEmitter || b.getUserData();
        if (id && !governed[id]) { governed[id] = true; governedIds.push(id); }
      }
    }

    var k = 0;
    function step(count) {
      var end = Math.min(frames, k + (count || frames));
      for (; k < end; k++) {
        for (var i = 0; i < pending.length; i++) {
          var it = pending[i];
          if (!it.body && !it.failed && (it.def.spawn || 0) <= k && (it.def.despawn === undefined || it.def.despawn === null || k < it.def.despawn)) { if (!spawn(it, k)) it.failed = true; }
        }
        connect(k);
        emit(k);
        // Bajas: capas que terminan o partículas que agotan su vida.
        for (i = live.length - 1; i >= 0; i--) {
          var d = live[i].def.despawn;
          if (d !== undefined && d !== null && k >= d) { world.destroyBody(live[i].body); if (live[i].particle) live[i].record.to = k; live.splice(i, 1); }
        }
        // Registro del fotograma k (antes de avanzar): el fotograma inicial es la pose de partida.
        for (i = 0; i < live.length; i++) {
          var b = live[i].body, pos = b.getPosition();
          live[i].record.data.push(round(pos.x * PPM, 3), round(pos.y * PPM, 3), round(b.getAngle() * 180 / Math.PI, 3));
        }
        if (k === frames - 1) { k = frames; break; }
        drive(k);
        guardTunneling();
        current = k + 1;
        // Iteraciones del solucionador: 12 de velocidad y 10 de posición (Box2D trae 8 y 3). Con 3 de posición, un cuerpo
        // pesado sobre una cama de formas irregulares la dejaba hundida hasta el doble de lo tolerable (colchón 1122: 18 px);
        // con 12/10 los fallos de presión de la megabatería bajan de 109 a 29 y las escenas grandes no se ralentizan (los
        // cuerpos se asientan antes y duermen). Con 16 o más de velocidad, 500 cuerpos tardaban casi el doble.
        for (var s = 0; s < sub; s++) { applyForces(k); remember(); stepId++; world.step(dt, VEL_ITERS, POS_ITERS); settleBounces(); govern(); }
        for (i = 0; i < live.length; i++) {
          var q = live[i].body.getPosition();
          if (!isFinite(q.x) || !isFinite(q.y)) throw Error('La simulación se volvió inestable. Revisa tamaños y fuerzas extremas.');
        }
      }
      return { done: k >= frames, frame: Math.min(k, frames), frames: frames };
    }

    return { step: step, result: function () { finish(); return out; } };
  }

  function run(scene) { var s = create(scene); s.step(); return s.result(); }

  return { planckSettings: function () { return planck.Settings; }, create: create, run: run, decompose: decompose, buildPieces: buildPieces, strokeBoxes: strokeBoxes, tidy: tidy, unpinch: unpinch, uncross: uncross, clean: clean, hull: hull, area: area, PPM: PPM };
}));
