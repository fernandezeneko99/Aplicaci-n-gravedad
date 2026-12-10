'use strict';
// Modo en vivo (2.0): la simulación vive en expresiones dentro de cada capa, sin fotogramas clave.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { createHost, MockAE } = require('./mock-ae.js');
const Pipeline = require('../src/engine/pipeline.js');
const Raster = require('../src/engine/raster.js');

const HOST = path.join(__dirname, '..', 'src', 'host');
function setup() { const h = createHost(HOST); const c = h.project.items.addComp('Vivo', 1280, 720, 1, 4, 25); h.project.activeItem = c; return { h, c }; }
function shape(c, name, kind, size, pos) {
  const l = c.layers.addShape(); l.name = name;
  const v = l.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group').property('ADBE Vectors Group');
  v.addProperty(kind === 'circle' ? 'ADBE Vector Shape - Ellipse' : 'ADBE Vector Shape - Rect').property(kind === 'circle' ? 'ADBE Vector Ellipse Size' : 'ADBE Vector Rect Size').setValue(size);
  v.addProperty('ADBE Vector Graphic - Fill');
  l.transform.position.setValue(pos);
  return l;
}
function io(h, extra) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gravedad-vivo-')); return Object.assign({ live: true, tempDir: d, async call(m, a) { const r = h.call(m, a); if (!r.ok) throw Error(r.error); return r.data; }, async readAlpha(j) { return Raster.traceFile(j.file); }, async writeText(n, t) { const f = path.join(d, n); fs.writeFileSync(f, t); return f; }, progress() {} }, extra || {}); }
const ok = (r) => { assert.ok(r.ok, r.error); return r.data; };
const sel = (c, ls) => { for (let i = 1; i <= c.numLayers; i++) c.layer(i).selected = false; ls.forEach((l) => { l.selected = true; }); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, (msg || '') + ' ' + a + ' ≈ ' + b);
const totalKeys = (c) => c._layers.reduce((n, l) => n + ['ADBE Position', 'ADBE Rotate Z', 'ADBE Opacity'].reduce((m, k) => m + l.property('ADBE Transform Group').property(k).numKeys, 0), 0);

async function scene() {
  const { h, c } = setup();
  const floor = shape(c, 'Suelo', 'rect', [900, 40], [640, 600]);
  const ball = shape(c, 'Bola', 'circle', [60, 60], [600, 100]);
  const box = shape(c, 'Caja', 'rect', [50, 50], [660, 200]);
  box.transform.rotation.setValue(20);
  sel(c, [ball, box]); ok(h.call('assign', { mode: 'dynamic' }));
  sel(c, [floor]); ok(h.call('assign', { mode: 'fixed' }));
  return { h, c, floor, ball, box };
}

test('vivo: sin fotogramas clave; la expresión reproduce la simulación fotograma a fotograma', async () => {
  const { h, c, ball, box } = await scene();
  const out = await Pipeline.simulate(io(h));
  assert.strictEqual(out.summary.live, true);
  assert.strictEqual(out.summary.written, 2);
  assert.strictEqual(totalKeys(c), 0, 'no debe haber claves');
  for (const l of [ball, box]) {
    const rec = out.result.bodies[String(l.id)], P = l.transform.position, R = l.transform.rotation;
    assert.ok(P.expressionEnabled && P.expression.indexOf('// Gravedad en vivo') === 0);
    for (let k = 0; k < rec.data.length / 3; k += 7) {
      const t = c.workAreaStart + (rec.from + k) / c.frameRate, v = P.valueAtTime(t);
      near(v[0], rec.data[k * 3], 0.006, l.name + ' x fot. ' + k); near(v[1], rec.data[k * 3 + 1], 0.006, l.name + ' y fot. ' + k);
      near(R.valueAtTime(t), (l === box ? 20 : 0) + rec.data[k * 3 + 2] - rec.data[2], 0.011, l.name + ' giro fot. ' + k);
    }
    // El valor de debajo no se toca: sigue siendo la pose que puso el usuario.
    assert.deepStrictEqual(P.valueAtTime(1, true), l === ball ? [600, 100] : [660, 200]);
  }
  // La caja acaba apoyada en el suelo (cae 375 px y no lo atraviesa); la bola, golpeada, rueda fuera del suelo.
  const end = box.transform.position.valueAtTime(3.96);
  assert.ok(end[1] > 550 && end[1] < 560, 'caja en el suelo: ' + end[1]);
});

