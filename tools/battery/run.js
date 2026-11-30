#!/usr/bin/env node
'use strict';
/*
 * Batería de escenas del motor de Gravedad.
 *
 *   node tools/battery/run.js                     ejecuta (o retoma) la batería completa por lotes
 *   node tools/battery/run.js --pilot [N]         lote piloto: N escenas por familia (10; 30 en mega), sin guardar
 *   node tools/battery/run.js --family F --seed N repite un caso y muestra su detalle
 *   node tools/battery/run.js --reset             borra el progreso guardado
 *   (columna «limitador»: escenas en las que el motor recortó una velocidad sin causa física, B7)
 *   node tools/battery/run.js --summary [archivo] resume el progreso guardado (sin ejecutar)
 *   node tools/battery/run.js --workers 4         número de procesos (por defecto, núcleos)
 *   --suite mega                                  megabatería (1 000 000 de escenas: letras, PNG, capas de After, partículas…)
 *   --only familia1,familia2                      solo esas familias
 *
 * Progreso en qa/battery/state/ (reanudable; se reinicia solo si cambia el motor). Resumen en qa/battery/summary.json
 * y cada fallo en qa/battery/failures/<familia>-<semilla>.json (configuración, semilla, esperado, observado, fotograma
 * y caso reducido).
 */
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

// Dos baterías: «motor» (families.js, 12 700 escenas) y «mega» (mega.js, 1 000 000 de escenas: letras, PNG, capas de
// After, partículas…). Cada una guarda su progreso aparte, un archivo por lote.
const argv = process.argv.slice(2), SUITE = (isMainThread ? (argv.indexOf('--suite') >= 0 ? argv[argv.indexOf('--suite') + 1] : 'motor') : workerData.suite);
const MEGA = SUITE === 'mega', FAMILIES = MEGA ? './mega.js' : './families.js';
const ROOT = path.join(__dirname, '..', '..'), OUT = path.join(ROOT, 'qa', 'battery'), STATE = path.join(OUT, MEGA ? 'state-mega' : 'state'), FAIL = path.join(OUT, MEGA ? 'failures-mega' : 'failures');
const LOT = MEGA ? 1000 : 100, DETERMINISM_EVERY = MEGA ? 100 : 10, SUMMARY = MEGA ? 'summary-mega.json' : 'summary.json';

function engineHash() {
  const h = crypto.createHash('sha256');
  for (const f of ['sim.js', 'scene.js', 'planck.min.js'].concat(MEGA ? ['raster.js', 'pipeline.js'] : [])) h.update(fs.readFileSync(path.join(ROOT, 'src', 'engine', f)));
  for (const f of ['lib.js', 'families.js'].concat(MEGA ? ['mega.js', 'kit.js', 'layers.js'] : [])) h.update(fs.readFileSync(path.join(__dirname, f)));
  if (MEGA) { h.update(fs.readFileSync(path.join(ROOT, 'src', 'host', 'gravedad.jsx'))); h.update(fs.readFileSync(path.join(ROOT, 'src', 'host', 'geometry.jsx'))); h.update(fs.readFileSync(path.join(ROOT, 'test', 'mock-ae.js'))); }
  return h.digest('hex').slice(0, 16);
}
// Ejecuta una escena: las de motor con Sim.run; las que pasan por PNG, alfa o el host, con su exec() asíncrono.
async function runOne(made) {
  if (made.exec) { const o = await made.exec(); return { res: o.res || null, fails: o.fails }; }
  const res = Sim.run(JSON.parse(JSON.stringify(made.scene)));
  return { res, fails: made.check(res).concat(L.limiterCheck(made.scene, res)) };
}

function family(name, seed) { return name + '#' + seed; }

