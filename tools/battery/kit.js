'use strict';
/*
 * Megabatería · utilidades: letras reales (atlas de test/fixtures/glyphs), codificador PNG independiente del
 * decodificador del panel, generadores de alfa (manchas, aros, islas, ruido, líneas de 1 px…) y comprobaciones de
 * partículas (finitos, contención, vida, número máximo).
 */
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const Raster = require('../../src/engine/raster.js'), Sim = require('../../src/engine/sim.js'), L = require('./lib.js');

// ---------- Letras ----------
const GLYPHS = path.join(__dirname, '..', '..', 'test', 'fixtures', 'glyphs');
let atlas = null;
function fonts() {
  if (atlas) return atlas;
  const index = JSON.parse(fs.readFileSync(path.join(GLYPHS, 'index.json'), 'utf8'));
  atlas = {};
  for (const id of Object.keys(index)) atlas[id] = Object.assign({ id, img: null }, index[id], { chars: Array.from(index[id].chars) });
  return atlas;
}
const glyphCache = new Map();
// Alfa de una letra recortada a su caja (coordenadas 0..w, 0..h) o null si no tiene píxeles opacos.
function glyph(fontId, ch) {
  const key = fontId + '|' + ch;
  if (glyphCache.has(key)) return glyphCache.get(key);
  const f = fonts()[fontId];
  if (!f.img) f.img = Raster.decode(fs.readFileSync(path.join(GLYPHS, fontId + '.png')));
  const i = f.chars.indexOf(ch), cx = (i % f.cols) * f.cell, cy = Math.floor(i / f.cols) * f.cell;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  const a = new Uint8Array(f.cell * f.cell);
  for (let y = 0; y < f.cell; y++) for (let x = 0; x < f.cell; x++) { const v = f.img.alpha(cx + x, cy + y); a[y * f.cell + x] = v; if (v >= 128) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } }
  let g = null;
  if (x1 >= 0) {
    const w = x1 - x0 + 1, h = y1 - y0 + 1, data = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = a[(y + y0) * f.cell + x + x0];
    g = { font: fontId, ch, w, h, data, alpha: (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : data[y * w + x]) };
  }
  glyphCache.set(key, g);
  return g;
}
function randomGlyph(r) {
  const ids = Object.keys(fonts());
  for (;;) { const f = fonts()[r.pick(ids)], g = glyph(f.id, r.pick(f.chars)); if (g) return g; }
}
// Contorno de la letra trazado como lo hace el panel, centrado en su caja y escalado a `size` px de alto.
const traceCache = new Map();
function glyphShape(g, size) {
  const key = g.font + '|' + g.ch;
  let contours = traceCache.get(key);
  if (!contours) { contours = Raster.trace({ width: g.w, height: g.h, alpha: g.alpha }); traceCache.set(key, contours); }
  const k = size / Math.max(g.w, g.h);
  return { kind: 'poly', contours: contours.map((c) => c.map((p) => [(p[0] - g.w / 2) * k, (p[1] - g.h / 2) * k])) };
}

// ---------- PNG ----------
const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(buf) { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(tag, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(tag, 'ascii'), data]), crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
// Codifica un alfa (Uint8Array w·h) con el formato pedido. Devuelve { png, expected } donde expected es el alfa que
// el decodificador debe devolver (cuantizado si el formato no guarda 256 niveles), o { png, error } si no es compatible.
function encodePng(w, h, alpha, o, r) {
  const type = o.type, depth = o.depth, filters = o.filters || [0];
  const expected = new Uint8Array(w * h);
  let channels, palette = null, trns = null, pix;
  if (type === 6 || type === 4) { channels = type === 6 ? 4 : 2; for (let i = 0; i < w * h; i++) expected[i] = alpha[i]; }
  else if (type === 3) {
    channels = 1;
    const levels = Math.min(256, 1 << depth), vals = []; for (let i = 0; i < levels; i++) vals.push(Math.round(i * 255 / (levels - 1)));
    palette = Buffer.alloc(levels * 3, 200); trns = Buffer.from(vals);
    pix = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) { const idx = Math.round(alpha[i] / 255 * (levels - 1)); pix[i] = idx; expected[i] = vals[idx]; }
  } else { channels = type === 2 ? 3 : 1; for (let i = 0; i < w * h; i++) expected[i] = alpha[i] >= 128 ? 255 : 0; }
  const bitsPerPixel = channels * depth, bpp = Math.max(1, bitsPerPixel >> 3), stride = Math.ceil(w * bitsPerPixel / 8);
  const rows = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = alpha[y * w + x], i = y * w + x;
    if (type === 3) { const bit = x * depth, at = y * stride + (bit >> 3); rows[at] |= pix[i] << (8 - depth - (bit & 7)); continue; }
    // Color del píxel: tono variable; en gris/RGB con tRNS el color clave (0) marca lo transparente.
    let vals;
    if (type === 6) vals = [180, 60, (x * 7) & 255, a];
    else if (type === 4) vals = [(x * 3) & 255, a];
    else if (type === 2) vals = a >= 128 ? [1 + (x & 127), 2, 3] : [0, 0, 0];
    else vals = [a >= 128 ? 1 + (y & 127) : 0];
    for (let c = 0; c < channels; c++) {
      if (depth === 16) rows.writeUInt16BE(vals[c] * 257, y * stride + (x * channels + c) * 2);
      else rows[y * stride + x * channels + c] = vals[c];
    }
  }
  if (type === 0 || type === 2) { trns = Buffer.alloc(type === 0 ? 2 : 6); }
  // Filtros por fila (0–4), como los usa cualquier codificador.
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const f = filters[y % filters.length]; raw[y * (stride + 1)] = f;
    for (let x = 0; x < stride; x++) {
      const v = rows[y * stride + x], a = x >= bpp ? rows[y * stride + x - bpp] : 0, up = y ? rows[(y - 1) * stride + x] : 0, c = y && x >= bpp ? rows[(y - 1) * stride + x - bpp] : 0;
      let pred = 0;
      if (f === 1) pred = a; else if (f === 2) pred = up; else if (f === 3) pred = (a + up) >> 1;
      else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); pred = pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      raw[y * (stride + 1) + 1 + x] = (v - pred) & 255;
    }
  }
  const z = zlib.deflateSync(raw, { level: o.level === undefined ? 6 : o.level });
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = type; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const parts = [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr)];
  if (o.text) parts.push(chunk('tEXt', Buffer.from('Software\0Adobe After Effects', 'latin1')));
  if (palette) parts.push(chunk('PLTE', palette));
  if (trns) parts.push(chunk('tRNS', trns));
  // IDAT partido en trozos de tamaño variable (como hacen After y otros programas).
  const pieces = o.split || 1, size = Math.ceil(z.length / pieces);
  for (let i = 0; i < z.length; i += size) parts.push(chunk('IDAT', z.subarray(i, i + size)));
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return { png: Buffer.concat(parts), expected };
}

