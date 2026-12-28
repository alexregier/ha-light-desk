/* Aiming: turns a point of the movement area into pan and tilt of one real moving head. Angles are degrees from the middle of the motor range.
   With limits, box = [pan min, pan max, tilt min, tilt max], a movement simply runs between them, as on other light desks.
   Without, it is taken as a square on the floor below the lamp, and pan and tilt are worked out so all beams run alike. */
(function (root) {
'use strict';
const R = Math.PI / 180, clamp = (x, a, b) => x < a ? a : x > b ? b : x, lerp = (a, b, k) => a + (b - a) * k;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const direction = (pan, tilt) => [Math.sin(tilt * R) * Math.cos(pan * R), Math.sin(tilt * R) * Math.sin(pan * R), Math.cos(tilt * R)];

/* Corners to a map, or null if they do not form a usable frame (wrong order, almost a line) */
function makeFrame(corners) {
  if (!Array.isArray(corners) || corners.length !== 4 || corners.some(c => !c)) return null;
  const c = corners.map(k => direction(k[0], k[1])); const n = cross(c[1], c[2]), det = dot(c[0], n); if (Math.abs(det) < 2e-4) return null;
  const l0 = dot(c[3], n) / det, l1 = -dot(c[0], cross(c[3], c[2])) / det, l2 = dot(c[0], cross(c[1], c[3])) / det; // l0 c0 - l1 c1 + l2 c2 = c3
  if ([l0, l1, l2].some(l => !(l > .02 && l < 50))) return null;
  const a = c[0].map(x => x * l0), b = c[1].map(x => x * l1), d = c[3], e = c[2].map(x => x * l2), X = a.map((x, i) => (b[i] - x) / 2), Y = a.map((x, i) => (d[i] - x) / 2), Z = a.map((x, i) => (x + e[i]) / 2);
  const D = dot(X, cross(Y, Z)); if (Math.abs(D) < 1e-6) return null;
  // home: the point of the frame straight below the lamp, every movement starts from here
  const at = (u, v) => X.map((x, i) => x * u + Y[i] * v + Z[i]);
  const locate = w => { const q = dot(X, cross(Y, w)) / D; return q > 1e-9 ? [dot(w, cross(Y, Z)) / D / q, dot(X, cross(w, Z)) / D / q] : [9, 9]; };
  const inside = (pan, tilt) => locate(direction(pan, tilt)).every(x => Math.abs(x) <= 1.0001); let home = locate([0, 0, 1]); const below = inside(0, 0);
  home = Math.abs(home[0]) < 1.2 && Math.abs(home[1]) < 1.2 ? home.map(h => clamp(h, -.9, .9)) : [0, 0];
  return { home, below, inside, locate, at };
}
/* From a beam to the room. A lamp that hangs normally points to the front (the audience) at pan 0 with positive tilt, and to the right with more pan. Room: right, front, up. */
function toRoom(l, pan, tilt) { const [x, y, z] = direction((pan - (l.panZero || 0)) * (l.panInvert ? -1 : 1), tilt * (l.tiltInvert ? -1 : 1)); return [y, x, -z]; }
/* A square below the lamp, from maximum swing, inverts and pan zero */
function defaultCorners(l, p) {
  const s = Math.tan(Math.min(p.swing, 80) * R);
  return [[-s, -s], [s, -s], [s, s], [-s, s]].map(([x, y]) => { const pan = Math.atan2(x, y) / R, back = Math.abs(pan) > 90, z = back ? pan - Math.sign(pan) * 180 : pan, t = Math.atan(Math.hypot(x, y)) / R * (back ? -1 : 1);
    return [z * (l.panInvert ? -1 : 1) + (l.panZero || 0), clamp(t * (l.tiltInvert ? -1 : 1), -p.tiltRange / 2, p.tiltRange / 2)]; });
}
const frameOf = (l, p) => makeFrame(defaultCorners(l, p));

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
    for (let k = -5; k <= 5; k++) { const x = phi + k * 180; if (Math.abs(x) > most) continue; const c = Math.abs(x - pan) + .45 * Math.abs(x); if (c < cost) { cost = c; best = x; } }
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
  rays(rig) { return this.pos.map((q, i) => toRoom(rig.fixtures[i], q.pan, q.tilt)); }
  /* Pan and tilt of lamp i for a point of its area, -1 to 1 */
  point(l, i, p, u, v) { const b = l.box; if (!b) return solve(this.frames[i].at(u, v), this.pos[i], p, 9, null, true); const at = (a, z, k) => lerp(a, z, (clamp(k, -1, 1) + 1) / 2); return { pan: at(b[0], b[1], l.panInvert ? -u : u), tilt: at(b[2], b[3], l.tiltInvert ? -v : v) }; }
  /* fx: heads with pan and tilt from -1 to 1, 0 is home, -1 and 1 are the edges of the frame */
  step(fx, rig, profileOf, dt) {
    if (this.rig !== rig || !this.frames) { this.rig = rig; this.frames = rig.fixtures.map(l => frameOf(l, profileOf(rig, l))); this.pos.length = Math.min(this.pos.length, rig.fixtures.length); }
    const part = (h, q) => q < 0 ? lerp(h, -1, -q) : lerp(h, 1, q);
    return this.pos = rig.fixtures.map((l, i) => { const F = this.frames[i], f = fx[i], p = profileOf(rig, l), was = this.pos[i];
      if (l.box) { const q = this.point(l, i, p, f.pan, f.tilt); return was ? { pan: was.pan + clamp(q.pan - was.pan, -270 * dt, 270 * dt), tilt: was.tilt + clamp(q.tilt - was.tilt, -240 * dt, 240 * dt) } : q; }
       return F ? solve(F.at(part(F.home[0], clamp(f.pan, -1, 1)), part(F.home[1], clamp(f.tilt, -1, 1))), was, p, dt, F) : { pan: 0, tilt: 0 }; });
  }
}
const api = { makeFrame, defaultCorners, frameOf, toRoom, solve, Solver, direction };
if (typeof module !== 'undefined') module.exports = api; else root.Aim = api;
})(typeof window !== 'undefined' ? window : globalThis);