// ---------- Estrés: escenas grandes o extremas (se cuentan aparte) ----------
function stressScenes() {
  const L = require('./lib.js'), out = [];
  const grid = (n, size, shape, extra) => { const b = []; const cols = Math.ceil(Math.sqrt(n * 1.8)); for (let i = 0; i < n; i++) b.push(Object.assign({ id: 's' + i, type: 'dynamic', pose: { x: 40 + (i % cols) * (size * 1.3), y: 40 + Math.floor(i / cols) * (size * 1.3), a: i * 17 }, shape: shape(i) }, extra || {})); return b; };
  for (const n of [300, 600, 1000]) out.push({ name: n + ' cuerpos', scene: { fps: 30, frames: 150, width: 1920 * 2, height: 1080 * 2, world: { gravity: 980, floor: true, sides: true }, bodies: grid(n, 30, (i) => (i % 3 ? { kind: 'box', w: 26, h: 26 } : { kind: 'circle', r: 13 })) } });
  out.push({ name: '1500 partículas', scene: { fps: 30, frames: 200, width: 1920, height: 1080, world: { gravity: 980, floor: true, sides: true }, emitters: [{ id: 'e', max: 1500, seed: 1, shape: { kind: 'circle', r: 4 }, track: [[960, 100, 90, 400, 600, 90, 1200]] }] } });
  out.push({ name: 'gravedad 100000', scene: { fps: 25, frames: 100, width: 1920, height: 1080, world: { gravity: 100000, floor: true, sides: true, ceiling: true }, bodies: grid(60, 40, (i) => L.randomShape(L.rng(i + 1), 30)) } });
  out.push({ name: 'gravedad negativa -100000', scene: { fps: 25, frames: 100, width: 1920, height: 1080, world: { gravity: -100000, floor: true, sides: true, ceiling: true }, bodies: grid(40, 40, () => ({ kind: 'circle', r: 15 })) } });
  out.push({ name: 'cuerpos de 1 px', scene: { fps: 25, frames: 150, width: 640, height: 360, world: { gravity: 980, floor: true, sides: true }, bodies: grid(200, 4, () => ({ kind: 'box', w: 1, h: 1 })) } });
  out.push({ name: '8K con 200 cuerpos grandes', scene: { fps: 24, frames: 120, width: 7680, height: 4320, world: { gravity: 980, floor: true, sides: true }, bodies: grid(200, 300, (i) => L.randomShape(L.rng(i + 9), 250)) } });
  out.push({ name: '3000 fotogramas', scene: { fps: 60, frames: 3000, width: 1920, height: 1080, world: { gravity: 980, floor: true, sides: true }, bodies: grid(20, 60, () => ({ kind: 'circle', r: 25 }), { material: { restitution: 0.9 } }) } });
  out.push({ name: 'impulsos máximos del panel', scene: { fps: 12, frames: 60, width: 1920, height: 1080, world: { gravity: 0, floor: true, sides: true, ceiling: true, quality: 60 }, bodies: grid(30, 40, () => ({ kind: 'circle', r: 12 }), { velocity: { x: 100000, y: -100000, a: 100000 } }) } });
  out.push({ name: 'densidades 0,001 y 1000 apiladas', scene: { fps: 25, frames: 150, width: 1920, height: 1080, world: { gravity: 980, floor: true, sides: true }, bodies: Array.from({ length: 12 }, (_, i) => ({ id: 'p' + i, type: 'dynamic', pose: { x: 960, y: 1060 - i * 41, a: 0 }, shape: { kind: 'box', w: 200, h: 40 }, material: { density: i % 2 ? 1000 : 0.001 } })) } });
  out.push({ name: 'calidad 960 a 12 fps con 400 cuerpos', scene: { fps: 12, frames: 60, width: 1920 * 2, height: 1080 * 2, world: { gravity: 980, floor: true, sides: true, quality: 960 }, bodies: grid(400, 30, () => ({ kind: 'box', w: 24, h: 24 })) } });
  return out;
}