test('vivo: entre fotogramas interpola (desenfoque de movimiento) y fuera del tramo se mantiene', async () => {
  const { h, c, ball } = await scene();
  await Pipeline.simulate(io(h));
  const P = ball.transform.position, a = P.valueAtTime(10 / 25)[1], b = P.valueAtTime(11 / 25)[1], m = P.valueAtTime(10.5 / 25)[1];
  near(m, (a + b) / 2, 0.02, 'mitad');
  assert.deepStrictEqual(P.valueAtTime(-1), P.valueAtTime(0));
  assert.deepStrictEqual(P.valueAtTime(50), P.valueAtTime(3.96));
});

test('vivo: mover la capa y volver a simular parte de la nueva pose (se lee el valor de debajo)', async () => {
  const { h, c, ball } = await scene();
  await Pipeline.simulate(io(h));
  const sigBefore = ok(h.call('inspect', { deep: true }));
  ball.transform.position._value = [300, 150];
  const after = ok(h.call('inspect', { deep: true }));
  assert.notStrictEqual(JSON.stringify(after.sim || after.stale), JSON.stringify(sigBefore.sim || sigBefore.stale));
  const out = await Pipeline.simulate(io(h));
  const v0 = ball.transform.position.valueAtTime(0);
  near(v0[0], 300, 0.01); near(v0[1], 150, 0.01);
  assert.strictEqual(totalKeys(c), 0);
  assert.strictEqual(out.summary.written, 2);
});

test('vivo: Borrar quita las expresiones y deja la capa exactamente como estaba; la expresión previa vuelve', async () => {
  const { h, c, ball, box } = await scene();
  box.transform.position.expression = 'value + [0, 0] // mía'; box.transform.position.expressionEnabled = false;
  await Pipeline.simulate(io(h));
  assert.ok(box.transform.position.expression.indexOf('// Gravedad en vivo') === 0);
  ok(h.call('clear', {}));
  assert.strictEqual(ball.transform.position.expression, ''); assert.strictEqual(ball.transform.position.expressionEnabled, false);
  assert.deepStrictEqual(ball.transform.position.value, [600, 100]);
  assert.strictEqual(box.transform.position.expression, 'value + [0, 0] // mía'); assert.strictEqual(box.transform.position.expressionEnabled, false);
  assert.strictEqual(box.transform.rotation.value, 20);
});

test('vivo → hornear: las expresiones se cambian por claves que coinciden con la simulación', async () => {
  const { h, c, ball } = await scene();
  const live = await Pipeline.simulate(io(h));
  const baked = await Pipeline.simulate(io(h, { live: false }));
  const P = ball.transform.position;
  assert.ok(!P.expressionEnabled || P.expression.indexOf('// Gravedad en vivo') !== 0, 'sin expresión en vivo');
  assert.ok(P.numKeys > 50);
  const rec = live.result.bodies[String(ball.id)];
  near(P.valueAtTime(2)[1], rec.data[50 * 3 + 1], 0.02);
  assert.deepStrictEqual(baked.result.bodies[String(ball.id)].data, rec.data, 'misma simulación en vivo y horneada');
});

test('vivo: capa con padre: la expresión convierte a coordenadas del padre', async () => {
  const { h, c, ball } = await scene();
  const nul = c.layers.addNull(); nul.transform.position.setValue([100, 50]); nul.transform.rotation.setValue(30);
  ball.parent = nul;
  const out = await Pipeline.simulate(io(h));
  const rec = out.result.bodies[String(ball.id)], k = 60, t = k / 25;
  const w = MockAE.apply(MockAE.world(ball, t), ball.transform.anchorPoint.valueAtTime(t));
  near(w[0], rec.data[k * 3], 0.02, 'x en la composición'); near(w[1], rec.data[k * 3 + 1], 0.02, 'y en la composición');
  assert.strictEqual(ball.parent, nul, 'el padre se conserva');
});