// ---------- Alfas sintéticos ----------
// Devuelve { w, h, alpha: Uint8Array, kind }. Bordes suavizados (antialias) en la mayoría.
function randomAlpha(r) {
  const kind = r.pick(['mancha', 'aro', 'islas', 'estrella', 'barra', 'ruido', 'linea1px', 'texto', 'degradado', 'pixel', 'vacio', 'agujeros']);
  const w = r.int(kind === 'pixel' ? 1 : 6, r.chance(0.1) ? 400 : 160), h = r.int(kind === 'pixel' ? 1 : 6, r.chance(0.1) ? 400 : 160), a = new Uint8Array(w * h);
  const soft = r.chance(0.7) ? r.range(0.5, 2.5) : 0;
  const cover = (d) => (soft ? Math.max(0, Math.min(255, Math.round((0.5 - d / soft) * 255))) : d <= 0 ? 255 : 0);
  const cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2;
  if (kind === 'mancha' || kind === 'estrella') {
    const n = kind === 'estrella' ? r.int(3, 9) * 2 : r.int(5, 12), radii = []; for (let i = 0; i < n; i++) radii.push(kind === 'estrella' ? (i % 2 ? r.range(0.3, 0.6) : 1) : r.range(0.55, 1));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const dx = x + 0.5 - cx, dy = y + 0.5 - cy, ang = (Math.atan2(dy, dx) / (2 * Math.PI) + 1) % 1 * n, i = Math.floor(ang), t = ang - i, rr = (radii[i] * (1 - t) + radii[(i + 1) % n] * t) * (R - 1); a[y * w + x] = cover(Math.hypot(dx, dy) - rr); }
  } else if (kind === 'aro' || kind === 'agujeros') {
    const t = r.range(0.1, 0.5) * R;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy); a[y * w + x] = cover(Math.abs(d - (R - 1 - t / 2)) - t / 2); }
    if (kind === 'agujeros') for (let k = 0; k < r.int(1, 6); k++) { const hx = r.range(0, w), hy = r.range(0, h), hr = r.range(1, R / 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.hypot(x + 0.5 - hx, y + 0.5 - hy) < hr) a[y * w + x] = 0; }
  } else if (kind === 'islas') {
    const n = r.int(2, 8);
    for (let k = 0; k < n; k++) { const ix = r.range(0, w), iy = r.range(0, h), ir = r.range(1.5, Math.max(2, R / 2.5)); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = cover(Math.hypot(x + 0.5 - ix, y + 0.5 - iy) - ir); if (v > a[y * w + x]) a[y * w + x] = v; } }
  } else if (kind === 'barra') {
    const ang = r.range(0, Math.PI), th = r.range(1, Math.max(1.5, R / 3)), c = Math.cos(ang), s = Math.sin(ang);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const dx = x + 0.5 - cx, dy = y + 0.5 - cy; a[y * w + x] = cover(Math.max(Math.abs(-s * dx + c * dy) - th / 2, Math.abs(c * dx + s * dy) - R * 0.9)); }
  } else if (kind === 'ruido') {
    const p = r.range(0.05, 0.6); for (let i = 0; i < w * h; i++) a[i] = r.chance(p) ? r.int(0, 255) : 0;
  } else if (kind === 'linea1px') {
    const x0 = r.int(0, w - 1), y0 = r.int(0, h - 1), horiz = r.chance(0.5); for (let i = 0; i < (horiz ? w : h); i++) a[horiz ? y0 * w + i : i * w + x0] = 255;
  } else if (kind === 'texto') {
    const g = randomGlyph(r), k = Math.min(w / g.w, h / g.h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = g.alpha(Math.floor(x / k), Math.floor(y / k));
  } else if (kind === 'degradado') {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = Math.round(x / Math.max(1, w - 1) * 255);
  } else if (kind === 'pixel') {
    a[r.int(0, w * h - 1)] = 255;
  }
  return { w, h, alpha: a, kind };
}

