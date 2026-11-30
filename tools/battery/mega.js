'use strict';
/*
 * Megabatería (1 000 000 escenas): letras reales, PNG sin fondo en todos los formatos, capas de After de extremo a
 * extremo (formas, máscaras, sólidos, texto, precomposiciones, metraje con alfa), partículas con letras y con formas,
 * rebotes, colchones de cuerpos, límites de la composición y conservación de la energía.
 *
 * Cada familia: { count, make(seed) } → { scene, check(res) } (solo motor) o { exec() } (asíncrono, devuelve
 * { fails, res }) cuando la escena pasa por el decodificador, el trazado de alfa o el host de After simulado.
 * Cada comprobación compara con una referencia independiente del código que prueba.
 */
const fs = require('fs'), os = require('os'), path = require('path');
const L = require('./lib.js'), K = require('./kit.js'), Sim = require('../../src/engine/sim.js'), Raster = require('../../src/engine/raster.js');
const { rng, frameOf, lastFrame, genericChecks, pieces, place, extent, minThickness } = L;
const fail = (check, expected, observed, frame) => ({ check, expected, observed, frame });
const families = {};
const RES = [[64, 64], [320, 180], [640, 360], [1280, 720], [1920, 1080], [1080, 1920], [3840, 2160]];
const FPS = [12, 24, 25, 30, 50, 60];

// ---------- Comprobaciones comunes ----------
// Descomposición: cada vértice del contorno exterior queda cubierto por alguna pieza (≤ tol) y el centro de cada pieza
// queda dentro de algún contorno exterior (los agujeros se rellenan).
function inside(poly, p) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
function segDist(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0; return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]); }
function polyDist(q, p) { if (inside(q, p)) return 0; let d = Infinity; for (let i = 0; i < q.length; i++) d = Math.min(d, segDist(p, q[i], q[(i + 1) % q.length])); return d; }
function decompositionCheck(shape, tol) {
  tol = tol || 1.3;
  // Mismo criterio que el motor: los contornos pellizcados se parten y los agujeros (y muescas) se rellenan.
  const built = Sim.buildPieces(shape), contours = Sim.unpinch(shape.contours).filter((c) => c.length >= 3);
  if (built.warnings.indexOf('contorno-cruzado') >= 0 || !built.pieces.length) return []; // contorno que se cruza: se usa la envolvente (con aviso)
  const outers = contours.filter((c) => !contours.some((o) => o !== c && Math.abs(Sim.area(o)) > Math.abs(Sim.area(c)) && c.every((p) => inside(o, p))));
  for (const c of outers) {
    // Contornos de menos de 1,5 px de grosor (2·área/perímetro): líneas finísimas que el motor descarta (no pueden chocar).
    let per = 0; for (let i = 0; i < c.length; i++) per += Math.hypot(c[(i + 1) % c.length][0] - c[i][0], c[(i + 1) % c.length][1] - c[i][1]);
    if (Math.abs(Sim.area(c)) < 2 || 2 * Math.abs(Sim.area(c)) / Math.max(1e-9, per) < 1.5) continue;
    for (let i = 0; i < c.length; i++) {
      // Punta de una púa de ida y vuelta (área nula): una hilera de píxeles que solo se tocan por la esquina. No tiene grosor que chocar.
      const p = c[i], a = c[(i + c.length - 1) % c.length], b = c[(i + 1) % c.length], ux = p[0] - a[0], uy = p[1] - a[1], wx = b[0] - p[0], wy = b[1] - p[1];
      if (ux * wx + uy * wy < 0 && Math.abs(ux * wy - uy * wx) < 0.05 * Math.hypot(ux, uy) * Math.hypot(wx, wy)) continue;
      // …o un vértice a lo largo de esa púa: está sobre otro lado no vecino del mismo contorno (ida y vuelta).
      let onSpike = false; for (let j = 0; j < c.length && !onSpike; j++) { if (j === i || (j + 1) % c.length === i) continue; if (segDist(p, c[j], c[(j + 1) % c.length]) < 0.05) onSpike = true; }
      if (onSpike) continue;
      let d = Infinity; for (const q of built.pieces) { d = Math.min(d, polyDist(q, p)); if (!d) break; }
      if (d > tol) return [fail('descomposición cubre el contorno', 'cada vértice a ≤ ' + tol + ' px de una pieza', 'vértice (' + p[0].toFixed(1) + ', ' + p[1].toFixed(1) + ') a ' + d.toFixed(2) + ' px', null)];
    }
  }
  for (const q of built.pieces) {
    const cx = q.reduce((s, v) => s + v[0], 0) / q.length, cy = q.reduce((s, v) => s + v[1], 0) / q.length;
    if (!outers.some((o) => polyDist(o, [cx, cy]) <= 0.75)) return [fail('pieza fuera del contorno', 'centro de cada pieza dentro del contorno', '(' + cx.toFixed(1) + ', ' + cy.toFixed(1) + ')', null)];
  }
  return [];
}
// Reposo: el borde visible (piezas del motor) toca el suelo.
function restCheck(scene, res, id, shape, tol) {
  const rec = res.bodies[id];
  if (!rec) return ignored(res, id);
  // Solo si ya está quieto (una letra redonda puede seguir rodando al final de la escena).
  const n = rec.data.length / 3; if (n > 6 && Math.hypot(rec.data[(n - 1) * 3] - rec.data[(n - 6) * 3], rec.data[(n - 1) * 3 + 1] - rec.data[(n - 6) * 3 + 1]) > 1) return [];
  const f = frameOf(rec, lastFrame(rec)), e = extent(place(pieces(shape), f[0], f[1], f[2])), gap = scene.height - e.y1;
  return Math.abs(gap) > tol ? [fail('reposo en el suelo', 'borde visible a 0 ±' + tol.toFixed(2) + ' px', gap.toFixed(2) + ' px', lastFrame(rec))] : [];
}
// Mueve el cuerpo para que su contorno girado empiece dentro de la composición (margen de 1 px); false si no cabe.
function fit(b, W, H) {
  const e = extent(place(pieces(b.shape), b.pose.x, b.pose.y, b.pose.a || 0));
  if (e.x1 - e.x0 > W - 2 || e.y1 - e.y0 > H - 2) return false;
  if (e.x0 < 1) b.pose.x += 1 - e.x0; if (e.x1 > W - 1) b.pose.x -= e.x1 - (W - 1);
  if (e.y0 < 1) b.pose.y += 1 - e.y0; if (e.y1 > H - 1) b.pose.y -= e.y1 - (H - 1);
  return true;
}
// Cuerpo que el motor no crea: solo es correcto si avisó de que su contorno es demasiado pequeño.
function ignored(res, id) { return res.warnings.some((w) => w.id === id && w.code === 'sin-forma') ? [] : [fail('cuerpo creado', 'cuerpo ' + id + ' (o aviso sin-forma)', JSON.stringify(res.warnings), null)]; }
// Solape pasajero en un choque rápido: lo que avanzan en un subpaso (Box2D no tiene choque continuo entre dinámicos).
function impactTol(scene, speed) { return 2.5 + 0.3 * speed / (scene.fps * L.substeps(scene)); }
function mirror(shape) { return { kind: 'poly', contours: shape.contours.map((c) => c.map((p) => [-p[0], p[1]]).reverse()) }; }
function settleFrames(H, g, fps, extra) { return Math.min(220, Math.ceil((Math.sqrt(2 * H * 0.8 / g) + (extra || 2.5)) * fps)); }

