'use strict';
/*
 * Compatibilidad declarada: el manifiesto debe aceptar After Effects 2022 (22.0) en adelante, incluido After Effects 2027
 * (27.x, noviembre de 2026), y el host no puede depender de identificadores que cambian entre versiones.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, '..', 'src');
const manifest = fs.readFileSync(path.join(src, 'CSXS', 'manifest.xml'), 'utf8');

function hostRange() {
  const m = manifest.match(/<Host\s+Name="AEFT"\s+Version="\[([\d.]+),([\d.]+)\]"\s*\/>/);
  assert.ok(m, 'falta <Host Name="AEFT" Version="[min,max]"/>');
  return [parseFloat(m[1]), parseFloat(m[2])];
}

test('manifiesto: After Effects 2022 … 2027 y posteriores dentro del rango', () => {
  const [min, max] = hostRange();
  for (const v of [22.0, 23.0, 24.0, 25.0, 26.0, 27.0, 27.1, 28.0]) assert.ok(v >= min && v <= max, 'AE ' + v + ' fuera de [' + min + ', ' + max + ']');
});

test('manifiesto: el runtime CEP mínimo es 11 (After 2022) y no exige uno que After 2027 no traiga', () => {
  const m = manifest.match(/<RequiredRuntime\s+Name="CSXS"\s+Version="([\d.]+)"\s*\/>/);
  assert.ok(m, 'falta RequiredRuntime CSXS');
  assert.strictEqual(parseFloat(m[1]), 11);
});

test('host: sin números de comando de menú ni dependencias de app.version (cambian entre versiones)', () => {
  for (const f of fs.readdirSync(path.join(src, 'host'))) {
    const t = fs.readFileSync(path.join(src, 'host', f), 'utf8');
    assert.ok(!/executeCommand\s*\(\s*\d/.test(t), f + ' usa executeCommand con un número fijo');
    assert.ok(!/app\.version/.test(t), f + ' depende de app.version');
  }
});
