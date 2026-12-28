/* Aiming: turns a point of the movement frame into pan and tilt of one real moving head.
   Lamp space: z points straight down, pan 0 swings along x. Angles are degrees from the middle of the motor range.
   A frame is four corners [pan, tilt] in the order back left, back right, front right, front left.
   Four corners fix a map from the square -1..1 to beam directions. How the lamp hangs, see hanging(), only matters for drawing and moving them. */
(function (root) {
'use strict';
const R = Math.PI / 180, clamp = (x, a, b) => x < a ? a : x > b ? b : x, lerp = (a, b, k) => a + (b - a) * k;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const direction = (pan, tilt) => [Math.sin(tilt * R) * Math.cos(pan * R), Math.sin(tilt * R) * Math.sin(pan * R), Math.cos(tilt * R)];

/* Corners to a map, or null if they do not form a usable frame (wrong order, almost a line) */
function makeFrame(corners) {
  if (!Array.isArray(corners) || corners.length !== 4 || corners.some(c => !c)) return null;
  const c = corners.map(k => direction(k[0], k[1])); if (c.some(k => k[2] < .26)) return mapFrame(c);
  const n = cross(c[1], c[2]), det = dot(c[0], n); if (Math.abs(det) < 2e-4) return mapFrame(c);
  const l0 = dot(c[3], n) / det, l1 = -dot(c[0], cross(c[3], c[2])) / det, l2 = dot(c[0], cross(c[1], c[3])) / det; // l0 c0 - l1 c1 + l2 c2 = c3
  if ([l0, l1, l2].some(l => !(l > .02 && l < 50))) return mapFrame(c);
  const a = c[0].map(x => x * l0), b = c[1].map(x => x * l1), d = c[3], e = c[2].map(x => x * l2), X = a.map((x, i) => (b[i] - x) / 2), Y = a.map((x, i) => (d[i] - x) / 2), Z = a.map((x, i) => (x + e[i]) / 2);
  const D = dot(X, cross(Y, Z)); if (Math.abs(D) < 1e-6) return null;
  // home: the point of the frame straight below the lamp, every movement starts from here
  const at = (u, v) => X.map((x, i) => x * u + Y[i] * v + Z[i]);
  const locate = w => { const q = dot(X, cross(Y, w)) / D; return q > 1e-9 ? [dot(w, cross(Y, Z)) / D / q, dot(X, cross(w, Z)) / D / q] : [9, 9]; };
  const inside = (pan, tilt) => locate(direction(pan, tilt)).every(x => Math.abs(x) <= 1.0001); let home = locate([0, 0, 1]); const below = inside(0, 0);
  home = Math.abs(home[0]) < 1.2 && Math.abs(home[1]) < 1.2 ? home.map(h => clamp(h, -.9, .9)) : [0, 0];
  return { home, below, inside, locate, at };
}
/* Areas that reach up to the horizon or above, which no flat surface has: laid out on a map, straight down in the middle, distance = angle.
   null if the corners cross over, lie on a line or one dents the shape. */
const toMap = d => { const r = Math.hypot(d[0], d[1]), k = r < 1e-9 ? 0 : Math.atan2(r, d[2]) / r; return [d[0] * k, d[1] * k]; }, fromMap = ([x, y]) => { const m = Math.hypot(x, y), k = m < 1e-9 ? 1 : Math.sin(m) / m; return [x * k, y * k, Math.cos(m)]; };
function mapFrame(c) {
  const q = c.map(toMap), turn = i => { const [a, b, d] = [q[i], q[(i + 1) % 4], q[(i + 2) % 4]]; return (b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0]); }, t = [0, 1, 2, 3].map(turn);
  if (!(t.every(x => x > .01) || t.every(x => x < -.01))) return null;
  const [A, B, C, D] = [0, 1].map(i => [q[0][i] + q[1][i] + q[2][i] + q[3][i], q[1][i] + q[2][i] - q[0][i] - q[3][i], q[2][i] + q[3][i] - q[0][i] - q[1][i], q[0][i] + q[2][i] - q[1][i] - q[3][i]].map(x => x / 4)).reduce((x, y) => x.map((v, i) => [v, y[i]]));
  const flat = (u, v) => [0, 1].map(i => A[i] + B[i] * u + C[i] * v + D[i] * u * v);
  const locate = w => { const g = toMap(w); let u = 0, v = 0; for (let i = 0; i < 25; i++) { const f = flat(u, v), e = [g[0] - f[0], g[1] - f[1]], x = [B[0] + D[0] * v, B[1] + D[1] * v], y = [C[0] + D[0] * u, C[1] + D[1] * u], det = x[0] * y[1] - x[1] * y[0]; if (Math.abs(det) < 1e-9) return [9, 9]; const du = (e[0] * y[1] - e[1] * y[0]) / det, dv = (x[0] * e[1] - x[1] * e[0]) / det; u = clamp(u + du, -2, 2); v = clamp(v + dv, -2, 2); if (Math.abs(du) + Math.abs(dv) < 1e-9) break; }
    const f = flat(u, v); return Math.hypot(f[0] - g[0], f[1] - g[1]) < 1e-5 ? [u, v] : [9, 9]; };
  const inside = (pan, tilt) => locate(direction(pan, tilt)).every(x => Math.abs(x) <= 1.0001), h = locate([0, 0, 1]);
  return { home: Math.abs(h[0]) < 1.2 && Math.abs(h[1]) < 1.2 ? h.map(x => clamp(x, -.9, .9)) : [0, 0], below: inside(0, 0), inside, locate, at: (u, v) => fromMap(flat(u, v)) };
}
/* How a lamp hangs, from its inverts and pan zero: lamp space to the room and back. Room: right, front, up. */
function hanging(l) {
  const a = (l.panZero || 0) * R, c = Math.cos(a), s = Math.sin(a), p = l.panInvert ? -1 : 1, t = l.tiltInvert ? -1 : 1;
  return { toRoom: ([x, y, z]) => [t * (x * c + y * s), t * p * (y * c - x * s), -z], fromRoom: ([x, y, z]) => { const u = t * x, v = t * p * y; return [u * c - v * s, u * s + v * c, -z]; } };
}
/* Without saved corners: a square below the lamp, from maximum swing, inverts and pan zero */
function defaultCorners(l, p) {
  const s = Math.tan(Math.min(p.swing, 80) * R);
  return [[-s, -s], [s, -s], [s, s], [-s, s]].map(([x, y]) => { const pan = Math.atan2(y, x) / R, back = Math.abs(pan) > 90, z = back ? pan - Math.sign(pan) * 180 : pan, t = Math.atan(Math.hypot(x, y)) / R * (back ? -1 : 1);
    return [z * (l.panInvert ? -1 : 1) + (l.panZero || 0), clamp(t * (l.tiltInvert ? -1 : 1), -p.tiltRange / 2, p.tiltRange / 2)]; });
}
/* The corners of one lamp for another one that hangs the same way, whatever their inverts, pan zero and tilt range are */
function copyCorners(corners, from, to, p) {
  const s = l => [l.panInvert ? -1 : 1, l.tiltInvert ? -1 : 1], [a, b] = [s(from), s(to)];
  return corners.map(c => { if (!c) return c; const pan = (c[0] - (from.panZero || 0)) * a[0] * b[0] + (to.panZero || 0), tilt = c[1] * a[1] * b[1], most = p.panRange / 2;
    const same = [0, -360, 360].map(x => [pan + x, tilt]).concat([-180, 180, -540, 540].map(x => [pan + x, -tilt])).filter(x => Math.abs(x[0]) <= most).sort((x, y) => Math.abs(x[0] - pan) - Math.abs(y[0] - pan))[0] || [clamp(pan, -most, most), tilt]; // the same direction can be reached in several ways
    return [same[0], clamp(same[1], -p.tiltRange / 2, p.tiltRange / 2)]; });
}
/* Moves a whole area by degrees: 'side' to the right, 'depth' to the front, 'turn' around the lamp. null if a corner gets out of reach. */
function moveCorners(corners, axis, deg, p, l) {
  const H = hanging(l), c = Math.cos(deg * R), s = Math.sin(deg * R); let lost = false;
  const out = corners.map(([pan, tilt]) => { let [x, y, z] = H.toRoom(direction(pan, tilt)); if (axis === 'side') [x, z] = [x * c - z * s, z * c + x * s]; else if (axis === 'depth') [y, z] = [y * c - z * s, z * c + y * s]; else [x, y] = [x * c - y * s, y * c + x * s];
    const d = H.fromRoom([x, y, z]), q = solve(d, { pan, tilt }, p, 9, null, true); if (dot(d, direction(q.pan, q.tilt)) < .99999) lost = true; return [q.pan, q.tilt]; });
  return !lost && makeFrame(out) ? out : null;
}
const saved = l => makeFrame(l.frame), frameOf = (l, p) => saved(l) || makeFrame(defaultCorners(l, p));

/* Pan and tilt for a beam direction. The same line can be reached with many motor positions: pan half a turn further with tilt to the other side,
   or a full turn further. Pan takes the nearest one.
   Near straight down that is not enough: a beam that passes just beside this point would force the head through half a turn for almost no visible change.
   So pan only turns as far as needed to keep the beam within a few degrees, a bit more while it moves fast, and corrects the rest slowly. */
const MISS = 5, MISS_MOVING = .16, SETTLE = 30; // degrees, extra degrees per degree/s of beam speed, degrees/s
function solve(d, prev, p, dt, F, exact) { // exact: always on the point, for setting the room limits
  if (prev && !(Number.isFinite(prev.pan) && Number.isFinite(prev.tilt))) prev = null;
  const r = Math.hypot(d[0], d[1]), theta = Math.atan2(r, d[2]) / R, most = p.panRange / 2, m = Math.hypot(r, d[2]) || 1, u = d.map(x => x / m); let pan = prev ? prev.pan : 0, speed = 0;
  if (prev && prev.u && dt > 0) speed = lerp(prev.speed || 0, Math.acos(clamp(dot(u, prev.u), -1, 1)) / R / dt, clamp(dt * 8, 0, 1));
  if (r > 1e-9) { const phi = Math.atan2(d[1], d[0]) / R; let best = null, cost = Infinity;
    for (let k = -5; k <= 5; k++) { const x = phi + k * 180; if (Math.abs(x) > most) continue; const c = Math.abs(x - pan) + .12 * Math.abs(x); if (c < cost) { cost = c; best = x; } }
    if (best === null) best = clamp(Math.abs(phi) > 90 ? phi - Math.sign(phi) * 180 : phi, -most, most); // small motor range: as close as possible
    if (!prev) pan = best; else { const miss = exact ? 0 : Math.sin(Math.min(MISS + MISS_MOVING * speed, 25) * R), free = theta > 90 ? 0 : Math.asin(Math.min(1, miss / Math.sin(theta * R))) / R, way = best - pan, size = Math.abs(way);
      pan += Math.sign(way) * Math.min(size, Math.max(Math.min(size - free, 270 * dt), SETTLE * dt * clamp(theta / 15, 0, 1))); } }
  let tilt = Math.atan2(d[0] * Math.cos(pan * R) + d[1] * Math.sin(pan * R), d[2]) / R; if (prev) tilt = prev.tilt + clamp(tilt - prev.tilt, -240 * dt, 240 * dt);
  tilt = clamp(tilt, -p.tiltRange / 2, p.tiltRange / 2);
  if (F && F.below && !F.inside(pan, tilt)) { let a = 0, b = 1; for (let i = 0; i < 12; i++) { const m = (a + b) / 2; if (F.inside(pan, tilt * m)) a = m; else b = m; } tilt *= a; } // while pan is still turning, stay in the frame
  return { pan, tilt, u, speed };
}
class Solver {
  constructor() { this.reset(); }
  reset() { this.pos = []; this.frames = null; }
  /* Beam directions in the virtual room, from the motor angles */
  rays(rig) {
    return this.pos.map((q, i) => { return hanging(rig.fixtures[i]).toRoom(direction(q.pan, q.tilt)); });
  }
  /* fx: heads with pan and tilt from -1 to 1, 0 is home, -1 and 1 are the edges of the frame */
  step(fx, rig, profileOf, dt) {
    if (this.rig !== rig || !this.frames) { this.rig = rig; this.frames = rig.fixtures.map(l => frameOf(l, profileOf(rig, l))); this.pos.length = Math.min(this.pos.length, rig.fixtures.length); }
    const part = (h, q) => q < 0 ? lerp(h, -1, -q) : lerp(h, 1, q);
    return this.pos = rig.fixtures.map((l, i) => { const F = this.frames[i], f = fx[i]; return F ? solve(F.at(part(F.home[0], clamp(f.pan, -1, 1)), part(F.home[1], clamp(f.tilt, -1, 1))), this.pos[i], profileOf(rig, l), dt, F) : { pan: 0, tilt: 0 }; });
  }
}
const api = { makeFrame, defaultCorners, copyCorners, moveCorners, hanging, frameOf, saved, solve, Solver, direction };
if (typeof module !== 'undefined') module.exports = api; else root.Aim = api;
})(typeof window !== 'undefined' ? window : globalThis);
