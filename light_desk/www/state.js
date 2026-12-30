/* Shared settings of the light desk. The page uses the checks, the add-on also runs Desk, which computes the light without any open page. */
(function (root) {
const node = typeof module !== 'undefined', E = node ? require('./engine.js') : root.LightEngine, M = node ? require('./music.js') : root.Music;
const { SCENES, MOVES, DIMMER, GOBOS, CHARACTER, TRAITS, makeLook, clamp } = E, COLOR_MODES = Object.keys(E.COLORS), { isHex } = E, isObject = x => !!x && typeof x === 'object' && !Array.isArray(x), num = (v, a, b, f) => Number.isFinite(v) ? clamp(v, a, b) : f;

/* Accept known values only */
function sanitizeFx(s) { const speed = (v, f) => [.25, .5, 1, 2].includes(+v) ? +v : f, n = (v, hi, f = null) => num(v, 0, hi, f), old = Number.isFinite(s.size) && s.size < 1 ? s.size : null; // older presets had one speed and one size
  const g = x => ({ speed: speed(x?.speed, speed(s.tempo, 1)), dimmerSpeed: +x?.dimmerSpeed === 4 ? 4 : speed(x?.dimmerSpeed, 1), size: n(x?.size, 1.5, old), spread: n(x?.spread, 1.5, old), offset: n(x?.offset, 1), depth: n(x?.depth, 1), dimmerOffset: n(x?.dimmerOffset, 1) }); return { spot: g(s.fx?.spot), beam: g(s.fx?.beam), colorSpeed: speed(s.fx?.colorSpeed, 1) }; }
const sanitizeScene = (s, i) => { const d = SCENES[i], w = (v, l, f) => l.includes(v) ? v : f, z = (v, a, b, f) => Number.isFinite(+v) ? clamp(+v, a, b) : f, c = (v, f) => isHex(v) ? v : f; s = s || d;
  return makeLook(d.id, String(s.name || d.name).slice(0, 22), { colors: [c(s.colors?.[0], d.colors[0]), c(s.colors?.[1], d.colors[1])], color: w(s.color, COLOR_MODES, d.color), movement: w(s.movement, Object.keys(MOVES), d.movement), dimmer: w(s.dimmer, Object.keys(DIMMER), d.dimmer), beam: w(s.beam, Object.keys(DIMMER), d.beam), beamMovement: w(s.beamMovement, Object.keys(MOVES), d.beamMovement), twoTone: !!s.twoTone, zone: w(s.zone, E.ZONES, 'all'), row: s.row === true, gobo: w(s.gobo, GOBOS, d.gobo), zoom: z(s.zoom, .04, 1, .3), brightness: z(s.brightness, .05, 1, 1), fx: sanitizeFx(s) }); };
const cleanChar = c => isObject(c) ? Object.fromEntries(Object.keys(CHARACTER).filter(k => Number.isFinite(c[k])).map(k => [k, clamp(c[k])])) : null;
const cleanChoice = o => { const w = isObject(o) ? { ...o } : {}; if (!(Array.isArray(w.custom) && w.custom.length === 3 && w.custom.every(c => isHex(c)))) w.custom = null; w.character = cleanChar(w.character); return w; };
const cleanTaste = o => { const t = {}; for (const [k, v] of Object.entries(isObject(o) ? o : {})) { const [a, b] = k.split(':'); if (TRAITS[a]?.[b] && Number.isFinite(v)) t[k] = clamp(v, -3, 3); } return t; };
const noOverrides = () => ({ spot: {}, beam: {}, color: null, colors: null, palette: '', colorSpeed: null });
const cleanOverrides = o => { const r = noOverrides(), one = (v, l) => l.includes(v), sp = [.25, .5, 1, 2]; if (!isObject(o)) return r;
  for (const g of ['spot', 'beam']) { const s = o[g] || {}, t = r[g]; if (one(s.movement, Object.keys(MOVES))) t.movement = s.movement; if (one(s.dimmer, Object.keys(DIMMER))) t.dimmer = s.dimmer; if (g === 'spot' && one(s.gobo, GOBOS)) t.gobo = s.gobo; for (const k of ['speed', 'dimmerSpeed']) if (one(s[k], sp)) t[k] = s[k]; for (const [k, hi] of [['size', 1.5], ['spread', 1.5], ['offset', 1], ['depth', 1], ['dimmerOffset', 1]]) if (Number.isFinite(s[k])) t[k] = clamp(s[k], 0, hi); }
  if (one(o.color, COLOR_MODES)) r.color = o.color; if (one(o.colorSpeed, sp)) r.colorSpeed = o.colorSpeed; if (Array.isArray(o.colors) && o.colors.length === 2 && o.colors.every(c => isHex(c))) { r.colors = [...o.colors]; r.palette = String(o.palette || '').slice(0, 30); } return r; };
const isLocal = h => typeof h === 'string' && /^(\d{1,3}\.){3}\d{1,3}$/.test(h) && h.split('.').every(x => +x < 256 && String(+x) === x) && /^(10|127|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\./.test(h); // only addresses of a home network
/* One entry per shared setting: turns anything into a valid value. null = not usable, keep what is there */
const FIELDS = {
  scenes: v => SCENES.map((_, i) => sanitizeScene(Array.isArray(v) ? v[i] : null, i)), rig: v => { try { const r = E.sanitizeRig(v); return r.fixtures.length ? r : null; } catch (e) { return null; } },
  songs: v => Object.fromEntries(Object.entries(isObject(v) ? v : {}).filter(x => isObject(x[1])).slice(-400).map(([k, o]) => { const w = cleanChoice(o); return [k.slice(0, 200), { theme: String(w.theme || '').slice(0, 30), custom: w.custom, variant: w.variant | 0, character: w.character }]; })), taste: cleanTaste, overrides: cleanOverrides,
  area: v => Object.fromEntries(['spot', 'beam'].map(g => [g, Object.fromEntries(['x', 'y', 'b', 'h'].map(k => [k, num(v?.[g]?.[k], k < 'l' ? 0 : -1, 1, E.AREA[g][k])]))])), limits: v => ({ spot: num(v?.spot, 0, 1, 1), beam: num(v?.beam, 0, 1, 1) }),
  rest: v => ({ light: num(v?.light, 0, 1, .4), color: isHex(v?.color) ? v.color : '#ff9a4a' }), // light while no music plays
  output: v => ({ on: v?.on === true, host: isLocal(v?.host) ? v.host : '', universe: Math.round(num(v?.universe, 0, 32767, 0)) }), // DMX box in the network
  intensity: v => num(v, 0, 100, 70), offset: v => num(v, -500, 500, 0), ownColors: v => Array.isArray(v) && v.length === 2 && v.every(c => isHex(c)) ? [...v] : ['#ff2030', '#2040ff'],
  strobeOk: v => v === true, latch: v => v === true, auto: v => v !== false, blackout: v => v === true, active: v => Number.isInteger(v) && v >= 0 && v < SCENES.length ? v : -1,
};
const defaults = (saved = {}) => Object.fromEntries(Object.entries(FIELDS).map(([k, f]) => [k, f(TEMPORARY.includes(k) ? undefined : saved?.[k]) ?? JSON.parse(JSON.stringify(E.RIG))]));
const TEMPORARY = ['blackout', 'active']; // not kept over a restart
/* While aiming: one white beam, everything else dark. Blackout and brightness limits still apply.
   aim = [lamp, pan, tilt], or with u and v (-1 to 1) to show the same point of the area with every other lamp that has limits, a bit darker. */
const aimFx = (fx, pos, aim, rig, solver, { blackout, limits }) => { const [i, pan, tilt, u, v] = aim; fx.forEach((f, j) => { const l = rig.fixtures[j], p = E.profileOf(rig, l), on = j === i || (u !== undefined && !!l.box);
  f.strobe = f.blind = 0; f.dim = on && !blackout ? Math.min(j === i ? .7 : .3, limits[f.kind === 'spot' ? 'spot' : 'beam']) : 0; if (!on) return;
  pos[j] = j === i ? { pan, tilt } : solver.point(l, j, p, u, v);
  f.rgb = [255, 255, 255]; f.rgb2 = null; f.gobo = 'open'; f.prism = false; if (f.wheel >= 0) f.wheel = Math.max(0, p.colorwheel.findIndex(c => !c.color2 && c.color.toLowerCase() === '#ffffff')); }); };
/* Sync check: all lamps flash white on every beat, brighter on the first of four. Blackout and brightness limits still apply. */
const pulseFx = (fx, beat, rig, { blackout, limits }) => { const v = Math.exp(-7 * E.frac(beat)) * (E.mod(Math.floor(beat), 4) ? .55 : 1); fx.forEach((f, i) => { const p = E.profileOf(rig, rig.fixtures[i]); f.strobe = f.blind = 0; f.dim = blackout ? 0 : v * limits[f.kind === 'spot' ? 'spot' : 'beam']; f.rgb = [255, 255, 255]; f.rgb2 = null; f.gobo = 'open'; if (f.wheel >= 0) f.wheel = E.nearestColor(p, f.rgb); }); };
/* Wheel check: lamps of one profile stand still in white light and switch between two far positions of a wheel, dark for as long as the profile says.
   test = [number of the profile, 0 color wheel or 1 gobo wheel] */
const WHEEL_TEST = 1.5; // seconds between changes, longer if the lamp is dark for long
const wheelFx = (fx, pos, t, test, rig, solver, { blackout, limits }) => { const p = rig.profiles[test[0]], all = p && (test[1] ? p.gobos : p.colorwheel), list = all && (test[1] ? all.filter((g, i) => all.findIndex(x => x.pattern === g.pattern) === i) : all), other = list ? list.length >> 1 : 0, every = Math.max(WHEEL_TEST, ((test[1] ? p?.goboDark : p?.colorDark) || 0) / 1000 + .7), second = E.mod(Math.floor(t / every), 2), since = E.mod(t, every) * 1000;
  fx.forEach((f, i) => { const on = p && list.length > 1 && E.profileOf(rig, rig.fixtures[i]) === p; f.strobe = f.blind = 0; f.dim = on && !blackout && since >= (test[1] ? p.goboDark : p.colorDark) ? Math.min(.8, limits[f.kind === 'spot' ? 'spot' : 'beam']) : 0; if (!on) return;
    pos[i] = solver.point(rig.fixtures[i], i, p, 0, .5); const at = second ? other : 0, c = p.colorwheel[test[1] ? 0 : at]; f.gobo = test[1] ? list[at].pattern : 'open'; f.prism = false; if (c && f.wheel >= 0) { f.wheel = test[1] ? 0 : at; f.rgb = E.rgb(c.color); f.rgb2 = c.color2 ? E.rgb(c.color2) : null; } }); };
/* A running automatic look as a preset. Size and speed of the look and of live effects become one value. */
const lookToScene = (l, name, i) => { const fx = l.fx || {}, group = g => ({ ...fx[g], speed: fx[g]?.speed || l.tempo, dimmerSpeed: fx[g]?.dimmerSpeed || l.dimmerTempo || 1, size: (fx[g]?.size ?? 1) * l.size, spread: (fx[g]?.spread ?? 1) * l.size });
  return sanitizeScene({ ...l, name, size: 1, tempo: 1, brightness: Math.max(.6, l.brightness), fx: { spot: group('spot'), beam: group('beam'), colorSpeed: fx.colorSpeed || 1 } }, i); };
/* The light profile of a song. heard = { bpm, character, theme } measured while it plays; the song library knows better. */
const profileFor = (name, heard, songs, taste) => { const k = M.lookUp(name); return E.songProfile(name, cleanChoice(songs[name]), { bpm: k?.bpm || heard?.bpm || 120, character: k?.character || heard?.character, theme: heard?.theme, avoid: heard?.avoid, listening: !k && heard?.listening }, taste); };

class Desk {
  constructor(saved = {}) { this.doc = defaults(saved); this.clients = new Map(); this.engine = new E.Engine(); this.solver = new E.Aim.Solver(); this.music = null; this.heard = { name: '' }; this.memory = new Map(Array.isArray(saved?.memory) ? saved.memory.filter(x => Array.isArray(x) && typeof x[0] === 'string' && isObject(x[1]) && x[1].v === 3).slice(-1000) : []); // songs heard before
     this.profile = null; }
  toSave() { return { memory: [...this.memory], ...Object.fromEntries(Object.entries(this.doc).filter(([k]) => !TEMPORARY.includes(k))) }; }
  set(patch) { const out = {}; // valid ones are taken, the rest stays as it was
    for (const [k, v] of Object.entries(isObject(patch) ? patch : {})) if (Object.hasOwn(FIELDS, k)) { const c = FIELDS[k](v); if (c === null) continue; out[k] = this.doc[k] = c; if (k === 'songs' || k === 'taste') this.profile = null; if (k === 'rig') { this.engine.reset(); this.solver.reset(); for (const c of this.clients.values()) c.raw = null; } } return out; }
  /* What a page holds down right now. It has to repeat it, so a sleeping phone or lost connection lets go by itself.
     raw = [fixture, value of its channel 1, 2, ...]: this fixture gets exactly these values, all others are dark. */
  setLive(id, l, t) { const a = l?.aim, n = this.doc.rig.fixtures.length; this.clients.set(id, { t, since: this.clients.get(id)?.hold === l?.hold ? this.clients.get(id)?.since : t, hold: FIELDS.active(l?.hold), blinder: !!l?.blinder, strobe: !!l?.strobe, dmx: !!l?.dmx, pulse: !!l?.pulse, test: Array.isArray(l?.test) && l.test.length === 2 && l.test.every(Number.isInteger) && l.test[0] >= 0 && l.test[0] < 20 ? [l.test[0], l.test[1] ? 1 : 0] : null, raw: Array.isArray(l?.raw) && l.raw.length > 1 && l.raw.length <= 41 && l.raw.every(x => Number.isInteger(x) && x >= 0 && x < 256) && l.raw[0] < n ? [...l.raw] : null, aim: Array.isArray(a) && (a.length === 3 || a.length === 5) && a.every(Number.isFinite) && a[0] >= 0 && a[0] < n ? [a[0] | 0, clamp(a[1], -360, 360), clamp(a[2], -180, 180), ...a.slice(3).map(x => clamp(x, -1, 1))] : null }); }
  drop(id) { this.clients.delete(id); }
  expire(t) { let any = false; for (const c of this.clients.values()) if (t - c.t > 5 && (c.hold >= 0 || c.blinder || c.strobe || c.dmx || c.aim || c.pulse || c.test || c.raw)) { Object.assign(c, { hold: -1, blinder: false, strobe: false, dmx: false, aim: null, pulse: false, test: null, raw: null }); any = true; } return any; }
  live(except) { const l = { hold: -1, blinder: false, strobe: false, aim: null, pulse: false, test: null, raw: null }; let newest = -1; for (const [id, c] of this.clients) { if (id === except) continue; if (c.hold >= 0 && c.since > newest) { newest = c.since; l.hold = c.hold; } l.blinder ||= c.blinder; l.strobe ||= c.strobe; l.pulse ||= c.pulse; l.test ||= c.test; l.raw ||= c.raw; if (c.aim) l.aim = c.aim; } return l; }
  setMusic(m, t) { if (m.playing && !['beat', 'bpm', 'level', 'beatsIn'].every(k => Number.isFinite(m[k]))) return; this.music = m; this.musicAt = t; this.listen(t); }
  /* What was measured of the current song. Pages get the same values, so they show the same looks as the lamps.
     The first measurement comes early, so it is checked twice and only replaced if the song turned out different. */
  listen(t) {
    const m = this.music, name = m.title ? (m.artist ? m.artist + ' - ' : '') + m.title : 'Music Assistant';
    if (this.heard.name !== name) { // a song heard before starts with its values, a new one listens first
      const o = this.memory.get(name); this.profile = null;
      this.recent = [...(this.recent || []).filter(x => x !== this.heard.theme), this.heard.theme].filter(Boolean).slice(-4); // themes of the last songs, to vary
      this.heard = { name, avoid: this.recent, mood: !!o?.mood, since: t, checks: o ? num(o.checks, 1, 3, 1) : 0, bpm: o?.bpm || (m.locked ? m.bpm : null), character: cleanChar(o?.character), theme: o?.theme || null,
        listening: !o }; return;
    }
    const h = this.heard, fresh = h.section !== m.section || h.turn !== (m.turn || 0); h.section = m.section; h.turn = m.turn || 0;
    // Better values choose other looks, so they wait for the next part instead of changing the picture in the middle of one.
    const adopt = c => { if (h.character && !h.listening && !(Number.isFinite(m.pos) && m.pos < 10)) { h.wait = c; return; } h.character = c; h.listening = false; this.profile = null; };
    if (h.wait && fresh) { h.character = h.wait; h.wait = null; this.profile = null; this.song(); this.remember(); }
    if (!h.bpm && m.locked) { h.bpm = m.bpm; this.profile = null; }
    if (m.mood && !h.mood && m.character) { // the catalog knows this song. What was measured stays, and the colors are only chosen again at its very start
      const { hardness, dynamics } = h.character || {}, early = Number.isFinite(m.pos) && m.pos < 10; h.mood = true; if (early || h.listening) h.theme = null;
      adopt({ ...m.character, ...(Number.isFinite(hardness) && { hardness }), ...(Number.isFinite(dynamics) && { dynamics }) }); h.checks = Math.max(1, h.checks); this.song(); this.remember(); return; }
    if (!m.character || t - h.since < [0, 30, 75, Infinity][h.checks]) return;
    h.checks++; if (!h.character || Object.keys(m.character).some(k => Math.abs(m.character[k] - h.character[k]) > .12)) adopt(m.character);
    this.song(); this.remember();
  }
  /* Everything about a song, also what was set by hand */
  forget(t, n = this.heard.name) { this.memory.delete(n); this.doc.songs = Object.fromEntries(Object.entries(this.doc.songs).filter(([k]) => k !== n)); if (n !== this.heard.name) return; this.heard = { name: n, avoid: this.recent, since: t - 1, checks: 0, bpm: this.music?.locked ? this.music.bpm : null, character: null, theme: null, listening: true }; this.profile = null; }
  remember() { const { name, bpm, theme, checks, mood, wait } = this.heard, character = wait || this.heard.character; if (!this.music?.title || !character) return; this.memory.delete(name); this.memory.set(name, { v: 3, bpm, character, theme, checks, mood: !!mood }); if (this.memory.size > 1000) this.memory.delete(this.memory.keys().next().value); }
  song() {
    const h = this.heard, variant = this.doc.songs[h.name]?.variant | 0;
    if (h.variant !== undefined && h.variant !== variant) { h.theme = null; this.profile = null; } // "another variant" may pick new colors
    if (this.profile) return this.profile;
    this.profile = profileFor(h.name, h, this.doc.songs, this.doc.taste); this.engine.key = '';
    const fresh = !h.theme && (!h.listening || M.lookUp(h.name)); if (fresh) h.theme = this.profile.auto; // from now on the colors stay
    h.variant = variant; if (fresh) this.remember(); return this.profile;
  }
  step(t, dt) { const d = this.doc, l = this.live(), rig = d.rig, scene = l.hold >= 0 ? l.hold : d.active, m = M.follow(this.music, t - (this.musicAt || 0));
    const fx = this.engine.step(m, dt, { auto: d.auto, song: this.song(), area: d.area, overrides: d.overrides, limits: d.limits, rest: d.rest, scene: scene >= 0 ? d.scenes[scene] : null, intensity: d.intensity / 100, strobeAllowed: d.strobeOk, blinder: l.blinder, strobe: l.strobe, blackout: d.blackout }, rig), pos = this.solver.step(fx, rig, E.profileOf, dt);
    if (l.pulse) pulseFx(fx, m.beat, rig, d); if (l.test) wheelFx(fx, pos, t, l.test, rig, this.solver, d);
    if (l.aim && rig.fixtures[l.aim[0]]) aimFx(fx, pos, l.aim, rig, this.solver, d); const raw = rig.fixtures[l.raw?.[0]]; if (raw) aimFx(fx, pos, [l.raw[0], 0, 0], rig, this.solver, d);
    this.fx = fx; const dmx = E.toDmx(fx, rig, pos); this.shown = [fx, rig, pos]; if (raw && !d.blackout) E.profileOf(rig, raw).channels.forEach((_, j) => { const v = l.raw[j + 1], k = raw.address - 1 + j; if (v !== undefined && k < 512) dmx[k] = v; }); return dmx; }
  /* The last light, but dark: colors and motors stay where they are */
  dark() { const [fx, rig, pos] = this.shown || []; return fx ? E.toDmx(fx.map(f => ({ ...f, dim: 0, strobe: 0, blind: 0 })), rig, pos) : new Uint8Array(512); }
}
const api = { FIELDS, TEMPORARY, defaults, Desk, sanitizeScene, cleanChoice, noOverrides, aimFx, pulseFx, wheelFx, lookToScene, profileFor };
if (node) module.exports = api; else root.DeskState = api;
})(typeof window !== 'undefined' ? window : globalThis);