// ---------- Trabajador: ejecuta un lote de una familia ----------
const Sim = require('../../src/engine/sim.js'), L = require('./lib.js');
if (!isMainThread) {
  const families = require(FAMILIES);
  parentPort.on('message', async (job) => {
    if (job.stress !== undefined) {
      const s = stressScenes()[job.stress], t = Date.now(); let fails = [];
      try { const res = Sim.run(s.scene); fails = L.genericChecks(s.scene, res, { noPenetration: true, containTol: 4 }).concat(L.limiterCheck(s.scene, res)); } catch (e) { fails = [{ check: 'excepción', expected: 'sin errores', observed: e.message, frame: null }]; }
      parentPort.postMessage({ stress: job.stress, name: s.name, ms: Date.now() - t, fails });
      return;
    }
    const fam = families[job.family], results = [];
    for (let seed = job.start; seed < job.end; seed++) {
      const t = Date.now(); let made, res, fails, det = null;
      try {
        made = fam.make(seed); ({ res, fails } = await runOne(made));
        if (seed % DETERMINISM_EVERY === 0 && made.scene && res) { const again = Sim.run(JSON.parse(JSON.stringify(made.scene))); det = JSON.stringify(again.bodies) === JSON.stringify(res.bodies) && JSON.stringify(again.particles) === JSON.stringify(res.particles); }
      } catch (e) { fails = [{ check: 'excepción', expected: 'sin errores', observed: e.stack.split('\n').slice(0, 3).join(' | '), frame: null }]; }
      results.push({ seed, hash: made && made.scene ? L.hashScene(made.scene) : family(job.family, seed), ms: Date.now() - t, fails, det, lim: res && res.limited ? res.limited : 0 });
    }
    parentPort.postMessage({ family: job.family, start: job.start, end: job.end, results });
  });
  return;
}

// ---------- Proceso principal ----------
const args = argv, opt = (k) => { const i = args.indexOf('--' + k); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : null; };
const families = require(FAMILIES);

// Reduce una escena que falla: quita cuerpos, fuerzas y emisores mientras el fallo (mismo tipo) siga apareciendo.
function reduce(family, seed) {
  if (families[family].make(seed).exec) return null; // las escenas de PNG/host se repiten por semilla
  const made = families[family].make(seed), check = made.check, base = made.scene, kind = (s) => { try { const f = check(Sim.run(JSON.parse(JSON.stringify(s)))); return f.length ? f[0].check : null; } catch (e) { return 'excepción'; } };
  const target = kind(base); if (!target) return null;
  let scene = JSON.parse(JSON.stringify(base));
  for (const key of ['bodies', 'forces', 'emitters', 'joints']) {
    if (!scene[key]) continue;
    for (let i = scene[key].length - 1; i >= 0; i--) { const trial = JSON.parse(JSON.stringify(scene)); trial[key].splice(i, 1); if (kind(trial) === target) scene = trial; }
  }
  return scene;
}

async function single(family, seed) {
  const made = families[family].make(seed), { res, fails } = await runOne(made), scene = made.scene || (res && res.scene);
  console.log(JSON.stringify({ family, seed, hash: made.scene ? L.hashScene(made.scene) : family + '#' + seed, bodies: scene ? (scene.bodies || []).length : null, frames: scene ? scene.frames : null, fails }, null, 2));
  if (fails.length) { const small = reduce(family, seed); console.log('caso reducido:', JSON.stringify(small)); }
  process.exitCode = fails.length ? 1 : 0;
}

