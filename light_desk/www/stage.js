/* Virtual stage: a small room in real perspective. Beams come from the motor positions, so depth and motor lag are visible.
   Room in meters: x right, y towards the viewer, z up, floor at 0. Drag to look around. */
(function (root) {
const R = Math.PI / 180, SIDE = 3.4, BACK = -3, FRONT = 4.2, TOP = 2.8, LAMP = 2.55, AREA_X = 2.9, AREA_Y = 2.4, limit = (x, a, b) => Math.min(b, Math.max(a, x));
const VIEWS = { front: [0, 6], angle: [-32, 24], top: [0, 86] };
const PEOPLE = [[-2.3, 1.5], [-1.9, 1.8], [.2, 2], [1.7, 1.3], [2.1, 1.7]];
const unit = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const hull = p => { p = p.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); const half = q => { const h = []; for (const c of q) { while (h.length > 1 && (h[h.length - 1][0] - h[h.length - 2][0]) * (c[1] - h[h.length - 2][1]) - (h[h.length - 1][1] - h[h.length - 2][1]) * (c[0] - h[h.length - 2][0]) <= 0) h.pop(); h.push(c); } h.pop(); return h; }; return half(p).concat(half(p.reverse())); };
/* First surface a ray meets: floor, back wall, side walls. The room is open to the front. */
const meet = (o, d) => { let t = 20, s = ''; const f = (v, n) => { if (v > 1e-6 && v < t) { t = v; s = n; } }; if (d[2] < 0) f(-o[2] / d[2], 'floor'); if (d[1] < 0) f((BACK - o[1]) / d[1], 'back'); if (d[1] > 0) f((FRONT - o[1]) / d[1], ''); if (d[0]) f(((d[0] > 0 ? SIDE : -SIDE) - o[0]) / d[0], d[0] > 0 ? 'right' : 'left'); if (d[2] > 0) f((TOP - o[2]) / d[2], ''); return { p: o.map((x, i) => x + d[i] * t), s }; };
class Stage {
  constructor(cv, rig, view) { this.cv = cv; this.rig = rig; this.highlight = -1; this.outline = null; this.g = cv.getContext('2d'); this.view = view || [...VIEWS.angle]; this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(cv); this.resize(); }
  setView(az, el) { this.view = [limit(az, -80, 80), limit(el, 2, 88)]; this.resize(); }
  camera() { // looks at the middle of the room, zoom fits the room into the picture
    const [a, e] = this.view, az = a * R, el = e * R, D = 10, c = this.eye = [Math.sin(az) * Math.cos(el) * D, Math.cos(az) * Math.cos(el) * D, 1.3 + Math.sin(el) * D];
    const f = [-Math.sin(az) * Math.cos(el), -Math.cos(az) * Math.cos(el), -Math.sin(el)], r = [Math.cos(az), -Math.sin(az), 0], up = cross(f, r); // left-handed room
    this.raw = p => { const q = [p[0] - c[0], p[1] - c[1], p[2] - c[2]], z = Math.max(.3, q[0] * f[0] + q[1] * f[1] + q[2] * f[2]); return [(q[0] * r[0] + q[1] * r[1]) / z, -(q[0] * up[0] + q[1] * up[1] + q[2] * up[2]) / z, z]; };
    const box = []; for (const x of [-SIDE, SIDE]) for (const y of [BACK, 1.9]) for (const z of [0, TOP]) box.push(this.raw([x, y, z]));
    const xs = box.map(p => p[0]), ys = box.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), k = this.k = Math.min(this.W * .97 / (x1 - x0), this.H * .95 / (y1 - y0)), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    this.at = p => { const q = this.raw(p); return [this.W / 2 + (q[0] - mx) * k, this.H / 2 + (q[1] - my) * k, k / q[2]]; }; // third value: pixels per meter there
  }
  resize() {
    const r = this.cv.getBoundingClientRect(), d = this.d = Math.min(1.75, devicePixelRatio || 1); if (!r.width) return;
    const W = Math.round(r.width * d), H = Math.round(r.height * d); if (this.W !== W || this.H !== H) { this.W = this.cv.width = W; this.H = this.cv.height = H; }
    const N = this.rig.fixtures.length; this.lamps = this.rig.fixtures.map((l, i) => [N > 1 ? -2.65 + 5.3 * i / (N - 1) : 0, 0, LAMP]); this.camera();
    const c = this.back = this.back || document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'), at = this.at, path = (pts, close) => { g.beginPath(); pts.forEach((p, i) => { const q = at(p); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); if (close) g.closePath(); };
    g.fillStyle = '#080708'; g.fillRect(0, 0, W, H); const F = FRONT, face = (pts, col) => { path(pts, true); g.fillStyle = col; g.fill(); };
    face([[-SIDE, BACK, 0], [SIDE, BACK, 0], [SIDE, F, 0], [-SIDE, F, 0]], '#221d20'); g.strokeStyle = '#30292d'; g.lineWidth = Math.max(1, d * .8);
    for (let x = -3; x <= 3; x++) { path([[x, BACK, 0], [x, F, 0]]); g.stroke(); } for (let y = BACK; y <= F; y++) { path([[-SIDE, y, 0], [SIDE, y, 0]]); g.stroke(); }
    face([[-SIDE, BACK, 0], [SIDE, BACK, 0], [SIDE, BACK, TOP], [-SIDE, BACK, TOP]], '#1b181b'); this.walls = { floor: 1, back: 1 };
    for (const [n, x] of [['left', -SIDE], ['right', SIDE]]) if (Math.abs(this.eye[0]) < SIDE || Math.sign(x) !== Math.sign(this.eye[0])) { this.walls[n] = 1; face([[x, BACK, 0], [x, F, 0], [x, F, TOP], [x, BACK, TOP]], '#171417'); }
    g.strokeStyle = '#4a4347'; path([[-SIDE, BACK, 0], [SIDE, BACK, 0]]); g.stroke(); path([[-SIDE, BACK, 0], [-SIDE, BACK, TOP], [SIDE, BACK, TOP], [SIDE, BACK, 0]]); g.stroke();
  }
  // Gobo pattern in the unit circle, left half in color 1, right half in color 2
  pattern(kind, r, c, c2, a) {
    const g = this.g, P = Math.PI * 2, ell = (x, y, rx, ry, w = 0) => { g.moveTo(x * r + rx * r * Math.cos(w), y * r + rx * r * Math.sin(w)); g.ellipse(x * r, y * r, rx * r, ry * r, w, 0, P); };
    const sides = c === c2 ? [[c, -1.2, 2.4]] : [[c, -1.2, 1.17], [c2, .03, 1.17]];
    for (const [f, x0, b] of sides) {
      g.save(); g.beginPath(); g.rect(x0 * r, -1.2 * r, b * r, 2.4 * r); g.clip(); g.fillStyle = g.strokeStyle = `rgba(${f},${a})`; g.beginPath();
      if (kind === 'bubbles') for (let k = 0; k < 26; k++) { const q = Math.sqrt((k + .5) / 26) * .9, w = k * 2.4; ell(q * Math.cos(w), q * Math.sin(w), .05 + .05 * (k % 3), .05 + .05 * (k % 3)); }
      else if (kind === 'burst') for (let ring = 1; ring < 4; ring++) for (let k = 0; k < 9; k++) { const w = k / 9 * P + ring * .35; ell(Math.cos(w) * ring * .28, Math.sin(w) * ring * .28, .05 * ring, .035 * ring, w + 1.57); }
      else if (kind === 'clover') for (let k = 0; k < 3; k++) for (let j = 0; j < 7; j++) { const w = k / 3 * P - .5, q = j ? .2 : 0, v = j / 6 * P; ell(Math.cos(w) * .55 + Math.cos(v) * q, Math.sin(w) * .55 + Math.sin(v) * q, .08, .08); }
      else if (kind === 'maze') for (let k = 0; k < 16; k++) { const x = (k % 4 - 1.5) * .42, y = (Math.floor(k / 4) - 1.5) * .42; g.rect((x - .15) * r, (y - .15) * r, (k % 3 ? .28 : .5) * r, (k % 5 ? .16 : .34) * r); }
      else if (kind === 'ring') { ell(0, 0, .95, .95); g.moveTo(.66 * r, 0); g.arc(0, 0, .66 * r, 0, P, true); }
      else if (kind === 'zebra' || kind === 'swirl') { g.lineWidth = r * .15; if (kind === 'zebra') for (let k = -3; k < 4; k++) { const h = Math.sqrt(1 - (k / 3.6) ** 2) * .9; g.moveTo(-h * r, k * .27 * r); g.bezierCurveTo(-h * .3 * r, (k * .27 - .25) * r, h * .3 * r, (k * .27 + .25) * r, h * r, k * .27 * r); } else for (let k = 0; k < 8; k++) { const w = k / 8 * P; g.moveTo(Math.cos(w) * .25 * r, Math.sin(w) * .25 * r); g.quadraticCurveTo(Math.cos(w + .2) * .7 * r, Math.sin(w + .2) * .7 * r, Math.cos(w + .8) * .92 * r, Math.sin(w + .8) * .92 * r); } g.stroke(); g.beginPath(); }
      else ell(0, 0, 1, 1);
      g.fill(); g.restore();
    }
  }
  fillShape(p, style) { const g = this.g; g.beginPath(); p.forEach((q, i) => i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])); g.closePath(); g.fillStyle = style; g.fill(); }
  /* Points where a cone around d meets the room */
  rim(o, d, A, B, tan, n = 20, ox = 0, oy = 0) { const p = []; for (let i = 0; i < n; i++) { const w = i / n * Math.PI * 2, x = ox + Math.cos(w) * tan, y = oy + Math.sin(w) * tan; p.push(this.at(meet(o, d.map((v, j) => v + A[j] * x + B[j] * y)).p)); } return p; }
  /* Beam in the haze, brighter at the lamp */
  beam(a, rim, end, c, k) {
    const g = this.g, s = Math.max(1, a[2] * .05), v = g.createLinearGradient(a[0], a[1], end[0] + .01, end[1]); v.addColorStop(0, `rgba(${c},${Math.min(1, k)})`); v.addColorStop(.5, `rgba(${c},${k * .42})`); v.addColorStop(1, `rgba(${c},${k * .14})`);
    this.fillShape(hull([[a[0] - s, a[1]], [a[0] + s, a[1]], [a[0], a[1] - s], [a[0], a[1] + s], ...rim]), v);
  }
  /* rays: direction of each beam in the room, from Aim.Solver.rays */
  draw(fx, rays, blinder, t) {
    const { g, W, H, at } = this; if (!W) return; g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.drawImage(this.back, 0, 0); g.globalCompositeOperation = 'lighter';
    const on = f => f.dim * (f.strobe ? (t * f.strobe % 1 < .4 ? 1 : 0) : 1); let su = 0; const mix = [0, 0, 0];
    fx.forEach(f => { const d = on(f) * (f.kind === 'wash' ? 1.4 : .4); su += d; f.rgb.forEach((c, j) => mix[j] += c * d); });
    if (su > .02) { g.fillStyle = `rgba(${mix.map(x => Math.round(x / su))},${Math.min(.11, su * .022)})`; g.fillRect(0, 0, W, H); } // ambient light in the room
    const B = fx.map((f, i) => { const o = this.lamps[i], d = unit(rays[i]), a = unit(cross(d, Math.abs(d[1]) > .9 ? [1, 0, 0] : [0, 1, 0])), b = cross(d, a), m = meet(o, d), tan = Math.tan(Math.max(f.angle, 3) * R / 2), q = o.map((x, j) => x + d[j] * .24);
      return { f, o, d, a, b, m, tan, lens: at(q), end: at(m.p), k: Math.pow(on(f), .75), c: f.rgb.map(Math.round).join(), c2: (f.rgb2 || f.rgb).map(Math.round).join() }; });
    for (const x of B) { const { f, o, d, a, b, m, tan, end, k, c, c2 } = x; if (k < .01 || !this.walls[m.s]) continue; // light on floor and walls
      const wash = f.kind === 'wash', w = wash ? tan * 1.5 : tan * 1.08, ea = at(meet(o, d.map((v, j) => v + a[j] * w)).p), eb = at(meet(o, d.map((v, j) => v + b[j] * w)).p), rim = this.rim(o, d, a, b, w, 28);
      g.save(); g.beginPath(); rim.forEach((q, i) => i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])); g.closePath();
      if (wash) { g.clip(); g.transform(ea[0] - end[0], ea[1] - end[1], eb[0] - end[0], eb[1] - end[1], end[0], end[1]); const v = g.createRadialGradient(0, 0, 0, 0, 0, 1.1); v.addColorStop(0, `rgba(${c},${.8 * k})`); v.addColorStop(.6, `rgba(${c},${.4 * k})`); v.addColorStop(1, `rgba(${c},0)`); g.fillStyle = v; g.fillRect(-3, -3, 6, 6); }
      else if (f.gobo === 'open' && !f.rgb2) { g.fillStyle = `rgba(${c},${.8 * k})`; g.fill(); }
      else { g.clip(); g.transform((ea[0] - end[0]) / 100, (ea[1] - end[1]) / 100, (eb[0] - end[0]) / 100, (eb[1] - end[1]) / 100, end[0], end[1]); g.rotate(f.spin * 6.283); this.pattern(f.gobo, 96, c, c2, .85 * k); }
      g.restore(); }
    if (this.outline) { const p = this.outline.map(q => at(q)); g.globalCompositeOperation = 'source-over'; g.beginPath(); p.forEach((q, i) => i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])); g.closePath(); g.strokeStyle = '#5fd36f'; g.lineWidth = 2 * this.d; g.stroke(); }
    const flat = Math.max(0, 1 - this.view[1] / 60); // guests give a sense of size, they fade out when seen from above
    if (flat > .05) { g.globalCompositeOperation = 'source-over'; g.globalAlpha = Math.min(1, flat * 1.6); g.fillStyle = '#050405'; for (const [x, y] of PEOPLE) { const p = at([x, y, 0]), h = at([x, y, 1.6]), n = at([x, y, 1.38]), m = at([x, y, .8]), w = p[2]; g.beginPath(); g.ellipse(h[0], h[1], w * .09, w * .115, 0, 0, 7); g.fill(); g.beginPath(); g.moveTo(n[0] - w * .07, n[1] - w * .03); g.lineTo(n[0] + w * .07, n[1] - w * .03); g.quadraticCurveTo(n[0] + w * .22, n[1], n[0] + w * .21, n[1] + w * .12); g.lineTo(m[0] + w * .15, m[1]); g.lineTo(p[0] + w * .12, p[1]); g.lineTo(p[0] - w * .12, p[1]); g.lineTo(m[0] - w * .15, m[1]); g.lineTo(n[0] - w * .21, n[1] + w * .12); g.quadraticCurveTo(n[0] - w * .22, n[1], n[0] - w * .07, n[1] - w * .03); g.fill(); } g.globalAlpha = 1; }
    g.globalCompositeOperation = 'lighter';
    for (const { f, o, d, a, b, tan, lens, end, k, c, c2 } of B) { if (k < .01) continue; const rim = this.rim(o, d, a, b, tan);
      if (f.kind === 'wash') { this.beam(lens, this.rim(o, d, a, b, tan * 1.35), end, c, .28 * k); this.beam(lens, rim, end, c, .3 * k); this.beam(lens, this.rim(o, d, a, b, tan * .6), end, c, .2 * k); continue; }
      const n = { open: 1, bubbles: 6, zebra: 4, maze: 5, swirl: 5, burst: 7, clover: 3, ring: 6 }[f.gobo] || 1; this.beam(lens, rim, end, c, (n === 1 && !f.rgb2 ? .75 : .16) * k);
      if (n === 1 && !f.rgb2) { this.beam(lens, this.rim(o, d, a, b, tan * .4), end, '255,255,255', .2 * k); continue; }
      const m = n === 1 ? 2 : n; for (let i = 0; i < m; i++) { const w = (i / m + f.spin) * 6.283, z = n === 1 ? .5 : .66, e = d.map((v, j) => v + (a[j] * Math.cos(w) + b[j] * Math.sin(w)) * tan * z); this.beam(lens, this.rim(o, e, a, b, tan * (n === 1 ? .5 : .85 / m + .1), 10), at(meet(o, e).p), i % 2 ? c2 : c, .5 * k); } }
    if (blinder > .02) { const p = at([0, 0, LAMP]), v = g.createRadialGradient(p[0], p[1], 0, p[0], p[1], W * .8); v.addColorStop(0, `rgba(255,232,200,${.5 * blinder})`); v.addColorStop(1, 'rgba(255,210,160,0)'); g.fillStyle = v; g.fillRect(0, 0, W, H); }
    g.globalCompositeOperation = 'source-over'; g.lineCap = 'butt'; // truss and moving heads
    const l = at([-SIDE + .2, 0, TOP]), r = at([SIDE - .2, 0, TOP]); g.strokeStyle = '#4a4548'; g.lineWidth = Math.max(2, l[2] * .07); g.beginPath(); g.moveTo(l[0], l[1]); g.lineTo(r[0], r[1]); g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `500 ${11 * this.d}px Barlow, sans-serif`;
    B.slice().sort((x, y) => at(x.o)[2] - at(y.o)[2]).forEach(x => { const i = B.indexOf(x), { f, o, d, k, lens } = x, p = at(o), top = at([o[0], o[1], TOP]), s = p[2], tail = at(o.map((v, j) => v - d[j] * .14));
      g.strokeStyle = '#39343a'; g.lineCap = 'round'; g.lineWidth = s * .15; g.beginPath(); g.moveTo(top[0], top[1]); g.lineTo(p[0], p[1]); g.stroke();
      g.strokeStyle = '#4d474e'; g.lineWidth = s * (f.kind === 'wash' ? .3 : .24); g.beginPath(); g.moveTo(tail[0], tail[1]); g.lineTo((p[0] + lens[0]) / 2, (p[1] + lens[1]) / 2); g.stroke();
      const face = (this.eye[0] - o[0]) * d[0] + (this.eye[1] - o[1]) * d[1] + (this.eye[2] - o[2]) * d[2], h = f.rgb.map(c => Math.round(40 + (c * .6 + 255 * .4 - 40) * k)), z = s * (f.kind === 'wash' ? .15 : .11), n = Math.abs(face) / 10, w = Math.atan2(lens[1] - p[1], lens[0] - p[0]); g.fillStyle = `rgb(${h})`; if (face > -4 || k > .01) { g.beginPath(); g.ellipse(lens[0], lens[1], z * Math.max(.3, n), z, w, 0, 7); g.fill(); }
      if (i === this.highlight) { g.strokeStyle = '#fff'; g.lineWidth = 2 * this.d; g.beginPath(); g.arc(p[0], p[1], s * .38, 0, 7); g.stroke(); }
      g.fillStyle = '#cfc9c8'; g.fillText(i + 1, top[0], Math.max(8 * this.d, top[1] - 9 * this.d)); });
  }
}
Object.assign(Stage, { VIEWS, LAMP, AREA_X, AREA_Y }); root.Stage = Stage;
})(this);