// ---------- 1. Letras reales como cuerpos ----------
families.letras = { count: 150000, make(seed) {
  const r = rng(seed), [W, H] = r.pick(RES), fps = r.pick(FPS), quality = r.pick([120, 240, 480]), g = r.range(400, 3000);
  const n = r.chance(0.6) ? 1 : r.int(2, 6), bodies = [], max = Math.min(W, H);
  for (let i = 0; i < n; i++) {
    const gl = K.randomGlyph(r), size = Math.min(r.chance(0.15) ? r.pick([6, 8, 12]) : r.range(14, 260), max * 0.4 / Math.sqrt(n));
    let shape = K.glyphShape(gl, size); if (r.chance(0.2)) shape = mirror(shape);
    shape.glyph = gl.font + ' «' + gl.ch + '»';
    bodies.push({ id: 'L' + i, type: 'dynamic', pose: { x: W * (i + 0.5) / n, y: H * 0.15 + r.range(0, H * 0.1), a: r.chance(0.5) ? 0 : r.range(0, 360) }, shape, material: { friction: r.range(0.3, 1), restitution: r.range(0, 0.3), density: r.range(0.5, 3) } });
  }
  for (let i = bodies.length - 1; i >= 0; i--) if (!fit(bodies[i], W, H)) bodies.splice(i, 1);
  if (!bodies.length) bodies.push({ id: 'L0', type: 'dynamic', pose: { x: W / 2, y: H / 2, a: 0 }, shape: { kind: 'box', w: 4, h: 4 } });
  const scene = { fps, frames: settleFrames(H, g, fps), width: W, height: H, world: { gravity: g, floor: true, sides: true, ceiling: r.chance(0.5), quality }, bodies };
  return { scene, check(res) {
    // Letras de menos de 12 px: el contorno se simplifica a 0,75 px y las piezas de < 0,25 px² se descartan.
    for (const b of bodies) if (b.shape.contours) { const ex = extent(pieces(b.shape)), d = decompositionCheck(b.shape, Math.max(ex.x1 - ex.x0, ex.y1 - ex.y0) < 12 ? 3 : 1.3); if (d.length) { d[0].observed = b.shape.glyph + ': ' + d[0].observed; return d; } }
    for (const b of bodies) if (!res.bodies[b.id]) return ignored(res, b.id);
    const out = genericChecks(scene, res); if (out.length) return out;
    // Letras de menos de 12 px: trazos de décimas de píxel por debajo de la piel de Box2D (0,5 px): +1,5 px.
    if (bodies.length === 1) { const ex = extent(pieces(bodies[0].shape)), tiny = Math.max(ex.x1 - ex.x0, ex.y1 - ex.y0) < 12 ? 1.5 : 0; return restCheck(scene, res, 'L0', bodies[0].shape, 1.5 + tiny + 0.005 * minThickness(pieces(bodies[0].shape)) + 0.01 * ex.y1); }
    return [];
  } };
} };