// ---------- Partículas ----------
function particleChecks(scene, res, opts) {
  opts = opts || {};
  const fails = [], fail = (check, expected, observed, frame) => fails.push({ check, expected, observed, frame });
  const byId = {}; (scene.emitters || []).forEach((e) => { byId[e.id] = e; });
  const counts = {};
  const w = scene.world || {}, closed = w.floor && w.sides && w.ceiling;
  for (const p of res.particles) {
    const e = byId[p.emitter];
    counts[p.emitter] = (counts[p.emitter] || 0) + 1;
    for (let i = 0; i < p.data.length; i++) if (!Number.isFinite(p.data[i])) { fail('partícula finita', 'valores finitos', p.emitter + '#' + p.index, p.from); return fails; }
    const n = p.data.length / 3;
    if (e.lifetime > 0 && n > Math.max(1, Math.round(e.lifetime * scene.fps)) + 1) { fail('vida de la partícula', '≤ ' + Math.round(e.lifetime * scene.fps) + ' fotogramas', n, p.from); return fails; }
    if (p.from < (e.from || 0) || (e.to !== undefined && e.to !== null && p.from >= e.to)) { fail('ventana de emisión', 'nace entre ' + (e.from || 0) + ' y ' + e.to, p.from, p.from); return fails; }
    if (closed && !opts.noContain) {
      // Tolerancia: 2 px + 3 % del grosor + lo que avanza en un subpaso a la velocidad del emisor (choque contra la pared).
      const shape = (e.shapes || [e.shape])[p.template], ps = L.pieces(shape), speed = Math.max(...e.track.map((f) => Math.abs(f[4] || 0))) * (1 + (e.speedVariation || 0)) + Math.sqrt(2 * Math.abs((scene.world && scene.world.gravity) || 0) * Math.max(scene.width, scene.height));
      const tol = 2 + 0.03 * L.minThickness(ps) * p.scale + 0.3 * speed / (scene.fps * L.substeps(scene));
      for (let k = 0; k < n; k += Math.max(1, Math.floor(n / 6))) {
        const ex = L.extent(L.place(ps, p.data[k * 3], p.data[k * 3 + 1], p.data[k * 3 + 2], p.scale));
        const out = Math.max(-ex.x0, -ex.y0, ex.x1 - scene.width, ex.y1 - scene.height);
        // Una partícula que nace fuera (emisor fuera de la composición) no cuenta.
        const born = L.extent(L.place(ps, p.data[0], p.data[1], p.data[2], p.scale)), bornOut = Math.max(-born.x0, -born.y0, born.x1 - scene.width, born.y1 - scene.height);
        if (bornOut > tol) break;
        if (out > tol) { fail('contención de partículas', 'dentro (±' + tol.toFixed(1) + ' px)', p.emitter + '#' + p.index + ' sale ' + out.toFixed(1) + ' px', p.from + k); return fails; }
      }
    }
  }
  for (const id of Object.keys(byId)) if ((counts[id] || 0) > byId[id].max) fail('máximo de partículas', '≤ ' + byId[id].max, counts[id], null);
  return fails;
}

// Energía cinética de traslación aproximada (masa = área visible × densidad) entre dos fotogramas.
function kinetic(scene, res, k) {
  let e = 0;
  for (const b of scene.bodies || []) {
    if (b.type !== 'dynamic') continue;
    const rec = res.bodies[b.id]; if (!rec) continue; // cuerpo demasiado pequeño, ignorado con aviso
    const f0 = L.frameOf(rec, k - 1), f1 = L.frameOf(rec, k); if (!f0 || !f1) continue;
    const m = area(b.shape) * ((b.material && b.material.density) || 1), vx = (f1[0] - f0[0]) * scene.fps, vy = (f1[1] - f0[1]) * scene.fps;
    e += 0.5 * m * (vx * vx + vy * vy);
  }
  return e;
}
function area(shape) {
  const b = Sim.buildPieces(shape); let a = b.circle ? Math.PI * b.circle.r * b.circle.r : 0;
  for (const q of b.pieces) a += Math.abs(Sim.area(q));
  return a;
}

module.exports = { fonts, glyph, randomGlyph, glyphShape, encodePng, randomAlpha, particleChecks, kinetic, area, crc32 };