test('vivo: partículas sin claves; al re-simular se reutilizan las mismas capas (ranuras)', async () => {
  const { h, c } = setup();
  shape(c, 'Suelo', 'rect', [1200, 40], [640, 700]);
  sel(c, [c.layer(1)]); ok(h.call('assign', { mode: 'fixed' }));
  ok(h.call('particles'));
  const em = c._layers.find((l) => l.comment === 'gravedad:emisor'), fx = em.property('ADBE Effect Parade');
  fx.property('Gravedad · Máximo').property(1)._value = 12; fx.property('Gravedad · Vida').property(1)._value = 1; fx.property('Gravedad · Desvanecer').property(1)._value = 0.3;
  const first = await Pipeline.simulate(io(h));
  const parts = () => c._layers.filter((l) => String(l.comment).indexOf('gravedad:particula:') === 0);
  assert.strictEqual(parts().length, first.result.particles.length);
  assert.strictEqual(first.summary.created, parts().length);
  assert.strictEqual(totalKeys(c), 0, 'sin claves');
  const ids = parts().map((l) => l.id).sort();
  // Cada capa sigue a su partícula: posición en un fotograma de su vida.
  const p0 = first.result.particles[0], l0 = parts().find((l) => l.name.endsWith(' · ' + (p0.index < 10 ? '00' : p0.index < 100 ? '0' : '') + p0.index));
  const k = Math.min(5, p0.data.length / 3 - 1), v = l0.transform.position.valueAtTime((p0.from + k) / 25);
  near(v[0], p0.data[k * 3], 0.006); near(v[1], p0.data[k * 3 + 1], 0.006);
  // Se desvanece al final de su vida.
  if (p0.to !== null && p0.to !== undefined) { const end = p0.to / 25; near(l0.transform.opacity.valueAtTime(end), 0, 1e-6); near(l0.transform.opacity.valueAtTime(end - 0.31), 100, 1e-6); }
  // Otra simulación con la misma escena: mismas capas, ninguna nueva.
  fx.property('Gravedad · Velocidad').property(1)._value = 500;
  const second = await Pipeline.simulate(io(h));
  assert.strictEqual(second.summary.created, 0);
  assert.deepStrictEqual(parts().map((l) => l.id).sort(), ids);
  // Menos partículas: sobran ranuras y se quitan.
  fx.property('Gravedad · Máximo').property(1)._value = 5;
  const third = await Pipeline.simulate(io(h));
  assert.strictEqual(parts().length, third.result.particles.length);
  assert.ok(third.summary.removedParticles > 0);
  ok(h.call('clear', {}));
  assert.strictEqual(parts().length, 0);
});

test('vivo: «changed» detecta al instante que se movió una capa, y vuelve a «al día» tras re-simular', async () => {
  const { h, c, ball } = await scene();
  assert.strictEqual(ok(h.call('changed', {})).sim, false);
  await Pipeline.simulate(io(h));
  let ch = ok(h.call('changed', {}));
  assert.ok(ch.sim && ch.live && !ch.stale);
  ball.transform.position._value = [500, 120];
  ch = ok(h.call('changed', {}));
  assert.ok(ch.stale, 'mover la capa la deja desactualizada');
  await Pipeline.simulate(io(h));
  assert.ok(!ok(h.call('changed', {})).stale);
  c.workAreaDuration = 3;
  assert.ok(ok(h.call('changed', {})).stale, 'cambiar el área de trabajo también');
  await Pipeline.simulate(io(h, { live: false }));
  assert.strictEqual(ok(h.call('changed', {})).live, false, 'horneada ya no está en vivo');
});

// Regresión 2.0: pasar a vivo tras hornear dejaba las claves horneadas debajo de la expresión.
test('vivo tras hornear: las claves horneadas se quitan, vuelven las del usuario y el padre', async () => {
  const { h, c, ball, box } = await scene();
  const holder = c.layers.addNull(); holder.name = 'Soporte'; holder.transform.position.setValue([100, 50]);
  box.parent = holder;
  ball.transform.opacity.setValueAtTime(0, 100); ball.transform.opacity.setValueAtTime(1, 40);
  ball.transform.scale.setValueAtTime(0, [100, 100]); ball.transform.scale.setValueAtTime(2, [150, 150]);
  await Pipeline.simulate(io(h, { live: false }));
  assert.ok(ball.transform.position.numKeys > 20 && box.parent === null, 'horneado');
  const out = await Pipeline.simulate(io(h));
  assert.strictEqual(out.summary.live, true);
  for (const l of [ball, box]) {
    assert.strictEqual(l.transform.position.numKeys, 0, l.name + ' sin claves de posición');
    assert.strictEqual(l.transform.rotation.numKeys, 0, l.name + ' sin claves de giro');
    assert.ok(/Gravedad en vivo/.test(l.transform.position.expression), l.name + ' en vivo');
  }
  assert.strictEqual(box.parent, holder, 'vuelve el padre');
  assert.strictEqual(ball.transform.opacity.numKeys, 2, 'claves del usuario intactas');
  assert.strictEqual(ball.transform.scale.numKeys, 2);
  // Con el padre de vuelta, la expresión sigue dando la posición simulada en coordenadas de la composición.
  const rec = out.result.bodies[String(box.id)], k = rec.data.length / 3 - 1, t = c.workAreaStart + (rec.from + k) / c.frameRate;
  const w = MockAE.apply(MockAE.world(holder, t), box.transform.position.valueAtTime(t));
  near(w[0], rec.data[k * 3], 0.02, 'x final'); near(w[1], rec.data[k * 3 + 1], 0.02, 'y final');
  assert.strictEqual(ok(h.call('changed')).stale, false);
});