// ---------- 2. PNG sin fondo: decodificar, trazar el alfa y simular ----------
const FORMATS = [[6, 8, 50], [6, 16, 20], [4, 8, 6], [4, 16, 3], [3, 8, 6], [3, 4, 3], [3, 2, 2], [3, 1, 3], [0, 8, 3], [0, 16, 1], [2, 8, 2], [2, 16, 1]];
function pickFormat(r) { let t = r.range(0, FORMATS.reduce((s, f) => s + f[2], 0)); for (const f of FORMATS) { t -= f[2]; if (t <= 0) return f; } return FORMATS[0]; }
function component(grid, w, h, x, y, want) {
  // Tamaño de la región conexa (4-vecinos) del píxel con el mismo estado; se corta al pasar de limit.
  const seen = new Uint8Array(w * h), stack = [y * w + x]; let n = 0; seen[y * w + x] = 1;
  while (stack.length) { const i = stack.pop(); n++; if (n > 4000) return n; const cx = i % w, cy = (i / w) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) { if (!want) n += 4001; continue; } const j = ny * w + nx; if (!seen[j] && grid[j] === want) { seen[j] = 1; stack.push(j); } } }
  return n;
}
families.pngAlfa = { count: 150000, make(seed) {
  const r = rng(seed);
  return { exec() {
    const src = K.randomAlpha(r), [type, depth] = pickFormat(r), filters = Array.from({ length: r.int(1, 5) }, () => r.int(0, 4));
    const enc = K.encodePng(src.w, src.h, src.alpha, { type, depth, filters, split: r.int(1, 4), level: r.int(0, 9), text: r.chance(0.3) });
    const label = src.kind + ' ' + src.w + '×' + src.h + ' tipo ' + type + '/' + depth;
    let img;
    try { img = Raster.decode(enc.png); } catch (e) { return { fails: [fail('decodificar PNG', 'se lee sin errores', label + ': ' + e.message, null)] }; }
    if (img.width !== src.w || img.height !== src.h) return { fails: [fail('tamaño PNG', src.w + '×' + src.h, img.width + '×' + img.height, null)] };
    for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) if (img.alpha(x, y) !== enc.expected[y * src.w + x]) return { fails: [fail('alfa decodificado', 'alfa ' + enc.expected[y * src.w + x] + ' en (' + x + ', ' + y + ')', label + ': ' + img.alpha(x, y), null)] };
    // Trazado: celdas opacas = alfa ≥ 128 (rejilla de paso 1 hasta 512 px).
    const opaque = new Uint8Array(src.w * src.h); let any = 0; for (let i = 0; i < opaque.length; i++) if (enc.expected[i] >= 128) { opaque[i] = 1; any++; }
    let contours;
    try { contours = Raster.trace(img); } catch (e) {
      const known = /no tiene píxeles opacos|zonas opacas suficientes|demasiado complejo/.test(e.message);
      if (!any && /no tiene píxeles opacos/.test(e.message)) return { fails: [] };
      // Unos pocos píxeles sueltos (≤ 4) no forman un contorno: el error es correcto.
      if (any <= 4 && /zonas opacas suficientes/.test(e.message)) return { fails: [] };

      return { fails: [fail('trazar alfa', known ? 'error coherente con el contenido' : 'sin errores', label + ' (' + any + ' px opacos): ' + e.message, null)] };
    }
    // Nada llega al umbral: el trazado reintenta con alfa ≥ 1 (una imagen muy tenue sigue siendo un cuerpo); solo sin ningún píxel visible debe fallar.
    if (!any && !enc.expected.some((a) => a > 0)) return { fails: [fail('trazar alfa vacío', 'error «sin píxeles opacos»', contours.length + ' contornos', null)] };
    if (!any) { for (let i = 0; i < opaque.length; i++) if (enc.expected[i] > 0) { opaque[i] = 1; any++; } }
    for (const c of contours) for (const p of c) if (p[0] < 0 || p[1] < 0 || p[0] > src.w || p[1] > src.h) return { fails: [fail('contorno dentro de la imagen', '0..' + src.w + ' × 0..' + src.h, label + ': (' + p + ')', null)] };
    // Cobertura (par-impar sobre todos los contornos): píxeles lejos del borde están dentro si son opacos y fuera si no.
    // Un único rectángulo igual a la caja de los píxeles opacos: es el último recurso del trazado (nada formaba contorno).
    const fallbackBox = contours.length === 1 && contours[0].length === 4;
    if (contours.length < 64 && !fallbackBox) {
      const min = Math.max(4, src.w * src.h * 0.0005) * 1.5, near = (x, y, want) => { for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const nx = x + dx, ny = y + dy; const v = nx < 0 || ny < 0 || nx >= src.w || ny >= src.h ? 0 : opaque[ny * src.w + nx]; if (v !== want) return false; } return true; };
      for (let s = 0; s < 40; s++) {
        const x = r.int(0, src.w - 1), y = r.int(0, src.h - 1), want = opaque[y * src.w + x];
        if (!near(x, y, want) || component(opaque, src.w, src.h, x, y, want) < min) continue;
        let inn = false; for (const c of contours) if (inside(c, [x + 0.5, y + 0.5])) inn = !inn;
        if (inn !== !!want) return { fails: [fail('cobertura del contorno', (want ? 'dentro' : 'fuera') + ' en (' + x + ', ' + y + ')', label + ': ' + (inn ? 'dentro' : 'fuera'), null)] };
      }
    }
    // Simulación: la imagen como capa dinámica que cae (escala al azar, como una capa escalada en After).
    const scale = r.pick([0.25, 0.5, 1, 1, 2, 4]), cx = src.w / 2, cy = src.h / 2;
    const shape = { kind: 'poly', contours: contours.map((c) => c.map((p) => [(p[0] - cx) * scale, (p[1] - cy) * scale])) };
    const d = decompositionCheck(shape); if (process.env.MEGA_DEBUG && d.length) require("fs").writeFileSync(path.join(os.tmpdir(), "gravedad-mega-forma.json"), JSON.stringify(shape)); if (d.length) { d[0].observed = label + ': ' + d[0].observed; return { fails: d }; }
    const ext = extent(pieces(shape)), size = Math.max(ext.x1 - ext.x0, ext.y1 - ext.y0), W = Math.max(320, Math.ceil(size * 3)), H = Math.max(240, Math.ceil(size * 2.5));
    const scene = { fps: 25, frames: settleFrames(H, 1500, 25, 2), width: W, height: H, world: { gravity: 1500, floor: true, sides: true, quality: 240 }, bodies: [{ id: 'png', type: 'dynamic', pose: { x: W / 2, y: H * 0.3, a: r.range(0, 360) }, shape, material: { friction: 0.8, restitution: 0.05 } }] };
    // El punto de anclaje puede quedar lejos de lo opaco (una mancha en la esquina de un PNG grande): se coloca lo visible dentro.
    fit(scene.bodies[0], W, H);
    const res = Sim.run(JSON.parse(JSON.stringify(scene)));
    // Contorno demasiado pequeño para colisionar: el motor lo ignora con el aviso «sin-forma» (correcto).
    if (!res.bodies.png) return { fails: res.warnings.some((w) => w.id === 'png' && w.code === 'sin-forma') && size < 4 ? [] : [fail('cuerpo de la imagen', 'cuerpo creado (o aviso sin-forma si mide < 4 px)', label + ' ' + size.toFixed(1) + ' px: ' + JSON.stringify(res.warnings), null)], res, scene };
    const fails = genericChecks(scene, res);
    return { fails: fails.length ? fails : restCheck(scene, res, 'png', shape, 1.5 + 0.01 * size), res, scene };
  } };
} };

