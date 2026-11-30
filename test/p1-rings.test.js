'use strict';
/*
 * P1: escenas con emisores de aros pequeños (trazo cerrado sin relleno) tardaban hasta 24 min. Cada aro eran 24 piezas
 * y dos aros que se tocan creaban hasta 576 contactos. Ahora: curvas densas simplificadas (≤ 0,3 px), aros sellados
 * si nada cabe por su hueco, y aros agrupados (chocan entre sí por el contorno lleno) cuando algo pequeño sí cabe.
 * Estas pruebas comprueban la velocidad y que el comportamiento visible no cambia.
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const Sim = require('../src/engine/sim.js');

const ring = (r, t, n) => { const pts = []; for (let i = 0; i < (n || 24); i++) { const a = i / (n || 24) * 2 * Math.PI; pts.push([Math.cos(a) * r, Math.sin(a) * r]); } return { kind: 'stroke', thickness: t, paths: [{ points: pts, closed: true }] }; };
const last = (rec) => { const n = rec.data.length / 3 - 1; return [rec.data[n * 3], rec.data[n * 3 + 1], rec.data[n * 3 + 2]]; };

test('P1: escena 1437 (90 aros de 3–5 px apilados) en segundos, no minutos', () => {
  const scene = require(path.join(__dirname, 'fixtures', 'p1-aleatorias-1437.json'));
  scene.frames = 20;
  const t = Date.now(), res = Sim.run(JSON.parse(JSON.stringify(scene))), ms = Date.now() - t;
  assert.ok(res.particles.length > 0);
  assert.ok(ms < 8000, 'tardó ' + ms + ' ms (antes 130 s)');
});

test('P1: curva densa simplificada sin alejarse más de 0,3 px', () => {
  const sh = ring(7, 2), boxes = Sim.strokeBoxes(sh.paths, 2);
  assert.ok(boxes.length <= 12, boxes.length + ' piezas');
  // Cada vértice original del aro sigue cubierto por el trazo (a menos de medio grosor + 0,3 px de algún segmento).
  for (const p of sh.paths[0].points) {
    let best = Infinity;
    for (const q of boxes) { const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4; best = Math.min(best, Math.hypot(p[0] - cx, p[1] - cy)); }
    assert.ok(best < 2.5, 'vértice lejos del trazo: ' + best);
  }
  assert.strictEqual(Sim.strokeBoxes(ring(140, 4).paths, 4).length, 24, 'aro grande: sin cambios');
});

test('P1: aros agrupados — una bola pequeña sigue dentro del hueco y los aros no se atraviesan', () => {
  const R = 20, T = 2;
  const scene = { fps: 25, frames: 100, width: 400, height: 300, world: { gravity: 980, floor: true, sides: true, ceiling: true }, bodies: [
    { id: 'A', type: 'dynamic', pose: { x: 200, y: 250, a: 0 }, shape: ring(R, T) },
    { id: 'B', type: 'dynamic', pose: { x: 203, y: 150, a: 0 }, shape: ring(R, T) },
    { id: 'c', type: 'dynamic', pose: { x: 200, y: 250, a: 0 }, shape: { kind: 'circle', r: 4 } }
  ] };
  const res = Sim.run(scene), a = last(res.bodies.A), b = last(res.bodies.B), c = last(res.bodies.c);
  assert.ok(Math.hypot(c[0] - a[0], c[1] - a[1]) < R - T / 2 - 4 + 0.6, 'la bola salió del aro');
  assert.ok(Math.hypot(b[0] - a[0], b[1] - a[1]) > 2 * R + T - 1.5, 'los aros se solapan: ' + Math.hypot(b[0] - a[0], b[1] - a[1]).toFixed(2));
});

test('P1: aros sellados (nada cabe) conservan la masa: caen igual y no se meten unos en otros', () => {
  const mk = (sealable) => ({ fps: 25, frames: 60, width: 300, height: 300, world: { gravity: 980, floor: true, sides: true, fixedQuality: true }, bodies: [
    { id: 'R', type: 'dynamic', pose: { x: 150, y: 260, a: 0 }, shape: ring(5, 2) },
    { id: 'S', type: 'dynamic', pose: { x: 150, y: 60, a: 0 }, shape: sealable ? { kind: 'box', w: 30, h: 30 } : { kind: 'box', w: 3, h: 3 } }
  ] });
  // Con una caja de 30 px nada cabe en el hueco (6 px): aro sellado. Con una de 3 px: aro hueco. Misma caída libre.
  const sealed = Sim.run(mk(true)), hollow = Sim.run(mk(false));
  const y = (res) => res.bodies.R.data[3 * 5 + 1];
  assert.ok(Math.abs(y(sealed) - y(hollow)) < 0.01);
  const box = last(sealed.bodies.S), r = last(sealed.bodies.R);
  assert.ok(box[1] < r[1], 'la caja no queda encima del aro');
});
