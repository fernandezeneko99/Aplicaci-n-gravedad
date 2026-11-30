'use strict';
/*
 * Capas de After simuladas con su contorno de referencia independiente (geometría analítica, no el código del host).
 * Lo usan test/geometry.test.js y la megabatería. shapeLayer(c, spec, defaultPos) crea una capa de forma y guarda en
 * l._ref los puntos densos de su borde (coordenadas de capa) y el medio grosor visible del trazo.
 */
const { Shape } = require('../../test/mock-ae.js');
let W = 1280;
const unit = [1, 0, 0, 1, 0, 0];
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const ap = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
function groupMatrix(g) { const r = (g.rotation || 0) * Math.PI / 180, s = g.scale || [100, 100], a = g.anchor || [0, 0], p = g.position || [0, 0]; return mul(mul([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), p[0], p[1]], [s[0] / 100, 0, 0, s[1] / 100, 0, 0]), [1, 0, 0, 1, -a[0], -a[1]]); }
function bezier(p0, p1, p2, p3, t) { const u = 1 - t; return [u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]; }
// Puntos densos del borde de cada forma (coordenadas del grupo).
function samples(item) {
  const out = [];
  if (item.ellipse) { const [w, h] = item.ellipse, p = item.pos || [0, 0]; for (let i = 0; i < 720; i++) { const a = i / 720 * 2 * Math.PI; out.push([p[0] + Math.cos(a) * w / 2, p[1] + Math.sin(a) * h / 2]); } }
  if (item.rect) {
    const [w, h] = item.rect, p = item.pos || [0, 0], r = Math.min(item.round || 0, w / 2, h / 2);
    for (let i = 0; i < 2000; i++) {
      const t = i / 2000 * 4, side = Math.floor(t), f = t - side;
      let pt = side === 0 ? [-w / 2 + f * w, -h / 2] : side === 1 ? [w / 2, -h / 2 + f * h] : side === 2 ? [w / 2 - f * w, h / 2] : [-w / 2, h / 2 - f * h];
      if (r) { const cx = Math.max(-w / 2 + r, Math.min(w / 2 - r, pt[0])), cy = Math.max(-h / 2 + r, Math.min(h / 2 - r, pt[1])), dx = pt[0] - cx, dy = pt[1] - cy, d = Math.hypot(dx, dy); if (d > r) pt = [cx + dx / d * r, cy + dy / d * r]; }
      out.push([pt[0] + p[0], pt[1] + p[1]]);
    }
  }
  if (item.star) {
    const st = item.star, n = st.type === 2 ? st.points : st.points * 2, v = [];
    for (let q = 0; q < n; q++) { const a = ((st.rotation || 0) - 90 + q * 360 / n) * Math.PI / 180, r = st.type !== 2 && q % 2 ? st.inner : st.outer; v.push([Math.cos(a) * r, Math.sin(a) * r]); }
    for (let q = 0; q < n; q++) { const a = v[q], b = v[(q + 1) % n]; for (let k = 0; k < 50; k++) out.push([a[0] + (b[0] - a[0]) * k / 50, a[1] + (b[1] - a[1]) * k / 50]); }
  }
  if (item.path) {
    const v = item.path, ins = item.inT || v.map(() => [0, 0]), outs = item.outT || v.map(() => [0, 0]), n = v.length, count = item.closed === false ? n - 1 : n;
    for (let j = 0; j < count; j++) { const k = (j + 1) % n; for (let s = 0; s < 120; s++) out.push(bezier(v[j], [v[j][0] + outs[j][0], v[j][1] + outs[j][1]], [v[k][0] + ins[k][0], v[k][1] + ins[k][1]], v[k], s / 120)); }
    if (item.closed === false) out.push(v[n - 1]);
  }
  return out;
}
// Crea la capa y devuelve también sus puntos de borde en coordenadas de capa y el medio grosor de trazo visible.
function shapeLayer(c, spec) {
  const l = c.layers.addShape(); l.name = spec.name || 'Forma';
  const ref = { points: [], half: 0 };
  function build(parentContents, items, m) {
    let stroke = 0, fill = false;
    items.forEach((it) => {
      if (it.group) {
        const g = parentContents.addProperty('ADBE Vector Group'), tr = g.property('ADBE Vector Transform Group');
        if (it.group.position) tr.property('ADBE Vector Position').setValue(it.group.position);
        if (it.group.scale) tr.property('ADBE Vector Scale').setValue(it.group.scale);
        if (it.group.rotation) tr.property('ADBE Vector Rotation').setValue(it.group.rotation);
        if (it.group.anchor) tr.property('ADBE Vector Anchor').setValue(it.group.anchor);
        if (it.group.opacity !== undefined) tr.property('ADBE Vector Group Opacity').setValue(it.group.opacity);
        if (it.group.opacity === 0) { build(g.property('ADBE Vectors Group'), it.group.contents, null); return; }
        build(g.property('ADBE Vectors Group'), it.group.contents, mul(m || unit, groupMatrix(it.group)));
      } else if (it.ellipse) { const e = parentContents.addProperty('ADBE Vector Shape - Ellipse'); e.property('ADBE Vector Ellipse Size').setValue(it.ellipse); if (it.pos) e.property('ADBE Vector Ellipse Position').setValue(it.pos); }
      else if (it.rect) { const r = parentContents.addProperty('ADBE Vector Shape - Rect'); r.property('ADBE Vector Rect Size').setValue(it.rect); if (it.pos) r.property('ADBE Vector Rect Position').setValue(it.pos); if (it.round) r.property('ADBE Vector Rect Roundness').setValue(it.round); }
      else if (it.star) { const s = parentContents.addProperty('ADBE Vector Shape - Star'); s.property('ADBE Vector Star Type').setValue(it.star.type || 1); s.property('ADBE Vector Star Points').setValue(it.star.points); s.property('ADBE Vector Star Outer Radius').setValue(it.star.outer); s.property('ADBE Vector Star Inner Radius').setValue(it.star.inner || 0); if (it.star.round) s.property('ADBE Vector Star Outer Roundess').setValue(it.star.round); }
      else if (it.path) { const p = parentContents.addProperty('ADBE Vector Shape - Group'), sh = new Shape(); sh.vertices = it.path; sh.inTangents = it.inT || it.path.map(() => [0, 0]); sh.outTangents = it.outT || it.path.map(() => [0, 0]); sh.closed = it.closed !== false; p.property('ADBE Vector Shape').setValue(sh); }
      else if (it.fill !== undefined) { const f = parentContents.addProperty(it.gradient ? 'ADBE Vector Graphic - G-Fill' : 'ADBE Vector Graphic - Fill'); if (it.fill === 'transparent') f.property('ADBE Vector Fill Opacity').setValue(0); if (it.fill === 'disabled') f.enabled = false; if (it.fill === true) fill = true; }
      else if (it.stroke) { const s = parentContents.addProperty(it.gradient ? 'ADBE Vector Graphic - G-Stroke' : 'ADBE Vector Graphic - Stroke'); s.property('ADBE Vector Stroke Width').setValue(it.stroke); stroke = it.stroke; }
      else if (it.modifier) { const f = parentContents.addProperty(it.modifier); if (it.mode) f.property('ADBE Vector Merge Type').setValue(it.mode); }
      if (m && (it.ellipse || it.rect || it.star || it.path)) samples(it).forEach((p) => ref.points.push(ap(m, p)));
    });
    if (m && stroke) ref.half = Math.max(ref.half, stroke / 2 * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])));
  }
  build(l.property('ADBE Root Vectors Group'), [{ group: { contents: spec.contents } }], unit);
  l.transform.position.setValue(spec.pos || [W / 2, 200]);
  if (spec.rotation) l.transform.rotation.setValue(spec.rotation);
  if (spec.scale) l.transform.scale.setValue(spec.scale);
  if (spec.anchor) l.transform.anchorPoint.setValue(spec.anchor);
  l._ref = ref;
  return l;
}
// Pose final de la capa (ya sin padre) → borde más bajo visible en la composición.
function lowest(l, ref, frame) {
  const tr = l.property('ADBE Transform Group'), P = tr.property('ADBE Position'), R = tr.property('ADBE Rotate Z');
  const pick = (prop) => prop.numKeys ? (frame === undefined ? prop.keys[prop.keys.length - 1].v : prop.valueAtTime(frame)) : prop.value;
  const p = pick(P), r = pick(R) * Math.PI / 180, s = tr.property('ADBE Scale').value, a = tr.property('ADBE Anchor Point').value;
  const m = mul(mul([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), p[0], p[1]], [s[0] / 100, 0, 0, s[1] / 100, 0, 0]), [1, 0, 0, 1, -a[0], -a[1]]);
  const k = Math.sqrt(Math.abs(s[0] * s[1])) / 100;
  let max = -Infinity; for (const q of ref.points) max = Math.max(max, ap(m, q)[1]);
  return max + (ref.half || 0) * k;
}
function mask(l, verts, opts) {
  opts = opts || {};
  const m = l.property('ADBE Mask Parade').addProperty('ADBE Mask Atom'), sh = new Shape();
  sh.vertices = verts; sh.inTangents = verts.map(() => [0, 0]); sh.outTangents = verts.map(() => [0, 0]); sh.closed = true;
  m.property('ADBE Mask Shape').setValue(sh);
  if (opts.mode) m.maskMode = opts.mode;
  if (opts.inverted) m.inverted = true;
  if (opts.expansion) m.property('ADBE Mask Offset').setValue(opts.expansion);
  return m;
}
module.exports = { unit, mul, ap, groupMatrix, bezier, samples, shapeLayer, lowest, mask, setWidth(w) { W = w; } };