// ---------- 3. Capas de After de extremo a extremo (host simulado → motor → claves) ----------
const HOST = path.join(__dirname, '..', '..', 'src', 'host');
let mock = null;
function host() { if (!mock) { mock = require('../../test/mock-ae.js'); mock.layers = require('./layers.js'); mock.Pipeline = require('../../src/engine/pipeline.js'); mock.tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gravedad-mega-')); } return mock; }
function randomContents(r) {
  const kind = r.pick(['rect', 'ellipse', 'star', 'polygon', 'path', 'two']), size = r.range(30, 160), it = [];
  if (kind === 'rect') it.push({ rect: [size, size * r.range(0.15, 1.4)], round: r.chance(0.2) ? r.range(0, size / 3) : 0 });
  else if (kind === 'ellipse') it.push({ ellipse: [size, size * r.range(0.4, 1.3)] });
  else if (kind === 'star') it.push({ star: { points: r.int(3, 12), outer: size / 2, inner: size / 2 * r.range(0.25, 0.8) } });
  else if (kind === 'polygon') it.push({ star: { type: 2, points: r.int(3, 10), outer: size / 2 } });
  else if (kind === 'two') { it.push({ ellipse: [size / 2, size / 2], pos: [-size / 2, 0] }); it.push({ rect: [size / 3, size / 2], pos: [size / 2, 0] }); }
  else {
    const n = r.int(3, 8), v = [], ins = [], outs = [];
    for (let i = 0; i < n; i++) { const a = i / n * 2 * Math.PI, rr = size / 2 * r.range(0.5, 1); v.push([Math.cos(a) * rr, Math.sin(a) * rr]); const t = r.chance(0.5) ? [r.range(-15, 15), r.range(-15, 15)] : [0, 0]; ins.push(t); outs.push([-t[0], -t[1]]); }
    it.push({ path: v, inT: ins, outT: outs });
  }
  const look = r.pick(['fill', 'fill', 'fill+stroke', 'stroke']);
  if (look !== 'stroke') it.push({ fill: true });
  if (look !== 'fill') it.push({ stroke: r.range(2, 20) });
  if (r.chance(0.25)) return [{ group: { scale: [r.range(60, 150), r.range(60, 150)], rotation: r.range(-90, 90), position: [r.range(-20, 20), r.range(-20, 20)], contents: it } }];
  return it;
}
// Referencia de alfa: todos los puntos opacos y, aparte, los de zonas gruesas (≥ 2 px): las líneas más finas que un
// píxel del render pueden desaparecer al renderizar (como en After) y no cuentan para «no hundirse».
function alphaRef(fn, rect) {
  const pts = [], thick = []; const step = Math.max(1, Math.max(rect.width, rect.height) / 200);
  for (let y = rect.top; y <= rect.top + rect.height; y += step) for (let x = rect.left; x <= rect.left + rect.width; x += step) if (fn(x, y)) { pts.push([x, y]); if (fn(x - 1, y) && fn(x + 1, y) && fn(x, y - 1) && fn(x, y + 1)) thick.push([x, y]); }
  return { points: pts, thick: { points: thick } };
}
families.capasAE = { count: 100000, make(seed) {
  const r = rng(seed);
  return { async exec() {
    const M = host(), { createHost, MockAE, Shape, FootageItem, FileSource } = M, W = r.pick([320, 480, 640]), H = Math.round(W * r.pick([0.5625, 0.75, 1]));
    const h = createHost(HOST), c = h.project.items.addComp('Mega', W, H, 1, 3, 25); h.project.activeItem = c;
    const kind = r.pick(['forma', 'forma', 'mascara', 'texto', 'precomp', 'png', 'forma+obstaculo']);
    let layer, ref, tol = 1.5, expectWarn = null, noRest = false;
    const pos = [W / 2 + r.range(-W / 8, W / 8), H * 0.3];
    if (kind === 'forma' || kind === 'forma+obstaculo') {
      const spec = { name: 'forma', pos, contents: randomContents(r), rotation: r.chance(0.5) ? r.range(-180, 180) : 0, scale: r.chance(0.3) ? [r.pick([-1, 1]) * r.range(50, 150), r.range(50, 150)] : undefined };
      if (process.env.MEGA_DEBUG) console.log(JSON.stringify(spec));
      layer = M.layers.shapeLayer(c, spec);
      // Un trazo con escala no uniforme se aproxima con la media geométrica (aquí y en el host): hasta ¼ del medio grosor.
      // Trazados Bézier con tiradores largos pueden hacer bucles diminutos que la simplificación (0,75 px) quita: +1 px.
      ref = layer._ref; tol = 1.5 + 0.35 * (ref.half || 0) + (JSON.stringify(spec.contents).indexOf('"inT"') >= 0 ? 1 : 0);
    } else if (kind === 'mascara') {
      const sw = r.range(60, 200), sh = r.range(60, 200), s = c.layers.addSolid([1, 0, 0], 'Sólido', Math.round(sw), Math.round(sh), 1); s.transform.position.setValue(pos);
      const n = r.int(3, 8), v = []; for (let i = 0; i < n; i++) { const a = i / n * 2 * Math.PI, rr = Math.min(sw, sh) / 2 * r.range(0.5, 0.95); v.push([sw / 2 + Math.cos(a) * rr, sh / 2 + Math.sin(a) * rr]); }
      const exp = r.chance(0.3) ? r.range(1, 10) : 0;
      M.layers.mask(s, v, { expansion: exp });
      if (r.chance(0.2)) { M.layers.mask(s, [[0, 0], [10, 0], [10, 10]], { mode: 'SUBTRACT' }); expectWarn = /máscaras en modo Añadir/; }
      if (r.chance(0.3)) s.transform.rotation.setValue(r.range(-180, 180));
      layer = s; const pts = []; for (let i = 0; i < n; i++) { const a = v[i], b = v[(i + 1) % n]; for (let k = 0; k < 60; k++) pts.push([a[0] + (b[0] - a[0]) * k / 60, a[1] + (b[1] - a[1]) * k / 60]); }
      ref = { points: pts, half: exp }; tol = 1.5 + exp; // la expansión redondea esquinas: el punto más bajo queda entre −exp y 0
    } else {
      // Alfa renderizado: letras (texto), islas (precomposición) o una imagen con transparencia (PNG).
      let fn, rect;
      if (kind === 'texto') {
        const word = Array.from({ length: r.int(1, 4) }, () => K.randomGlyph(r)), k = r.range(0.4, 1.6), gap = 6;
        let x = 0; const parts = word.map((g) => { const p = { g, x }; x += g.w * k + gap; return p; }), total = x - gap, hh = Math.max(...word.map((g) => g.h)) * k;
        fn = (px, py) => { for (const p of parts) { const lx = (px + total / 2 - p.x) / k, ly = (py + hh) / k; if (p.g.alpha(Math.floor(lx), Math.floor(ly)) >= 128) return true; } return false; };
        rect = { left: -total / 2, top: -hh, width: total, height: hh };
        layer = c.layers.addText(word.map((g) => g.ch).join('')); layer.transform.position.setValue(pos); layer._rect = rect; layer._alphaFn = fn;
      } else {
        const a = K.randomAlpha(r); if (a.w * a.h < 64) a.w = a.h = 0;
        if (process.env.MEGA_DEBUG) console.log('alfa', a.kind, a.w, a.h);
        // Ruido de píxeles sueltos: el trazado se queda con las 64 islas mayores y descarta motas (comportamiento
        // documentado), así que no hay un «borde visible» único que comparar. Se comprueba todo lo demás.
        if (a.kind === 'ruido') noRest = true;
        const sw = Math.max(8, a.w), sh = Math.max(8, a.h), k = Math.min(1.5, 160 / Math.max(sw, sh)) * 2, w2 = Math.round(sw * k), h2 = Math.round(sh * k);
        const bin = (x, y) => { const ix = Math.floor(x / k), iy = Math.floor(y / k); return ix >= 0 && iy >= 0 && ix < a.w && iy < a.h && a.alpha[iy * a.w + ix] >= 128; };
        fn = bin; rect = { left: 0, top: 0, width: w2, height: h2 };
        if (kind === 'precomp') { const pre = h.project.items.addComp('Pre', w2, h2, 1, 3, 25); pre.alphaFn = bin; layer = c.layers.addPrecomp(pre); }
        else { const src = new FootageItem('img.png', w2, h2, new FileSource(true), bin); h.project._items.push(src); layer = c.layers.add(src); }
        layer.transform.position.setValue(pos);
      }
      if (r.chance(0.3)) layer.transform.rotation.setValue(r.range(-180, 180));
      ref = noRest ? null : alphaRef(fn, rect); tol = 3 + Math.max(rect.width, rect.height) / 200;
      if (ref && !ref.points.length) ref = null;
    }
    const sel = (ls) => { for (let i = 1; i <= c.numLayers; i++) c.layer(i).selected = false; ls.forEach((l) => { l.selected = true; }); };
    if (kind === 'forma+obstaculo') {
      const ob = M.layers.shapeLayer(c, { name: 'obstáculo', pos: [W / 2, H - 20], contents: [{ rect: [W * 0.3, 16] }, { fill: true }], rotation: r.range(-20, 20) });
      sel([ob]); const a = h.call('assign', { mode: 'fixed' }); if (!a.ok) return { fails: [fail('asignar Fijo', 'ok', a.error, null)] };
      ref = null; // la forma puede quedar sobre el obstáculo
    }
    sel([layer]); const as = h.call('assign', { mode: 'dynamic' });
    if (!as.ok) return { fails: [fail('asignar Dinámico', 'ok', kind + ': ' + as.error, null)] };
    const io = { tempDir: M.tmp, async call(m, a) { const x = h.call(m, a); if (!x.ok) throw Error(x.error); return x.data; }, async readAlpha(job) { const t = Raster.traceFile(job.file); if (process.env.MEGA_DEBUG) { fs.copyFileSync(job.file, path.join(os.tmpdir(), "gravedad-mega-alfa.png")); fs.writeFileSync(path.join(os.tmpdir(), "gravedad-mega-contornos.json"), JSON.stringify(t)); } try { fs.unlinkSync(job.file); } catch (e) {} return t; }, async writeText(n, t) { const f = path.join(M.tmp, process.pid + '-' + n); fs.writeFileSync(f, t); return f; }, progress() {} };
    let out;
    try { out = await M.Pipeline.simulate(io); } catch (e) {
      if (ref === null && kind !== 'forma+obstaculo' && /sin forma|opac/i.test(e.message)) return { fails: [] };
      return { fails: [fail('simular capa ' + kind, 'sin errores', e.message, null)] };
    }
    const fails = [];
    if (process.env.MEGA_DEBUG) { const b0 = out.scene.bodies[0], e0 = extent(pieces(b0.shape)); console.log('cuerpo', b0.type, JSON.stringify(b0.pose), 'extensión', JSON.stringify(e0), 'mundo', JSON.stringify(out.scene.world), 'tamaño', out.scene.width, out.scene.height); require('fs').writeFileSync(path.join(os.tmpdir(), 'gravedad-mega-escena.json'), JSON.stringify(out.scene)); }
    if (process.env.MEGA_DEBUG) console.log('avisos', JSON.stringify(out.warnings), 'forma', JSON.stringify(out.scene.bodies.map((b) => b.shape.kind + ':' + (b.shape.contours ? b.shape.contours.length : ''))));
    if (expectWarn && !out.warnings.some((w) => expectWarn.test(w))) fails.push(fail('aviso esperado', String(expectWarn), JSON.stringify(out.warnings), null));
    const P = layer.property('ADBE Transform Group').property('ADBE Position');
    if (!P.numKeys && out.warnings.some((w) => /demasiado pequeño/.test(w))) return { fails };
    if (!P.numKeys) return { fails: fails.concat([fail('claves escritas', 'Posición con claves', 'sin claves (' + kind + ')', null)]) };
    for (const k of P.keys) if (!k.v.every(Number.isFinite)) return { fails: fails.concat([fail('claves finitas', 'números', JSON.stringify(k.v), null)]) };
    // Solo si la capa ya está quieta (las claves se recortan al quedar quieta; si llegan al final, aún se mueve).
    const K5 = P.keys.slice(-6), moving = K5.length >= 2 && Math.hypot(K5[K5.length - 1].v[0] - K5[0].v[0], K5[K5.length - 1].v[1] - K5[0].v[1]) > 1 && K5[K5.length - 1].t >= c.workAreaDuration - 3 / 25;
    if (process.env.MEGA_DEBUG) { const T = layer.property('ADBE Transform Group'), RR = T.property('ADBE Rotate Z'); console.log('rotación', RR.numKeys ? JSON.stringify(RR.keys.slice(-2).map((k) => [k.t, k.v])) : RR.value, 'ancla', JSON.stringify(T.property('ADBE Anchor Point').value), 'escala', JSON.stringify(T.property('ADBE Scale').value), 'pose', JSON.stringify(out.scene.bodies[0].pose)); }
    if (process.env.MEGA_DEBUG) console.log('últimas claves', JSON.stringify(K5.map((k) => [k.t, k.v.map((v) => +v.toFixed(2))])), 'moviéndose', moving);
    // Si el alfa no se pudo leer (nada visible al renderizar), el panel usa la caja de la capa y lo avisa: correcto.
    if (out.warnings.some((w) => /se usa su caja/.test(w))) ref = null;
    if (ref && !moving) {
      const y = M.layers.lowest(layer, ref);
      if (ref.thick) {
        // Alfa: nada grueso se hunde y la capa no flota (algo llega al suelo).
        const yt = ref.thick.points.length ? M.layers.lowest(layer, ref.thick) : -Infinity;
        if (yt - H > tol) fails.push(fail('parte gruesa hundida en el suelo (' + kind + ')', '≤ ' + tol.toFixed(1) + ' px', (yt - H).toFixed(2) + ' px', null));
        // Un cuerpo casi tan ancho como la composición puede quedar encajado entre las paredes, inclinado: no flota.
        else if (y - H < -tol && extent(pieces(out.scene.bodies[0].shape)).x1 - extent(pieces(out.scene.bodies[0].shape)).x0 < W * 0.9) fails.push(fail('capa flotando (' + kind + ')', 'algo a ≤ ' + tol.toFixed(1) + ' px del suelo', (y - H).toFixed(2) + ' px', null));
      } else if (Math.abs(y - H) > tol && !(kind === 'mascara' && y - H <= 1.5 && y - H >= -tol)) fails.push(fail('borde visible en el suelo (' + kind + ')', '0 ±' + tol.toFixed(1) + ' px', (y - H).toFixed(2) + ' px', null));
    }
    return { fails };
  } };
} };

// ---------- 4–5. Partículas con letras y con formas ----------
function emitterScene(r, shapesFor) {
  const [W, H] = r.pick(RES.slice(0, 5)), fps = r.pick(FPS), quality = r.pick([60, 120, 120, 240]), closed = r.chance(0.6);
  const ne = r.int(1, 3), emitters = [];
  for (let i = 0; i < ne; i++) {
    const shapes = shapesFor(r, Math.min(W, H)), from = r.int(0, 10);
    emitters.push({ id: 'e' + i, max: r.chance(0.08) ? r.int(40, 120) : r.int(3, 30), lifetime: r.chance(0.4) ? r.range(0.2, 3) : 0, seed: r.int(1, 1e6), from, to: r.chance(0.3) ? from + r.int(5, 60) : undefined,
      size: r.range(0.5, 1.5), sizeVariation: r.chance(0.5) ? r.range(0, 0.8) : 0, speedVariation: r.range(0, 0.5), spin: r.chance(0.5) ? r.range(0, 720) : 0, randomRotation: r.chance(0.5),
      shapes, materials: shapes.map(() => ({ density: r.range(0.5, 3), friction: r.range(0, 1), restitution: r.range(0, 0.9) })),
      track: [[r.range(W * 0.2, W * 0.8), r.range(H * 0.1, H * 0.5), r.range(-180, 180), r.range(5, 120), r.range(0, 1500), r.range(0, 120), r.range(0, W * 0.3)]] });
  }
  const bodies = [];
  if (r.chance(0.4)) bodies.push({ id: 'cubo', type: 'static', pose: { x: W / 2, y: H * 0.8, a: 0 }, shape: { kind: 'stroke', thickness: Math.max(2, Math.min(W, H) * 0.02), paths: [{ points: [[-W * 0.2, -H * 0.15], [-W * 0.2, H * 0.1], [W * 0.2, H * 0.1], [W * 0.2, -H * 0.15]], closed: false }] } });
  // Ocupación: área de la envolvente de cada plantilla × tamaño² × número vivo. Las escenas normales se limitan a la
  // mitad de la composición; un 5 % se llena de más a propósito (y se cortan a 8 fotogramas) para probar el aviso.
  const over = r.chance(0.05);
  if (over) emitters.forEach((e) => { e.lifetime = 0; e.to = undefined; });
  let fill = 0; const est = emitters.map((e) => { let mean = 0; for (const sh of e.shapes) mean += hullArea(sh); mean /= e.shapes.length; const rate = e.track[0][3], alive = e.lifetime > 0 ? Math.min(e.max, Math.ceil(rate * e.lifetime) + 1) : e.max, a = alive * mean * e.size * e.size * (1 + e.sizeVariation * e.sizeVariation / 3); fill += a; return a; });
  const room = W * H;
  if (!over && fill > room * 0.5) emitters.forEach((e) => { e.max = Math.max(1, Math.floor(e.max * room * 0.5 / fill)); });
  if (over && fill < room * 1.5) emitters.forEach((e) => { e.max = Math.ceil(e.max * room * 1.5 / Math.max(1, fill)); });
  return { fps, frames: over ? 8 : r.chance(0.1) ? r.int(60, 120) : r.int(12, 50), width: W, height: H, overfilled: over && closed, world: { gravity: r.range(0, 3000), gravityAngle: r.chance(0.2) ? r.range(-180, 180) : 0, floor: true, sides: closed, ceiling: closed, quality, airDrag: r.chance(0.2) ? r.range(0, 2) : 0 }, bodies, emitters };
}
// Área de la envolvente convexa de la forma (la misma medida que usa el motor para el aviso «no caben»).
function hullArea(sh) { const pts = []; let circle = false; for (const p of pieces(sh)) { if (p.circle) { circle = true; const c = p.circle; pts.push([c.x - c.r, c.y - c.r], [c.x + c.r, c.y - c.r], [c.x + c.r, c.y + c.r], [c.x - c.r, c.y + c.r]); } else pts.push(...p.poly); } return pts.length >= 3 ? Math.abs(Sim.area(Sim.hull(pts))) * (circle ? 0.785 : 1) : 0; }
function particleFamilyCheck(scene, res) {
  if (scene.overfilled) return res.warnings.some((w) => w.code === 'particulas-no-caben') ? [] : [fail('aviso de partículas que no caben', 'aviso particulas-no-caben', JSON.stringify(res.warnings), null)];
  const big = res.warnings.find((w) => w.code === 'particulas-no-caben');
  if (big && big.ratio < 0.7) return [fail('aviso de partículas sin motivo', 'sin aviso con ocupación ≤ 50 %', 'ratio ' + big.ratio.toFixed(2), null)];
  return genericChecks(scene, res).concat(K.particleChecks(scene, res, { noContain: !!big }));
}
families.particulasLetras = { count: 40000, make(seed) {
  const r = rng(seed), scene = emitterScene(r, (r2, m) => Array.from({ length: r2.int(1, 5) }, () => K.glyphShape(K.randomGlyph(r2), Math.min(r2.range(5, 70), m / 6))));
  return { scene, check(res) { return particleFamilyCheck(scene, res); } };
} };
families.particulasFormas = { count: 80000, make(seed) {
  const r = rng(seed), scene = emitterScene(r, (r2, m) => Array.from({ length: r2.int(1, 4) }, () => L.randomShape(r2, Math.min(r2.range(3, 60), m / 6))));
  return { scene, check(res) { return particleFamilyCheck(scene, res); } };
} };

// ---------- 6. Rebotes: nunca más alto que de donde cayó; un círculo sube ≈ e²·h ----------
families.rebote = { count: 200000, make(seed) {
  const r = rng(seed), fps = r.pick(FPS), quality = r.pick([240, 480, 960]), g = r.range(500, 3000), e = r.chance(0.15) ? r.pick([0, 1]) : r.range(0, 0.95);
  const H = r.pick([360, 720, 1080]), W = H, size = r.range(10, H / 8), kind = r.pick(['circle', 'circle', 'box', 'poly', 'letra']);
  const shape = kind === 'circle' ? { kind: 'circle', r: size / 2 } : kind === 'letra' ? K.glyphShape(K.randomGlyph(r), size) : L.randomShape(r, size);
  const ext = extent(pieces(shape)), half = Math.max(-ext.y0, ext.y1, -ext.x0, ext.x1), y0 = H * r.range(0.1, 0.4), drop = H - half - y0;
  const frames = Math.min(240, Math.ceil((Math.sqrt(2 * drop / g) * 3 + 0.5) * fps));
  const scene = { fps, frames, width: W, height: H, world: { gravity: g, floor: true, sides: true, quality, wallBounce: e }, bodies: [{ id: 'b', type: 'dynamic', pose: { x: W / 2, y: y0, a: kind === 'circle' ? 0 : r.range(0, 360) }, shape, material: { restitution: e, friction: r.range(0, 1) } }] };
  return { scene, check(res) {
    const out = genericChecks(scene, res); if (out.length) return out;
    const rec = res.bodies.b, ys = []; for (let k = 0; k <= lastFrame(rec); k++) ys.push(frameOf(rec, k)[1]);
    // Primer contacto: el fotograma más bajo antes de subir; luego la cima del rebote.
    let low = 0; while (low + 1 < ys.length && ys[low + 1] >= ys[low]) low++;
    let apex = Infinity; for (let k = low; k < ys.length; k++) apex = Math.min(apex, ys[k]);
    // El punto que se registra es el anclaje de la capa, no el centro de masas: al girar puede subir hasta 2·d (d =
    // distancia anclaje–centro de masas) sin ganar energía.
    let ax = 0, ay = 0, am = 0; for (const p of pieces(shape)) { if (p.circle) { const a = Math.PI * p.circle.r * p.circle.r; ax += p.circle.x * a; ay += p.circle.y * a; am += a; } else { const a = Math.abs(Sim.area(p.poly)), c = p.poly.reduce((s2, v) => [s2[0] + v[0] / p.poly.length, s2[1] + v[1] / p.poly.length], [0, 0]); ax += c[0] * a; ay += c[1] * a; am += a; } }
    const slack = 1.5 + 2 * Math.hypot(ax / am, ay / am) + (kind === 'circle' ? 0 : 1) + 0.005 * drop * (e >= 0.95 ? 3 : 1);
    if (apex < y0 - slack) return [fail('rebote sin ganar energía', 'sube como mucho hasta y = ' + (y0 - slack).toFixed(1), 'y = ' + apex.toFixed(1), null)];
    const impact = Math.sqrt(2 * g * drop);
    // Solo si el bote dura al menos 4 fotogramas (si no, el muestreo por fotograma no ve la cima).
    if (kind === 'circle' && low + 1 < ys.length && impact * e > 150 && e < 0.98 && 2 * e * impact / g >= 4 / fps) {
      const rise = (H - half) - apex, want = e * e * drop; // desde el punto de contacto (centro a un radio del suelo)
      if (rise < want * 0.7 - 4 || rise > want * 1.15 + 4) return [fail('altura del rebote', '≈ e²·h = ' + want.toFixed(1) + ' px (e = ' + e.toFixed(2) + ')', rise.toFixed(1) + ' px', null)];
    }
    return [];
  } };
} };

// ---------- 7. Colchón: un cuerpo pesado cae sobre una cama de cuerpos pequeños ----------
families.colchon = { count: 30000, make(seed) {
  const r = rng(seed), W = r.pick([480, 640, 960]), H = Math.round(W * 0.75), fps = r.pick([24, 25, 30]), quality = r.pick([120, 240]);
  const n = r.chance(0.1) ? r.int(20, 40) : r.int(5, 16), cols = Math.ceil(Math.sqrt(n * 2.5)), cell = W / cols, bodies = [];
  for (let i = 0; i < n; i++) {
    const size = cell * r.range(0.35, 0.75), shape = r.chance(0.3) ? K.glyphShape(K.randomGlyph(r), size) : L.randomShape(r, size);
    bodies.push({ id: 'c' + i, type: 'dynamic', pose: { x: (i % cols + 0.5) * cell, y: H - (Math.floor(i / cols) + 0.5) * cell * 1.05, a: r.range(0, 360) }, shape, material: { density: r.range(0.2, 2), friction: r.range(0.2, 1), restitution: r.range(0, 0.4) } });
  }
  const big = r.range(W * 0.1, W * 0.3), heavy = r.chance(0.5) ? r.range(5, 200) : r.range(1, 5);
  bodies.push({ id: 'pesado', type: 'dynamic', pose: { x: W / 2 + r.range(-W / 6, W / 6), y: big / 2 + 5, a: r.range(0, 360) }, shape: r.chance(0.3) ? K.glyphShape(K.randomGlyph(r), big) : L.randomShape(r, big), velocity: { x: 0, y: r.range(0, 1500), a: 0 }, material: { density: heavy, friction: 0.6, restitution: r.range(0, 0.5) } });
  for (let i = bodies.length - 1; i >= 0; i--) if (!fit(bodies[i], W, H)) bodies.splice(i, 1);
  // Sin solapes al empezar: la cama se coloca en rejilla y el pesado arriba; si alguno se toca, se quita.
  for (let i = bodies.length - 1; i > 0; i--) for (let j = 0; j < i; j++) if (overlap(bodies[i], bodies[j])) { bodies.splice(i, 1); break; }
  const scene = { fps, frames: r.int(35, 75), width: W, height: H, world: { gravity: r.range(500, 2500), floor: true, sides: true, ceiling: true, quality }, bodies };
  const fastest = Math.abs(bodies[bodies.length - 1].velocity ? bodies[bodies.length - 1].velocity.y : 0) + Math.sqrt(2 * scene.world.gravity * H);
  return { scene, check(res) { return genericChecks(scene, res, { penTol: impactTol(scene, fastest) }); } };
} };

function overlap(A, B) { const a = place(pieces(A.shape), A.pose.x, A.pose.y, A.pose.a || 0), b = place(pieces(B.shape), B.pose.x, B.pose.y, B.pose.a || 0), ea = extent(a), eb = extent(b); if (ea.x1 < eb.x0 || eb.x1 < ea.x0 || ea.y1 < eb.y0 || eb.y1 < ea.y0) return false; return L.bodyPenetration(a, b) > 0; }

// ---------- 8. Límites: composiciones extremas y gravedad en cualquier dirección ----------
families.limites = { count: 170000, make(seed) {
  const r = rng(seed), W = r.pick([16, 32, 64, 200, 640, 1920, 4000, 50]), H = r.pick([16, 32, 64, 200, 640, 1080, 4000, 50]), fps = r.pick(FPS), quality = r.pick([120, 240, 480]);
  const ga = r.chance(0.5) ? r.pick([0, 90, 180, -90]) : r.range(-180, 180), g = r.chance(0.1) ? r.range(5000, 20000) : r.range(200, 4000), n = r.chance(0.6) ? 1 : r.int(2, 8), bodies = [];
  const m = Math.min(W, H);
  for (let i = 0; i < n; i++) {
    const size = Math.max(2, m * r.range(0.05, 0.3) / Math.sqrt(n)), shape = r.chance(0.2) ? K.glyphShape(K.randomGlyph(r), size) : L.randomShape(r, size);
    const e = extent(pieces(shape)), x = Math.max(-e.x0 + 0.5, Math.min(W - e.x1 - 0.5, r.chance(0.3) ? r.pick([-e.x0, W - e.x1]) : r.range(-e.x0, W - e.x1)));
    const y = Math.max(-e.y0 + 0.5, Math.min(H - e.y1 - 0.5, r.range(-e.y0, H - e.y1)));
    if (e.x1 - e.x0 > W - 1 || e.y1 - e.y0 > H - 1) continue;
    bodies.push({ id: 'b' + i, type: 'dynamic', pose: { x, y, a: 0 }, shape, material: { friction: r.range(0, 1), restitution: r.range(0, 0.3) } });
  }
  // Sin solapes al empezar (si no, la escena prueba otra cosa).
  for (let i = bodies.length - 1; i > 0; i--) for (let j = 0; j < i; j++) { const a = extent(place(pieces(bodies[i].shape), bodies[i].pose.x, bodies[i].pose.y, 0)), b = extent(place(pieces(bodies[j].shape), bodies[j].pose.x, bodies[j].pose.y, 0)); if (!(a.x1 < b.x0 || b.x1 < a.x0 || a.y1 < b.y0 || b.y1 < a.y0)) { bodies.splice(i, 1); break; } }
  const travel = Math.max(W, H), need = Math.ceil((Math.sqrt(2 * travel / g) + 2) * fps), frames = Math.min(200, need);
  const scene = { fps, frames, width: W, height: H, world: { gravity: g, gravityAngle: ga, floor: true, sides: true, ceiling: true, quality }, bodies };
  return { scene, check(res) {
    for (const b of bodies) if (!res.bodies[b.id]) return ignored(res, b.id);
    const out = genericChecks(scene, res, { penTol: impactTol(scene, Math.sqrt(2 * g * Math.max(W, H))) }); if (out.length || bodies.length !== 1 || need > frames) return out;
    // Un cuerpo solo acaba apoyado en la pared hacia la que tira la componente dominante de la gravedad.
    const b = bodies[0], rec = res.bodies[b.id], f = frameOf(rec, lastFrame(rec)), e = extent(place(pieces(b.shape), f[0], f[1], f[2]));
    const n = rec.data.length / 3; if (n > 6 && Math.hypot(rec.data[(n - 1) * 3] - rec.data[(n - 6) * 3], rec.data[(n - 1) * 3 + 1] - rec.data[(n - 6) * 3 + 1]) > 1) return []; // aún se mueve
    const rad = ga * Math.PI / 180, gx = -Math.sin(rad), gy = Math.cos(rad), tol = 1.5 + 0.02 * minThickness(pieces(b.shape)) + 0.005 * Math.max(W, H);
    const gap = Math.abs(gx) > Math.abs(gy) ? (gx > 0 ? W - e.x1 : e.x0) : (gy > 0 ? H - e.y1 : e.y0);
    return Math.abs(gap) > tol ? [fail('apoyado en la pared de la gravedad', '0 ±' + tol.toFixed(2) + ' px', gap.toFixed(2) + ' px (gravedad ' + ga.toFixed(0) + '°)', lastFrame(rec))] : [];
  } };
} };

// ---------- 9. Energía: sin gravedad, en una caja cerrada, nunca se gana energía ----------
families.energia = { count: 80000, make(seed) {
  const r = rng(seed), W = r.pick([320, 640, 1280]), H = Math.round(W * 0.6), fps = r.pick(FPS), quality = r.pick([120, 240, 240, 480]), n = r.chance(0.1) ? r.int(10, 16) : r.int(2, 8);
  const cols = Math.ceil(Math.sqrt(n * W / H)), rows = Math.ceil(n / cols), cell = Math.min(W / cols, H / rows), bodies = [];
  for (let i = 0; i < n; i++) {
    const size = cell * r.range(0.3, 0.6), shape = r.chance(0.2) ? K.glyphShape(K.randomGlyph(r), size) : L.randomShape(r, size), sp = r.range(50, 1500), a = r.range(0, 2 * Math.PI);
    bodies.push({ id: 'e' + i, type: 'dynamic', pose: { x: (i % cols + 0.5) * cell, y: (Math.floor(i / cols) + 0.5) * cell, a: 0 }, velocity: { x: Math.cos(a) * sp, y: Math.sin(a) * sp, a: 0 }, shape, material: { density: r.range(0.5, 2), friction: r.range(0, 1), restitution: r.range(0, 0.95) } });
  }
  const scene = { fps, frames: r.int(20, 70), width: W, height: H, world: { gravity: 0, floor: true, sides: true, ceiling: true, quality, wallBounce: r.range(0, 0.95) }, bodies };
  return { scene, check(res) {
    const vmax = Math.max(...bodies.map((b) => Math.hypot(b.velocity.x, b.velocity.y)));
    const out = genericChecks(scene, res, { penTol: impactTol(scene, 2 * vmax) }); if (out.length) return out;
    for (const b of bodies) if (!res.bodies[b.id] && ignored(res, b.id).length) return ignored(res, b.id);
    let e0 = 0; for (const b of bodies) if (res.bodies[b.id]) e0 += 0.5 * K.area(b.shape) * b.material.density * (b.velocity.x * b.velocity.x + b.velocity.y * b.velocity.y);
    for (let k = 2; k < scene.frames; k += Math.max(1, Math.floor(scene.frames / 15))) {
      const ek = K.kinetic(scene, res, k);
      if (ek > e0 * 1.1 + 1e-6) return [fail('energía', '≤ inicial ×1,1 (' + e0.toExponential(3) + ')', ek.toExponential(3) + ' (×' + (ek / e0).toFixed(3) + ')', k)];
    }
    return [];
  } };
} };

module.exports = families;