// Progreso: state/meta.json (motor) + un archivo por lote en state/lots/ (así 1 000 000 de escenas no reescriben un
// único archivo enorme en cada lote).
// readOnly (--summary): nunca borra nada; si el motor cambió, resume el progreso guardado avisando de ello.
function loadState(hash, readOnly) {
  if (!readOnly) { fs.mkdirSync(STATE, { recursive: true }); fs.mkdirSync(FAIL, { recursive: true }); }
  let meta = null; try { meta = JSON.parse(fs.readFileSync(path.join(STATE, 'meta.json'), 'utf8')); } catch (e) {}
  if (readOnly) {
    if (!meta) return { engine: hash, lots: {}, stress: {} };
    if (meta.engine !== hash) console.log('Aviso: el progreso guardado es del motor ' + meta.engine + ' (actual ' + hash + ').');
    const st = { engine: meta.engine, started: meta.started, lots: {}, stress: meta.stress || {} }, dir = path.join(STATE, 'lots');
    if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) st.lots[f.replace(/\.json$/, '').replace('_', ':')] = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    return st;
  }
  if (!meta || meta.engine !== hash) { fs.rmSync(path.join(STATE, 'lots'), { recursive: true, force: true }); meta = { engine: hash, started: new Date().toISOString(), stress: {} }; fs.writeFileSync(path.join(STATE, 'meta.json'), JSON.stringify(meta)); }
  fs.mkdirSync(path.join(STATE, 'lots'), { recursive: true });
  const st = { engine: meta.engine, started: meta.started, lots: {}, stress: meta.stress || {} };
  for (const f of fs.readdirSync(path.join(STATE, 'lots'))) st.lots[f.replace(/\.json$/, '').replace('_', ':')] = JSON.parse(fs.readFileSync(path.join(STATE, 'lots', f), 'utf8'));
  return st;
}
function saveLot(key, rows) { fs.writeFileSync(path.join(STATE, 'lots', key.replace(':', '_') + '.json'), JSON.stringify(rows)); }
function saveMeta(st) { fs.writeFileSync(path.join(STATE, 'meta.json'), JSON.stringify({ engine: st.engine, started: st.started, stress: st.stress })); }

async function battery(pilot) {
  const hash = engineHash(), st = pilot ? { engine: hash, lots: {}, stress: {} } : loadState(hash), workers = +(opt('workers') || os.cpus().length);
  const jobs = [];
  for (const name of Object.keys(families)) {
    const only = opt('only'), count = pilot ? (opt('pilot') !== true ? +opt('pilot') : MEGA ? 30 : 10) : families[name].count;
    if (only && only.split(',').indexOf(name) < 0) continue;
    for (let s = 0; s < count; s += LOT) { const key = name + ':' + s; if (!st.lots[key]) jobs.push({ family: name, start: s, end: Math.min(count, s + LOT), key }); }
  }
  const stressJobs = pilot || MEGA ? [] : stressScenes().map((_, i) => i).filter((i) => !st.stress[i]).map((i) => ({ stress: i }));
  const queue = jobs.concat(stressJobs), total = queue.length, began = Date.now();
  console.log((pilot ? 'Lote piloto' : 'Batería') + ': ' + total + ' lotes pendientes con ' + workers + ' procesos · motor ' + hash);
  let doneLots = 0;
  await new Promise((resolve) => {
    let active = 0;
    const pool = Array.from({ length: Math.min(workers, queue.length) }, () => new Worker(__filename, { workerData: { suite: SUITE } }));
    const feed = (w) => { const job = queue.shift(); if (!job) { w.terminate(); if (--active === 0) resolve(); return; } w.job = job; w.postMessage(job); };
    pool.forEach((w) => {
      active++;
      w.on('message', (m) => {
        if (m.stress !== undefined) { st.stress[m.stress] = { name: m.name, ms: m.ms, fails: m.fails }; if (!pilot) saveMeta(st); }
        else {
          st.lots[w.job.key] = m.results.map((x) => [x.seed, x.hash, x.ms, x.det, x.fails.length ? x.fails : 0, x.lim]);
          if (!pilot) saveLot(w.job.key, st.lots[w.job.key]);
          for (const x of m.results) if (x.fails.length && !pilot) fs.writeFileSync(path.join(FAIL, m.family + '-' + x.seed + '.json'), JSON.stringify({ family: m.family, seed: x.seed, engine: hash, fails: x.fails, scene: families[m.family].make(x.seed).scene || null, repetir: 'node tools/battery/run.js' + (MEGA ? ' --suite mega' : '') + ' --family ' + m.family + ' --seed ' + x.seed }, null, 1));
        }
        doneLots++;
        if (doneLots % 10 === 0 || doneLots === total) process.stdout.write('  ' + doneLots + '/' + total + ' lotes · ' + Math.round((Date.now() - began) / 1000) + ' s\n');
        feed(w);
      });
      w.on('error', (e) => { console.error('trabajador:', e.message); feed(w); });
      feed(w);
    });
    if (!pool.length) resolve();
  });
  return summarize(st, pilot);
}