// Proyectos con el motor de expresiones heredado (ExtendScript, ECMAScript 3), el de los proyectos antiguos:
// todas las variantes de expresión que escribe Gravedad deben ser ES3 (el mock las analiza con acorn ES3).
test('vivo: todas las expresiones son ES3 y funcionan con el motor heredado de After', async () => {
  const { h, c, floor, ball, box } = await scene();
  h.project.expressionEngine = 'extendscript';
  const sep = shape(c, 'Separada', 'rect', [40, 40], [400, 150]), str = sep.property('ADBE Transform Group');
  str.property('ADBE Position').dimensionsSeparated = true; str.property('ADBE Position_0').setValue(400); str.property('ADBE Position_1').setValue(150);
  const nul = c.layers.addNull(); nul.transform.position.setValue([80, 40]); box.parent = nul;
  sel(c, [sep]); ok(h.call('assign', { mode: 'dynamic' }));
  sel(c, [ball]); ok(h.call('particles'));
  const em = c._layers.find((l) => l.comment === 'gravedad:emisor'), fx = em.property('ADBE Effect Parade');
  fx.property('Gravedad · Máximo').property(1)._value = 6; fx.property('Gravedad · Vida').property(1)._value = 1; fx.property('Gravedad · Desvanecer').property(1)._value = 0.3;
  const out = await Pipeline.simulate(io(h));
  assert.deepStrictEqual(out.summary.problems, []);
  let checked = 0;
  for (const l of c._layers) for (const k of ['ADBE Position', 'ADBE Position_0', 'ADBE Position_1', 'ADBE Rotate Z', 'ADBE Opacity']) {
    const p = l.property('ADBE Transform Group').property(k);
    if (!p || !/^\/\/ Gravedad en vivo/.test(p.expression)) continue;
    assert.strictEqual(p.expressionError, '', l.name + ' ' + k);
    for (let t = -0.5; t < 4.5; t += 0.37) p.valueAtTime(t);
    checked++;
  }
  assert.ok(checked >= 10, 'expresiones comprobadas: ' + checked);
});

// Si After rechaza una expresión (error al evaluarla), la capa no se queda con una expresión rota y desactivada:
// se deja como estaba y el panel lo avisa.
test('vivo: una expresión que After rechaza se retira y se avisa', async () => {
  const { h, c, ball, box } = await scene();
  ball.transform.rotation.expression = 'wiggle(1, 5)'; ball.transform.rotation.expressionEnabled = true;
  MockAE.rejectExpressions = new RegExp('d=\\[' + 600 + ',100,');
  try {
    const out = await Pipeline.simulate(io(h));
    assert.strictEqual(out.summary.written, 1, 'solo la caja');
    assert.ok(out.warnings.some((w) => /Bola/.test(w) && /expresi/.test(w)), JSON.stringify(out.warnings));
    for (const k of ['ADBE Position', 'ADBE Rotate Z']) assert.ok(!/Gravedad en vivo/.test(ball.property('ADBE Transform Group').property(k).expression), 'bola sin expresión de Gravedad: ' + k);
    assert.strictEqual(ball.transform.rotation.expression, 'wiggle(1, 5)', 'vuelve la expresión del usuario');
    assert.strictEqual(ball.transform.rotation.expressionEnabled, true);
    assert.ok(/Gravedad en vivo/.test(box.transform.position.expression), 'la caja sí');
  } finally { MockAE.rejectExpressions = null; }
});

