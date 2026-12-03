'use strict';
/*
 * Regresiones de la megabatería (sesión 3). Cada prueba reproduce un fallo encontrado por la batería con su caso
 * reducido o su escena guardada en test/fixtures, y falla con el motor anterior a la corrección.
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const Sim = require('../src/engine/sim.js');
const Raster = require('../src/engine/raster.js');
const L = require('../tools/battery/lib.js');

const fixture = (name) => JSON.parse(JSON.stringify(require(path.join(__dirname, 'fixtures', name))));
const last = (rec) => { const n = rec.data.length / 3 - 1; return [rec.data[n * 3], rec.data[n * 3 + 1], rec.data[n * 3 + 2]]; };
const world = (extra) => Object.assign({ fps: 25, frames: 100, width: 1080, height: 1080, world: { gravity: 980, floor: true, sides: true } }, extra);

// M1: tres o más vértices alineados en una pieza colgaban el cálculo de envolvente de planck (5 s y «Invalid array length»).
test('M1 · letra «X» de DejaVu Serif (vértices alineados): se simula sin colgarse', () => {
  const shape = fixture('glyph-x-dejavu-serif.json'), t = Date.now();
  const r = Sim.run(world({ frames: 30, width: 320, height: 180, bodies: [{ id: 'x', type: 'dynamic', pose: { x: 160, y: 40, a: 0 }, shape }] }));
  assert.ok(r.bodies.x.data.length === 90);
  assert.ok(Date.now() - t < 2000, 'tardó ' + (Date.now() - t) + ' ms');
});

// M2: un punto pequeño en una imagen grande se descartaba como mota y la capa chocaba con su caja invisible.
test('M2 · alfa: un punto de 2 px en una imagen de 300 × 300 da su propio contorno, no la caja de la imagen', () => {
  const c = Raster.trace({ width: 300, height: 300, alpha: (x, y) => (x >= 150 && x < 152 && y >= 150 && y < 152 ? 255 : 0) });
  assert.strictEqual(c.length, 1);
  for (const p of c[0]) assert.ok(p[0] >= 149 && p[0] <= 153 && p[1] >= 149 && p[1] <= 153, 'contorno lejos del punto: ' + p);
});

// M3: dos zonas opacas que solo se tocan por una esquina daban un contorno que pasaba dos veces por el mismo punto: el
// motor lo veía cruzado, avisaba y usaba la envolvente convexa (se perdían las concavidades).
test('M3 · alfa: bloques que se tocan por la esquina chocan los dos, sin aviso de contorno cruzado', () => {
  const c = Raster.trace({ width: 40, height: 40, alpha: (x, y) => ((x >= 5 && x < 20 && y >= 5 && y < 20) || (x >= 20 && x < 35 && y >= 20 && y < 35) ? 255 : 0) });
  const b = Sim.buildPieces({ kind: 'poly', contours: c });
  assert.deepStrictEqual(b.warnings, []);
  const total = b.pieces.reduce((s, q) => s + Math.abs(Sim.area(q)), 0);
  assert.ok(Math.abs(total - 450) < 5, 'área de las piezas ' + total.toFixed(1) + ' (dos bloques de 15×15)');
});

// M14: una barra diagonal fina (1–3 px) se partía en cientos de píxeles sueltos (descartados como motas): de una barra
// de 320 px solo chocaba un trozo de 8 px y el resto atravesaba el suelo.
test('M14 · alfa: barra diagonal de 2 px y 300 px de largo: un solo cuerpo de su longitud', () => {
  const c = Raster.trace({ width: 220, height: 220, alpha: (x, y) => (Math.abs(x - y) <= 1 && x > 5 && x < 215 ? 255 : 0) });
  const b = Sim.buildPieces({ kind: 'poly', contours: c }), e = L.extent(b.pieces.map((q) => ({ poly: q })));
  assert.ok(e.x1 - e.x0 > 200 && e.y1 - e.y0 > 200, 'la barra mide ' + (e.x1 - e.x0).toFixed(0) + ' × ' + (e.y1 - e.y0).toFixed(0));
});

// M4: una «%» de 8 px perdía sus círculos (la simplificación de 0,75 px los dejaba en triángulos con 3 px de hueco).
test('M4 · letra «%» de 8 px: las piezas cubren el contorno (≤ 1 px)', () => {
  const shape = fixture('glyph-percent-8px.json'), built = Sim.buildPieces(shape);
  const inside = (q, p) => { let c = false; for (let i = 0, j = q.length - 1; i < q.length; j = i++) { const a = q[i], b = q[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  const dist = (q, p) => { if (inside(q, p)) return 0; let d = Infinity; for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length], dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0; d = Math.min(d, Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1])); } return d; };
  let worst = 0;
  for (const c of shape.contours) { if (Math.abs(Sim.area(c)) < 2) continue; for (const p of c) worst = Math.max(worst, Math.min(...built.pieces.map((q) => dist(q, p)))); }
  assert.ok(worst <= 1, 'hueco de ' + worst.toFixed(2) + ' px');
});

// M5: rebote 1 (100 %): con 2 subpasos por fotograma la pelota ganaba ~2 % de altura en cada bote (acumulado).
test('M5 · pelota con rebote 1 a 60 fps y calidad Rápida: la altura de cada bote no crece (±1 %)', () => {
  const sc = world({ fps: 60, frames: 600, world: { gravity: 3000, floor: true, sides: true, quality: 60, wallBounce: 1 }, bodies: [{ id: 'b', type: 'dynamic', pose: { x: 540, y: 100, a: 0 }, shape: { kind: 'circle', r: 30 }, material: { restitution: 1, friction: 0 } }] });
  const r = Sim.run(sc), ys = []; for (let i = 0; i < r.bodies.b.data.length; i += 3) ys.push(r.bodies.b.data[i + 1]);
  const apex = []; for (let k = 1; k < ys.length - 1; k++) if (ys[k] < ys[k - 1] && ys[k] <= ys[k + 1]) apex.push(ys[k]);
  assert.ok(apex.length >= 3);
  for (const a of apex) assert.ok(a >= 100 - 0.01 * 950, 'cima en y = ' + a.toFixed(1) + ' (empezó en 100)');
});

// M6: polígonos con rebote alto ganaban energía (restitución punto a punto de Box2D 2.x: hasta un 44 % sobre la altura
// inicial con rebote 1 y un 20 % con 0,97).
test('M6 · formas con rebote 0,97–1: ninguna acaba más alta que donde empezó (energía real, centro de masas)', () => {
  let worst = -Infinity;
  for (let sd = 0; sd < 24; sd++) {
    const r = L.rng(sd), shape = L.randomShape(r, 60); if (shape.kind === 'circle') continue;
    const e = r.chance(0.5) ? 1 : 0.97, a = r.range(0, 360), fr = r.range(0, 1);
    const res = Sim.run(world({ frames: 300, world: { gravity: 980, floor: true, sides: true, quality: 240, wallBounce: e }, bodies: [{ id: 'b', type: 'dynamic', pose: { x: 540, y: 150, a }, shape, material: { restitution: e, friction: fr } }] }));
    // El punto registrado es el anclaje: puede subir 2·d (d = distancia anclaje–centro) al girar sin ganar energía.
    let cx = 0, cy = 0, m = 0; for (const p of L.pieces(shape)) { if (p.circle) continue; const ar = Math.abs(Sim.area(p.poly)); cx += p.poly.reduce((s, v) => s + v[0], 0) / p.poly.length * ar; cy += p.poly.reduce((s, v) => s + v[1], 0) / p.poly.length * ar; m += ar; }
    const slack = 2 * Math.hypot(cx / m, cy / m) + 2;
    let top = Infinity; for (let i = 3 * 13; i < res.bodies.b.data.length; i += 3) top = Math.min(top, res.bodies.b.data[i + 1]);
    worst = Math.max(worst, (150 - slack - top) / 930);
  }
  assert.ok(worst <= 0.02, 'subió un ' + (worst * 100).toFixed(1) + ' % de la caída por encima del inicio');
});

test('M6 · una caja que cae plana rebota recta (sin girar ni desplazarse)', () => {
  const r = Sim.run(world({ frames: 150, width: 1920, height: 1080, world: { gravity: 980, floor: true }, bodies: [{ id: 'a', type: 'dynamic', pose: { x: 960, y: 200, a: 0 }, shape: { kind: 'box', w: 100, h: 100 } }] }));
  for (let i = 0; i < r.bodies.a.data.length; i += 3) { assert.ok(Math.abs(r.bodies.a.data[i] - 960) < 0.5, 'se desplaza a x = ' + r.bodies.a.data[i]); assert.ok(Math.abs(r.bodies.a.data[i + 2]) < 0.5, 'gira ' + r.bodies.a.data[i + 2] + '°'); }
});

// M7: con 1 subpaso por fotograma (calidad Rápida a 60 fps) un montón de letras sacaba una partícula 9 px por la pared.
test('M7 · montón de letras en 64 × 64 a 60 fps y calidad Rápida: ninguna partícula sale', () => {
  const sc = fixture('mega-particulasLetras-1031.json'), r = Sim.run(JSON.parse(JSON.stringify(sc)));
  for (const p of r.particles) {
    const e = sc.emitters.find((x) => x.id === p.emitter), ps = L.pieces(e.shapes[p.template]);
    for (let k = 0; k < p.data.length / 3; k++) {
      const ex = L.extent(L.place(ps, p.data[k * 3], p.data[k * 3 + 1], p.data[k * 3 + 2], p.scale));
      assert.ok(Math.max(-ex.x0, -ex.y0, ex.x1 - 64, ex.y1 - 64) <= 4, p.emitter + '#' + p.index + ' sale en el fotograma ' + (p.from + k));
    }
  }
});

// M9: partículas que nacen a la vez en el mismo punto (mucho ritmo, pocos fps) se metían unas dentro de otras: 200 s.
test('M9 · 90 letras a 12 fps desde un emisor puntual: en segundos y sin nacer solapadas', () => {
  const sc = fixture('mega-particulasLetras-6021.json'), t = Date.now(), r = Sim.run(JSON.parse(JSON.stringify(sc)));
  assert.ok(Date.now() - t < 15000, 'tardó ' + (Date.now() - t) + ' ms (antes 200 s)');
  const byFrame = {};
  for (const p of r.particles) (byFrame[p.emitter + '@' + p.from] = byFrame[p.emitter + '@' + p.from] || []).push(p);
  for (const key of Object.keys(byFrame)) {
    const list = byFrame[key], e = sc.emitters.find((x) => x.id === list[0].emitter);
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const A = L.place(L.pieces(e.shapes[list[i].template]), list[i].data[0], list[i].data[1], list[i].data[2], list[i].scale), B = L.place(L.pieces(e.shapes[list[j].template]), list[j].data[0], list[j].data[1], list[j].data[2], list[j].scale);
      assert.ok(L.bodyPenetration(A, B) <= 1.5, 'nacen solapadas en ' + key);
    }
  }
});

// M10: emisores que piden más partículas de las que caben: aviso antes de calcular.
test('M10 · emisor que llena 3 veces la composición: aviso «no caben»; uno normal, sin aviso', () => {
  const em = (max) => ({ id: 'e', max, seed: 3, shape: { kind: 'circle', r: 10 }, track: [[160, 60, 90, 200, 100, 30, 100]] });
  const over = Sim.run({ fps: 25, frames: 3, width: 320, height: 180, world: { gravity: 980, floor: true, sides: true }, emitters: [em(600)] });
  assert.ok(over.warnings.some((w) => w.code === 'particulas-no-caben'));
  const ok = Sim.run({ fps: 25, frames: 3, width: 320, height: 180, world: { gravity: 980, floor: true, sides: true }, emitters: [em(40)] });
  assert.ok(!ok.warnings.some((w) => w.code === 'particulas-no-caben'));
});

// M11: las astillas de una letra muy fina (dos vértices a < 0,3 px) se descartaban y ese trozo atravesaba el suelo.
test('M11 · «¥» de Inter Thin de 12 px: ninguna parte se mete en el suelo', () => {
  const shape = fixture('glyph-yen-inter-thin-12px.json');
  const r = Sim.run({ fps: 12, frames: 35, width: 320, height: 180, world: { gravity: 1667, floor: true, sides: true, ceiling: true, quality: 480 }, bodies: [{ id: 'y', type: 'dynamic', pose: { x: 26.7, y: 32.9, a: 0 }, shape, material: { friction: 0.5, restitution: 0.1 } }] });
  for (let k = 0; k < 35; k++) { const e = L.extent(L.place(L.pieces(shape), ...L.frameOf(r.bodies.y, k))); assert.ok(e.y1 <= 180 + 2, 'fotograma ' + k + ': ' + (e.y1 - 180).toFixed(2) + ' px dentro del suelo'); }
});

// M12: un trazo en U de 8 px bajo un cuerpo 92× más denso dejaba otra pieza cruzada en su pared (presión, no velocidad).
test('M12 · trazo en U fino con un cuerpo muy pesado encima: nada queda cruzado en la pared', () => {
  const sc = fixture('mega-colchon-4.json'), r = Sim.run(JSON.parse(JSON.stringify(sc))), k = sc.frames - 1;
  const A = sc.bodies.find((x) => x.id === 'c1'), B = sc.bodies.find((x) => x.id === 'c5');
  const pen = L.bodyPenetration(L.place(L.pieces(A.shape), ...L.frameOf(r.bodies.c1, k)), L.place(L.pieces(B.shape), ...L.frameOf(r.bodies.c5, k)));
  assert.ok(pen <= 3, 'penetración ' + pen.toFixed(2) + ' px');
  assert.ok(r.warnings.some((w) => w.code === 'calidad-paredes' || w.code === 'calidad-subida'), 'calidad subida con aviso');
});

// M13: con el límite de 150:1 el tramo de calidad 960 (antes desde 200:1) ya no se alcanzaba: dos letras de 115:1
// quedaban 11 px una dentro de otra a 240 pasos/s.
test('M13 · letra 115× más densa sobre otra letra: no quedan una dentro de otra', () => {
  const sc = fixture('mega-colchon-34.json'), r = Sim.run(JSON.parse(JSON.stringify(sc))), k = sc.frames - 1;
  const A = sc.bodies.find((x) => x.id === 'c3'), B = sc.bodies.find((x) => x.id === 'pesado');
  const pen = L.bodyPenetration(L.place(L.pieces(A.shape), ...L.frameOf(r.bodies.c3, k)), L.place(L.pieces(B.shape), ...L.frameOf(r.bodies.pesado, k)));
  assert.ok(pen <= 3, 'penetración ' + pen.toFixed(2) + ' px');
});

// M15: un contorno con una púa de ida y vuelta (área nula) y ningún otro lazo no se limpiaba: unpinch devolvía el
// contorno original con la púa (caso de la batería pngAlfa 100184, píxel tocado solo por la esquina).
test('M15 · contorno con una púa de área nula: unpinch la quita', () => {
  const c = [[46, 128], [54, 128], [58, 140], [62, 140], [58, 144], [62, 160], [58, 160], [54, 164], [58, 160], [54, 156], [54, 132], [46, 132]];
  const u = Sim.unpinch([c]);
  assert.strictEqual(u.length, 1);
  assert.ok(!u[0].some((p) => p[0] === 54 && p[1] === 164), 'la punta de la púa sigue en el contorno');
  assert.strictEqual(u[0].length, c.length - 2);
});

// M16: las motas se medían en % de la imagen (0,05 %): en una imagen de 300 px una isla visible de 6×7 px se
// descartaba y atravesaba el suelo (capasAE 34500, 69 px). Ahora solo se quitan motas de menos de 2×2 px.
test('M16 · alfa: isla de 6×7 px junto a una forma grande en una imagen de 300 px: se conserva', () => {
  const w = 300, h = 320, a = new Uint8Array(w * h);
  for (let y = 10; y < 200; y++) for (let x = 20; x < 250; x++) a[y * w + x] = 255;
  for (let y = 290; y < 297; y++) for (let x = 40; x < 46; x++) a[y * w + x] = 255;
  const c = Raster.trace({ width: w, height: h, alpha: (x, y) => a[y * w + x] });
  assert.ok(c.some((k) => k.every((p) => p[1] >= 289 && p[1] <= 298)), 'la isla inferior no tiene contorno');
});

// M17: «D» de Inter Black a 32 px: soldar puntos a 0,6 px antes de simplificar (peldaños de 0,59 px) y medir la
// simplificación contra la recta, no el segmento, dejaban la esquina inferior 1,3 px fuera de las piezas.
test('M17 · «D» en escalera: las piezas cubren cada vértice del contorno (≤ 0,8 px)', () => {
  const c = [[-14.34, -16.1], [2.63, -16.1], [2.63, -15.51], [4.39, -15.51], [4.39, -14.93], [6.15, -14.93], [6.73, -13.76], [7.9, -13.76], [8.49, -12.59], [9.66, -12.59], [10.83, -11.42], [10.83, -10.25], [12, -9.66], [12, -8.49], [13.17, -7.32], [13.17, -5.56], [13.76, -5.56], [14.34, 2.63], [13.76, 2.63], [13.17, 7.32], [12.59, 7.32], [12.59, 8.49], [12, 8.49], [12, 9.66], [10.83, 10.25], [10.25, 12], [8.49, 12.59], [7.32, 14.34], [4.39, 14.93], [4.39, 15.51], [2.05, 15.51], [2.05, 16.1], [-14.34, 16.1]];
  const pieces = Sim.decompose([c]).pieces;
  const seg = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
  const inside = (q, p) => q.every((a, i) => { const b = q[(i + 1) % q.length]; return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= -1e-9; });
  for (const p of c) {
    const d = Math.min(...pieces.map((q) => inside(q, p) ? 0 : Math.min(...q.map((a, i) => seg(p, a, q[(i + 1) % q.length])))));
    assert.ok(d <= 0.8, 'vértice (' + p + ') a ' + d.toFixed(2) + ' px');
  }
});

// M20: un emisor ancho junto al techo hacía nacer cajas medio metidas en la pared; Box2D las expulsaba hacia fuera
// (particulasFormas 15828: 7,5 px por encima del techo; 35 de 52 escenas con partículas fuera de la caja cerrada).
test('M20 · emisor pegado al borde de una composición cerrada: las partículas nacen enteras dentro', () => {
  const scene = { fps: 50, frames: 30, width: 640, height: 360, world: { gravity: 2646, floor: true, sides: true, ceiling: true, quality: 120 },
    bodies: [], emitters: [{ id: 'e0', max: 16, seed: 264170, size: 1.47, sizeVariation: 0.77, speedVariation: 0.38, from: 6,
      shapes: [{ kind: 'box', w: 16.4, h: 13.5 }], materials: [{ density: 1.7, friction: 0.88, restitution: 0.13 }],
      track: [[187.1, 36.8, 45.6, 110.1, 59.3, 53.7, 87.4]] }] };
  const res = Sim.run(scene);
  assert.ok(res.particles.length > 5);
  for (const p of res.particles) {
    const ps = L.pieces(scene.emitters[0].shapes[0]);
    const ex = L.extent(L.place(ps, p.data[0], p.data[1], p.data[2], p.scale));
    assert.ok(ex.y0 >= -0.5 && ex.x0 >= -0.5 && ex.x1 <= 640.5 && ex.y1 <= 360.5, 'e0#' + p.index + ' nace fuera: ' + [ex.x0, ex.y0, ex.x1, ex.y1].map((v) => v.toFixed(1)));
  }
});

// M21: una «/» de 14 px (0,4 px de grosor) no daba ninguna pieza al trocearla y el cuerpo desaparecía de la simulación
// (aviso «sin-forma»; rebote 4783 y 25 más). Ahora usa su caja orientada.
test('M21 · letra finísima: sigue siendo un cuerpo que cae y se apoya en el suelo', () => {
  const scene = fixture('rebote-4783.json');
  const r = Sim.run(scene);
  assert.ok(!r.warnings.some((w) => w.code === 'sin-forma'), JSON.stringify(r.warnings));
  assert.ok(r.bodies.b, 'el cuerpo no existe');
  assert.ok(last(r.bodies.b)[1] > scene.bodies[0].pose.y + 50, 'no ha caído');
});

// M22: planck.js 1.0.0 calculaba la y del centro de masas de un polígono con la x (t.y = e.x + i.y). Un aro simétrico
// tenía el centro de masas a 15 px de su centro y, al girar tras el bote, subía 18 px por encima de donde salió.
test('M22 · planck: el centro de masas de un polígono irregular es su centroide', () => {
  const planck = require('../src/engine/planck.min.js'), V = planck.Vec2;
  const s = new planck.Polygon([V(0, 0), V(2, 0), V(1.9, 0.4), V(1.7, 0.7), V(1.4, 0.9), V(0, 1)]);
  const md = { mass: 0, center: V(0, 0), I: 0 }; s.computeMass(md, 1);
  assert.ok(Math.abs(md.center.x - s.m_centroid.x) < 1e-9 && Math.abs(md.center.y - s.m_centroid.y) < 1e-9, JSON.stringify(md.center) + ' ≠ ' + JSON.stringify(s.m_centroid));
});

// M23: aro de trazo con rebote 1 (rebote 109889): no puede subir por encima de donde se soltó. Además del centro de masas
// (M22), el límite de energía por contacto se saltaba con dos contactos y el paso de impacto (TOI); ahora se comprueba
// la energía mecánica al final de cada subpaso.
test('M23 · aro con rebote 1: no sube más alto de donde cayó', () => {
  const scene = fixture('rebote-109889.json'), y0 = scene.bodies[0].pose.y, rec = Sim.run(scene).bodies.b;
  let top = Infinity; for (let k = 5; k < rec.data.length / 3; k++) top = Math.min(top, rec.data[k * 3 + 1]);
  assert.ok(top >= y0 - 2, 'sube hasta y = ' + top.toFixed(1) + ' (salió de ' + y0.toFixed(1) + ')');
});

// M24: «:» de Inter Thin diminuta (letras 52): sin piezas al trocearla; la caja de reserva de M21 tapaba los dos puntos con
// una barra cuyo centro caía en el hueco. Una caja por contorno.
test('M24 · «:» diminuta: una caja por punto, cada una dentro de su punto', () => {
  const shape = fixture('colon-diminuto.json'), b = Sim.buildPieces(shape);
  assert.strictEqual(b.pieces.length, 2);
  for (const q of b.pieces) {
    const cy = q.reduce((s, p) => s + p[1], 0) / q.length;
    assert.ok(Math.abs(cy) > 4, 'centro de la pieza en y = ' + cy.toFixed(2));
  }
});

// M25: colchón 1122 (megabatería): un cuerpo 150× más denso cae sobre una cama de formas irregulares y letras. Con las
// iteraciones de Box2D por defecto (8 de velocidad, 3 de posición) dejaba dos cuerpos de la cama 18 px uno dentro de otro
// (tolerable: 9,9 px). Con 12/10, menos de la tolerancia.
test('M25 · cuerpo muy pesado sobre una cama irregular: la cama no se aplasta (≤ 9,9 px)', () => {
  const scene = fixture('colchon-1122.json'), res = Sim.run(JSON.parse(JSON.stringify(scene)));
  let worst = 0, where = '';
  const ids = scene.bodies.map((b) => b.id).filter((id) => res.bodies[id]);
  const ps = {}; for (const b of scene.bodies) ps[b.id] = L.pieces(b.shape);
  // Desde la mitad (ya asentada; el impacto del principio tiene su propia tolerancia en la batería).
  for (let k = Math.floor(scene.frames / 2); k < scene.frames; k++) {
    const placed = {}; for (const id of ids) { const f = L.frameOf(res.bodies[id], k); if (f) placed[id] = L.place(ps[id], f[0], f[1], f[2]); }
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = placed[ids[i]], b = placed[ids[j]]; if (!a || !b) continue;
      const p = L.bodyPenetration(a, b); if (p > worst) { worst = p; where = ids[i] + '↔' + ids[j] + ' fot. ' + k; }
    }
  }
  assert.ok(worst <= 9.88, 'hundimiento ' + worst.toFixed(2) + ' px (' + where + ')');
});