function summarize(st, pilot) {
  const fam = {}, hashes = new Set(), failures = [];
  let det = 0, detFail = 0, scenes = 0, ms = 0;
  for (const key of Object.keys(st.lots)) {
    const name = key.split(':')[0]; fam[name] = fam[name] || { escenas: 0, fallos: 0, determinismo: 0, ms: 0, limitador: 0, tipos: {} };
    for (const [seed, hash, t, d, fails, lim] of st.lots[key]) {
      if (lim) fam[name].limitador++;
      scenes++; ms += t; fam[name].escenas++; fam[name].ms += t; if (hash) hashes.add(hash);
      if (d !== null && d !== undefined) { det++; fam[name].determinismo++; if (!d) { detFail++; failures.push({ family: name, seed, check: 'determinismo' }); } }
      if (fails) { fam[name].fallos++; for (const f of fails) fam[name].tipos[f.check] = (fam[name].tipos[f.check] || 0) + 1; failures.push({ family: name, seed, check: fails[0].check, expected: fails[0].expected, observed: fails[0].observed, frame: fails[0].frame }); }
    }
  }
  const stress = Object.keys(st.stress).map((i) => ({ escena: st.stress[i].name, ms: st.stress[i].ms, fallos: st.stress[i].fails.length ? st.stress[i].fails : 0 }));
  const summary = { motor: st.engine, fecha: new Date().toISOString(), escenasEjecutadas: scenes, escenasDistintas: hashes.size, repeticionesDeterminismo: det, determinismoFallido: detFail, estres: stress.length, segundosCpu: Math.round(ms / 1000), escenasConFallo: failures.filter((f) => f.check !== 'determinismo').length, familias: fam, estresDetalle: stress, fallos: failures.slice(0, 200) };
  if (!pilot) { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, SUMMARY), JSON.stringify(summary, null, 1)); }
  console.log('\nFamilia              escenas  fallos  determinismo  ms/escena  limitador');
  for (const n of Object.keys(fam)) console.log(n.padEnd(20) + String(fam[n].escenas).padStart(8) + String(fam[n].fallos).padStart(8) + String(fam[n].determinismo).padStart(14) + String(Math.round(fam[n].ms / Math.max(1, fam[n].escenas))).padStart(11) + String(fam[n].limitador).padStart(11) + (fam[n].fallos ? '  ' + JSON.stringify(fam[n].tipos) : ''));
  if (pilot && failures.length) { console.log('\nFallos (primeros 40):'); failures.slice(0, 40).forEach((f) => console.log('  ' + f.family + ' ' + f.seed + ' · ' + f.check + ' · esperado ' + f.expected + ' · observado ' + f.observed)); }
  console.log('\nEjecutadas ' + scenes + ' · distintas ' + hashes.size + ' · determinismo ' + det + ' (' + detFail + ' fallidas) · estrés ' + stress.length + ' (' + stress.filter((s) => s.fallos).length + ' con fallo) · con fallo ' + summary.escenasConFallo);
  return summary;
}

(async () => {
  if (opt('reset')) { fs.rmSync(STATE, { recursive: true, force: true }); fs.rmSync(FAIL, { recursive: true, force: true }); console.log('Progreso borrado.'); return; }
  if (opt('family') && opt('seed') !== null) return single(opt('family'), +opt('seed'));
  if (opt('summary')) { const st = loadState(engineHash(), true), s = summarize(st, true); fs.writeFileSync(path.resolve(OUT, opt('summary') !== true ? opt('summary') : SUMMARY), JSON.stringify(s, null, 1)); return; }
  const s = await battery(!!opt('pilot'));
  process.exitCode = s.escenasConFallo || s.determinismoFallido ? 1 : 0;
})();