// Tamaño según la vida (Crecer al nacer / Encoger al morir): en vivo con expresión y horneado con claves, misma curva.
test('partículas: crecer al nacer y encoger al morir, iguales en vivo y horneadas', async () => {
  const run = async (live, frameRate) => {
    const h = createHost(HOST); const c = h.project.items.addComp('Vida', 1280, 720, 1, 4, frameRate); h.project.activeItem = c;
    shape(c, 'Suelo', 'rect', [1200, 40], [640, 700]); sel(c, [c.layer(1)]); ok(h.call('assign', { mode: 'fixed' }));
    ok(h.call('particles'));
    const em = c._layers.find((l) => l.comment === 'gravedad:emisor'), fx = em.property('ADBE Effect Parade');
    const set = (n, v) => { fx.property('Gravedad · ' + n).property(1)._value = v; };
    set('Máximo', 8); set('Vida', 1); set('Desvanecer', 0); set('Crecer al nacer', 0.2); set('Encoger al morir', 0.3);
    const out = await Pipeline.simulate(io(h, { live }));
    const parts = c._layers.filter((l) => String(l.comment).indexOf('gravedad:particula:') === 0);
    assert.ok(parts.length >= 4, 'partículas: ' + parts.length);
    return { c, out, parts };
  };
  for (const fps of [25, 30]) {
    const a = await run(true, fps), b = await run(false, fps);
    assert.strictEqual(a.out.result.particles.length, b.out.result.particles.length);
    for (const p of a.out.result.particles) {
      const name = ' · ' + (p.index < 10 ? '00' : p.index < 100 ? '0' : '') + p.index;
      const la = a.parts.find((l) => l.name.endsWith(name)), lb = b.parts.find((l) => l.name.endsWith(name));
      const Sa = la.transform.scale, birth = p.from / fps, full = Sa.valueAtTime(birth, true)[0];
      assert.ok(/Gravedad en vivo/.test(Sa.expression) && Sa.numKeys === 0, 'en vivo: expresión de escala sin claves');
      assert.ok(lb.transform.scale.numKeys >= 2 && !/Gravedad en vivo/.test(lb.transform.scale.expression), 'horneado: claves');
      near(Sa.valueAtTime(birth)[0], 0, 0.01, 'nace con tamaño 0');
      near(Sa.valueAtTime(birth + 0.1)[0], full / 2, 0.01, 'a mitad de crecer');
      if (p.to !== null && p.to !== undefined) {
        const end = p.to / fps;
        near(Sa.valueAtTime(end)[0], 0, 0.01, 'muere con tamaño 0');
        if (end - birth > 0.6) near(Sa.valueAtTime((birth + end) / 2)[0], full, 1e-6, 'tamaño completo a mitad de vida');
      }
      // Horneado = en vivo en cualquier instante de su vida.
      const last = p.to !== null && p.to !== undefined ? p.to / fps : birth + 1;
      for (let t = birth; t <= last; t += 0.013) near(lb.transform.scale.valueAtTime(t)[0], Sa.valueAtTime(t)[0], 0.02, 'horneado ≈ vivo t=' + t.toFixed(3));
    }
  }
});

// Diagnóstico: la autoprueba del host pasa en el modelo y no deja nada en el proyecto.
test('diagnóstico: la autoprueba del host pasa y no deja composiciones ni capas', async () => {
  const { h, c } = await scene();
  const items = h.project.numItems, layers = c.numLayers;
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gravedad-diag-')), f = path.join(d, 'diagnostico.jsx');
  fs.writeFileSync(f, 'Gravedad._incoming = {"prueba":42};\n');
  const r = ok(h.call('selftest', { file: f }));
  assert.ok(r.ok, JSON.stringify(r.steps));
  assert.ok(r.steps.length >= 8);
  assert.strictEqual(h.project.numItems, items); assert.strictEqual(c.numLayers, layers);
  // Con una expresión que After rechaza, la autoprueba lo dice.
  MockAE.rejectExpressions = /d=\[10,20/;
  try { const bad = ok(h.call('selftest', {})); assert.ok(!bad.ok && bad.steps.some((s) => !s.ok && /posici/.test(s.name)), JSON.stringify(bad.steps)); }
  finally { MockAE.rejectExpressions = null; }
  assert.strictEqual(h.project.numItems, items);
});

// Si After no acepta ninguna expresión, la simulación se escribe en claves y se avisa: la escena se mueve igualmente.
test('vivo: si After rechaza todas las expresiones, se escriben claves y se avisa', async () => {
  const { h, c, ball, box } = await scene();
  MockAE.rejectExpressions = /Gravedad en vivo/;
  try {
    const out = await Pipeline.simulate(io(h));
    assert.ok(out.summary.fallback, 'cambio a claves');
    assert.ok(ball.transform.position.numKeys > 20 && box.transform.position.numKeys > 20);
    assert.ok(out.warnings.some((w) => /En vivo no funcionó/.test(w)), JSON.stringify(out.warnings));
    for (const l of [ball, box]) assert.ok(!/Gravedad en vivo/.test(l.transform.position.expression));
  } finally { MockAE.rejectExpressions = null; }
});
