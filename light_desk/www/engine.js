/* Light engine. No DOM, no audio: runs in the browser and unchanged in Node.
   Input: music state m { beat, bpm, level, section, nth, beatsIn, len, next, nextIn, turn, accent }
     section/next = 'calm' | 'verse' | 'build' | 'drop' | 'bridge' | 'outro'; nth = how many parts of this kind came before; nextIn in beats or Infinity
   A new source (such as Music Assistant) only has to deliver this object and a song key.
   rig = { profiles: [Profile], fixtures: [{ profile, address, ... }] }  Output: one state per fixture, plus toDmx(). */
(function (root) {
const Aim = typeof module !== 'undefined' ? require('./aim.js') : root.Aim;
const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), lerp = (a, b, k) => a + (b - a) * k;
const frac = x => x - Math.floor(x), mod = (a, n) => ((a % n) + n) % n;
const hash = n => { let x = Math.imul(n + 77, 2654435761) >>> 0; x ^= x >>> 15; x = Math.imul(x, 2246822519) >>> 0; return (x ^ (x >>> 13)) >>> 0; };
const hashS = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0; return hash(h); };
const rng = seed => { let n = seed >>> 0; return () => hash(n++) / 4294967296; };
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

// Each theme: main color, counter color, accent
const THEMES = [
  ['Ember', '#ff2a10', '#ffb347', '#fff0dc'], ['Ocean', '#0a50ff', '#00d0c8', '#e6fbff'], ['Neon night', '#ff1f8f', '#2a50ff', '#ffffff'],
  ['Carnival', '#ff3020', '#ffd000', '#0a60ff'], ['Forest', '#10b840', '#ffd890', '#00a890'], ['Ice', '#8fd8ff', '#ffffff', '#2050ff'],
  ['Cherry', '#e00030', '#ff70a0', '#ffffff'], ['Lagoon', '#00c0b0', '#ff7a20', '#fff2d8'], ['Dusk', '#ff6a20', '#8030e0', '#ffc890'],
  ['Acid', '#90f000', '#00b0ff', '#ffffff'], ['Rose', '#ff8090', '#ffe0d0', '#c02060'], ['Midnight', '#1020ff', '#a040ff', '#c0d8ff'],
  ['Amber', '#ff9000', '#ffe2a8', '#e02010'], ['Blood moon', '#d00000', '#ffffff', '#ff5010'], ['Aurora', '#00e080', '#3060ff', '#d040ff'], ['White', '#ffffff', '#ffe8c8', '#c8e0ff'],
  ['Festival', '#ff8000', '#00a0ff', '#ffffff'], ['Miami', '#ff2fa0', '#00c8e0', '#ffffff'], ['Siren', '#ff1010', '#1040ff', '#ffffff'], ['Lava', '#ff1800', '#ffa000', '#fff0d0'],
  ['Sunset', '#ff5a10', '#ff2a80', '#ffe0c0'], ['Citrus', '#ffd000', '#30d020', '#ffffff'], ['Tropic', '#00c060', '#ffc800', '#fff8e0'], ['Candy', '#ff60b0', '#50c0ff', '#ffffff'],
  ['Violet', '#8020ff', '#ff40a0', '#f0e0ff'], ['Deep purple', '#6010d0', '#2040ff', '#d0c0ff'], ['Crimson', '#e00020', '#8010a0', '#ffe0e0'], ['Gold', '#ffb020', '#ffffff', '#ffffff'],
  ['Electric', '#0060ff', '#ffffff', '#ffffff'], ['Toxic', '#30ff20', '#ffffff', '#ffffff'], ['Steel', '#a8c8f0', '#2060d0', '#ffffff'], ['Moonlight', '#6080ff', '#e8f0ff', '#ffffff'],
];

// s = place in the room (-1 left, 1 right), b = beats times speed. Returns sideways swing and depth from -1 to 1.
const noise1 = (a, b) => hash(Math.floor(a) * 97 + Math.round(b * 40)) / 2147483648 - 1;
const side = s => s < 0 ? -1 : 1;
/* A point directly below a lamp has no pan direction. Circling around it, or passing close by, makes the head turn on the spot.
   So circles stay to one side of it, and lines go straight through it, where tilt alone does the work. Every lamp has its own such point (0, 0). */
/* o (optional): size = range of the motion, spread = distance between the fixtures (1 = as designed),
   offset = how far the fixtures run apart in time, 0 = together, 1 = one full round spread over the row */
const OFFSET = { circle: .5, eight: .32, wave: .95, breathe: .45 }; // built in, all others 0
const NEUTRAL = { size: 1, spread: 1 }, phase = (v, s, o) => s * Math.PI * (o.offset ?? OFFSET[v] ?? 0);
const MOVES = {
  still:  (s, b, o = NEUTRAL) => [s * .55 * o.spread, 0],
  center: (s, b, o = NEUTRAL) => [-s * .75 * o.spread, .1],
  fan:    (s, b, o = NEUTRAL) => [s * (.12 + .88 * o.size * (.5 - .5 * Math.cos(TAU * b / 16 + phase('fan', s, o)))), .25],
  circle: (s, b, o = NEUTRAL) => { const a = TAU * b / 8 + phase('circle', s, o), z = .32 * o.size; return [s * .35 * o.spread + z * Math.cos(a), Math.max(.42 * Math.min(1, o.size), z + .06) + z * Math.sin(a)]; },
  eight:  (s, b, o = NEUTRAL) => { const p = phase('eight', s, o); return [.55 * o.size * Math.sin(TAU * b / 16 + p), .5 * o.size * Math.sin(TAU * b / 8 + 2 * p)]; },
  wave:   (s, b, o = NEUTRAL) => { const a = Math.sin(TAU * b / 8 + phase('wave', s, o)) * o.size; return [.4 * a, .7 * a]; },
  cross:  (s, b, o = NEUTRAL) => [-s * .9 * o.size * Math.cos(TAU * b / 16 + phase('cross', s, o)), .35],
  sweep:  (s, b, o = NEUTRAL) => [.75 * o.size * Math.sin(TAU * b / 16 + phase('sweep', s, o)), 0], // straight through the middle needs no pan at all
  mirror: (s, b, o = NEUTRAL) => { const a = TAU * b / 8 + phase('mirror', s, o); return [side(s) * (.5 * o.spread + .35 * o.size * Math.sin(a)), .4 * o.size * Math.cos(a)]; },
  steps:  (s, b, o = NEUTRAL) => { const k = Math.floor(b / 2 + phase('steps', s, o) / TAU * 4); return [[-.7, .45, .7, -.45][mod(k, 4)] * side(s) * o.size, [.3, .25, -.3, -.25][mod(k, 4)] * o.size]; },
  random: (s, b, o = NEUTRAL) => [noise1(b / 4, s) * o.size, noise1(b / 4 + 500, s) * .7 * o.size],
};
/* Color effects: 0 = color 1, 1 = color 2, or { hue } for the rainbow. i of n = place in the row, k of m = place in its group.
   Spots have a color wheel, so they only switch every few beats, while the washes blend smoothly. */
const COLORS = {
  single:    () => 0,
  split:     x => x.wash,
  alternate: x => mod(x.k, 2) ^ mod(Math.floor(x.b / 4), 2),
  bar:       x => mod(Math.floor(x.b / 4) + x.wash, 2),
  gradient:  x => x.n > 1 ? x.i / (x.n - 1) : 0,
  blend:     x => .5 - .5 * Math.cos(TAU * (x.b / 16 + x.i / x.n)),
  chase:     x => x.wash && x.k === mod(Math.floor(x.b), x.m) ? 1 : 0,
  beat:      x => x.wash ? Math.exp(-3 * frac(x.b)) : 0,
  rainbow:   x => ({ hue: frac((x.wash ? x.b : Math.floor(x.b / 8) * 8) / 32 + x.i / x.n) }),
};
const hue = h => [5, 3, 1].map(n => { const k = (n + h * 6) % 6; return 255 * (1 - clamp(Math.min(k, 4 - k), 0, 1)); });
const colorAt = (kind, x, c) => { let m = (COLORS[kind] || COLORS.split)(x); if (m.hue !== undefined) return hue(m.hue); if (x.stepped) m = Math.round(m); return c[0].map((v, j) => lerp(v, c[1][j], m)); };
/* Which settings make a difference for an effect. Unknown effect (automatic): all of them */
const SETTINGS = { movement: { still: ['spread'], center: ['spread'], fan: ['size', 'offset'], circle: ['size', 'spread', 'offset'], eight: ['size', 'offset'], wave: ['size', 'offset'], cross: ['size', 'offset'], sweep: ['size', 'offset'], mirror: ['size', 'spread', 'offset'], steps: ['size', 'offset'], random: ['size'], '': ['size', 'spread', 'offset'] },
  dimmer: { full: [], off: [], breathe: ['depth', 'dimmerOffset'], pulse: ['depth', 'dimmerOffset'], double: ['depth', 'dimmerOffset'], '': ['depth', 'dimmerOffset'] } };
/* Nothing may flash faster than 4.5 times a second unless strobe is allowed: too fast effects run at half or quarter speed */
const FLASHES = { double: 2, sparkle: 2, bloom: .25 }; // per beat, all others 1
const dimmerSpeed = (kind, x, bpm) => { while (bpm * x * (FLASHES[kind] || 1) > 270) x /= 2; return x; };
const fromMiddle = (i, n) => n > 2 ? clamp((Math.abs(i - (n - 1) / 2) - (n % 2 ? 0 : .5)) / (Math.floor((n - 1) / 2) || 1)) : 0; // 0 = in the middle of the row, 1 = at its ends
const DIMMER = {
  full:    () => 1,
  off:     () => 0,
  breathe:   (i, n, b, o = OFFSET.breathe) => .4 + .6 * (.5 - .5 * Math.cos(TAU * (b / 8 + i / n * o))),
  pulse:    (i, n, b, o = 0) => .22 + .78 * Math.exp(-3.2 * frac(b - i / n * o)),
  double:  (i, n, b, o = 0) => .15 + .85 * Math.exp(-3 * frac(b * 2 - i / n * o)),
  roll:    (i, n, b) => .12 + .88 * (.5 + .5 * Math.cos(TAU * (b / 4 - i / n))) ** 2, // a wide crest that travels along the row, once per bar
  bloom:   (i, n, b) => .3 + .7 * Math.exp(-3 * mod(b / 4 - fromMiddle(i, n) / 4, 1)), // opens from the middle outwards, once per bar
  chase:    (i, n, b) => mod(Math.floor(b), n) === i ? .3 + .7 * Math.exp(-1.6 * frac(b)) : .05,
  bounce:  (i, n, b) => { const w = Math.max(1, 2 * n - 2), k = mod(Math.floor(b), w); return (k < n ? k : w - k) === i ? 1 : .05; },
  alternate: (i, n, b) => mod(Math.floor(b) + i, 2) ? .08 : .4 + .6 * Math.exp(-1.8 * frac(b)),
  pairs:   (i, n, b) => Math.min(i, n - 1 - i) === mod(Math.floor(b / 2), Math.ceil(n / 2)) ? 1 : .1,
  sparkle: (i, n, b) => hash(Math.floor(b * 2) * 31 + i) % 5 < 2 ? 1 - .7 * frac(b * 2) : .06,
};
const GOBOS = ['open', 'bubbles', 'zebra', 'maze', 'swirl', 'burst', 'clover', 'ring'];
const LABELS = { still: 'Still', center: 'To center', fan: 'Fan', circle: 'Circles', eight: 'Figure eight', wave: 'Wave', cross: 'Cross', sweep: 'Sweep', mirror: 'Mirror', steps: 'Steps', random: 'Random', full: 'Steady', off: 'Off', breathe: 'Breathe', pulse: 'Beat pulse', double: 'Double pulse', roll: 'Rolling wave', bloom: 'Bloom', chase: 'Chase', bounce: 'Bounce', alternate: 'Alternate', pairs: 'Pairs', sparkle: 'Sparkle', open: 'Open', bubbles: 'Bubbles', zebra: 'Zebra', maze: 'Maze', swirl: 'Swirl', burst: 'Burst', clover: 'Clover', ring: 'Ring', single: 'Color 1 only', split: 'Spots color 1, wash color 2', bar: 'Swap every bar', blend: 'Blend' };

/* Beat pulse that follows the drums that are really played instead of the grid. hits: [seconds from now, 0 kick or 1 snare, strength], null if no drums play.
   Hits closer together than FLASH_GAP are left out, whatever the drummer does, and a snare goes before a kick. */
const FLASH_GAP = .22;
class Drums {
  constructor() { this.t = 0; this.last = -9; this.seen = [-9, -9]; this.hit = [[-9, 0], [-9, 0]]; }
  step(hits, dt) {
    this.t += dt; if (!hits) return;
    for (const [at, kind, v] of hits) {
      const when = this.t + at; if (at > 0 || at < -.12 || when - this.seen[kind] < .07) continue; this.seen[kind] = when;
      const gap = when - this.last; if (gap < FLASH_GAP && gap > .04) continue;
      if (kind === 0 && hits.some(([b, k]) => k === 1 && b - at > .04 && b - at < FLASH_GAP)) continue;
      if (gap > .04) this.last = when; this.hit[kind] = [when, .55 + .45 * clamp(v)];
    }
  }
  /* Light from 0 to 1. kick, snare: how much each counts for these lamps */
  light(kick, snare, bpm) { const f = ([at, v]) => v * Math.exp(-3.2 * (this.t - at) * clamp(bpm, 90, 150) / 60); return clamp(Math.max(kick * f(this.hit[0]), snare * f(this.hit[1]))); }
}

/* A look drives two groups: spots (movement, dimmer, gobo, twoTone) and the wash or beam group (beamMovement, beam = its dimmer).
   zone = which part of the row is lit. row = the dimmer pattern runs through all fixtures as one row, if both groups have the same one. */
const L = (id, name, o) => ({ id, name, color: 'split', movement: 'still', dimmer: 'full', gobo: 'open', zoom: .3, beamMovement: 'still', beam: 'off', tempo: 1, size: 1, brightness: 1, twoTone: false, zone: 'all', row: false, ...o });
const SCENES = [
  L('s1', 'Sunrise', { colors: ['#ff7a10', '#ff5a18'], movement: 'fan', dimmer: 'breathe', gobo: 'burst', beamMovement: 'fan', beam: 'full', tempo: .5, brightness: .8 }),
  L('s2', 'White cage', { colors: ['#ffffff', '#ffffff'], dimmer: 'full', beam: 'off' }),
  L('s3', 'Deep sea', { colors: ['#40c8ff', '#0830ff'], movement: 'eight', gobo: 'bubbles', beamMovement: 'sweep', beam: 'breathe', tempo: .5, brightness: .8 }),
  L('s4', 'Heartbeat', { colors: ['#ff1010', '#e81010'], color: 'single', dimmer: 'pulse', beamMovement: 'still', beam: 'pulse', tempo: .5 }),
  L('s5', 'Searchlight', { colors: ['#ffffff', '#1030ff'], movement: 'circle', dimmer: 'full', beamMovement: 'center', beam: 'breathe', tempo: .5 }),
  L('s6', 'Scissors', { colors: ['#ffffff', '#ff1010'], movement: 'cross', dimmer: 'full', beamMovement: 'still', beam: 'pulse' }),
  L('s7', 'Whirlwind', { colors: ['#ff30a0', '#3040ff'], movement: 'wave', gobo: 'swirl', twoTone: true, dimmer: 'full', beamMovement: 'wave', beam: 'chase' }),
  L('s8', 'Finale', { colors: ['#ffe020', '#ffffff'], movement: 'fan', tempo: 2, dimmer: 'full', beamMovement: 'fan', beam: 'pulse' }),
];

/* Song character: six values from 0 to 1, each with its name, both ends and what it does. The first four match what services such as ReccoBeats deliver. */
const CHARACTER = {
  energy: ['Energy', 'calm', 'powerful', 'More: brighter, faster and bigger moves'], valence: ['Mood', 'sad or dark', 'happy or bright', 'More: friendly colors, playful patterns'], danceability: ['Groove', 'free', 'danceable', 'More: bouncy patterns, more colors'],
  acousticness: ['Acoustic', 'amplified', 'acoustic', 'More: softer light, more washes, no blinder'], hardness: ['Hardness', 'soft', 'hard', 'More: crossing beams, hard patterns, more spots'], dynamics: ['Contrast', 'even', 'quiet to huge', 'More: fewer lamps in quiet parts, bigger peaks'],
};
const char = (energy, valence, danceability, acousticness, hardness, dynamics) => ({ energy, valence, danceability, acousticness, hardness, dynamics });
const PRESETS = {
  ballad: ['Sad ballad', char(.2, .12, .3, .75, .1, .5)], acoustic: ['Acoustic', char(.35, .6, .5, .9, .1, .3)], pop: ['Pop', char(.65, .7, .7, .15, .35, .45)], funk: ['Happy funk', char(.7, .95, .9, .2, .25, .25)],
  indie: ['Indie', char(.72, .6, .62, .15, .45, .5)], rock: ['Rock', char(.83, .52, .5, .06, .68, .5)], punk: ['Punk', char(.93, .6, .48, .02, .82, .4)],
  hiphop: ['Hip-hop', char(.6, .4, .85, .1, .65, .3)], house: ['House', char(.75, .65, .85, .05, .45, .5)], techno: ['Hard techno', char(.95, .2, .75, 0, .95, .3)], trance: ['Epic trance', char(.85, .55, .55, .03, .4, .95)],
  dnb: ['Drum and bass', char(.95, .4, .6, .03, .8, .6)], metal: ['Metal', char(.97, .2, .3, .02, 1, .5)],
};
/* Traits of every building block: [energy, edge, playful, grand], each 0 to 1. */
const TRAITS = {
  movement: { still: [.05, .35, 0, .2], center: [.2, .4, 0, .4], fan: [.5, .2, .1, .95], circle: [.6, .15, .4, .6], eight: [.3, 0, .4, .4], wave: [.55, .1, .55, .7], cross: [.85, .75, .2, .6], sweep: [.2, .1, .05, .5], mirror: [.65, .3, .6, .4], steps: [.85, .95, .45, .15], random: [.95, .7, .95, .1] },
  dimmer: { full: [.65, .3, 0, .95], off: [0, .1, 0, 0], breathe: [.12, 0, .1, .5], pulse: [.7, .45, .3, .4], double: [1, .9, .3, .2], chase: [.7, .35, .75, .3], bounce: [.6, .2, .95, .2], alternate: [.85, .75, .5, .15], pairs: [.35, .1, .55, .2], sparkle: [.75, .4, 1, .3], roll: [.55, .1, .5, .75], bloom: [.75, .3, .35, 1] },
  gobo: { open: [.7, .5, .05, .8], bubbles: [.3, 0, .6, .3], zebra: [.55, .7, .25, .2], maze: [.75, 1, .2, .1], swirl: [.7, .3, .9, .5], burst: [.55, .15, .35, .95], clover: [.25, 0, .8, .2], ring: [.35, .15, .4, .4] },
  // Themes: [energy, edge, happy, warm]
  theme: { Ember: [.7, .5, .6, 1], Ocean: [.45, .15, .4, .1], 'Neon night': [.85, .5, .6, .4], Carnival: [.8, .15, 1, .8], Forest: [.25, 0, .6, .5], Ice: [.35, .35, .25, 0], Cherry: [.6, .3, .7, .7], Lagoon: [.6, .1, .9, .6], Dusk: [.3, .1, .3, .7], Acid: [.95, .75, .65, .3], Rose: [.2, 0, .65, .8], Midnight: [.35, .25, .1, .15], Amber: [.25, 0, .65, 1], 'Blood moon': [.9, 1, .1, .7], Aurora: [.7, .15, .5, .25], White: [.75, .9, .25, .4],
    Festival: [.9, .3, .75, .6], Miami: [.75, .15, .9, .5], Siren: [.95, .7, .3, .35], Lava: [.85, .6, .45, .95], Sunset: [.5, .1, .7, .8], Citrus: [.75, .1, .95, .7], Tropic: [.7, .1, .95, .65], Candy: [.6, .05, .95, .45],
    Violet: [.55, .25, .35, .35], 'Deep purple': [.4, .35, .05, .15], Crimson: [.5, .6, .05, .6], Gold: [.55, .2, .8, .9], Electric: [.9, .7, .4, .15], Toxic: [.95, .9, .3, .2], Steel: [.6, .8, .15, .1], Moonlight: [.15, .05, .2, .1] },
};
TRAITS.lamps = { both: [], spot: [], beam: [] }; // which lamps are lit, only rated, see pickLamps
const WEIGHTS = { movement: [1.3, .9, .7, .6], dimmer: [1.6, .9, .7, .5], gobo: [.7, 1, .8, .6], theme: [.7, .9, 1.3, .5] };
TRAITS.zone = { all: [], inner: [], outer: [] }; TRAITS.row = { on: [], off: [] }; // only rated too, see pickZones
/* calm: little light. verse: steady with some rhythm. build: leads up to a peak. drop: the peak. bridge: contrast, one kind of lamp in color 2. outro: fades. */
const SECTIONS = ['calm', 'verse', 'build', 'drop', 'bridge', 'outro'], BRIGHT = { calm: .5, verse: .65, build: .8, drop: 1, bridge: .55, outro: .4 };
const SECTION_ENERGY = { calm: e => .5 * e, verse: e => .1 + .6 * e, bridge: e => .05 + .45 * e, build: e => .15 + .65 * e, drop: e => Math.min(1, .1 + .95 * e), outro: e => .35 * e };

/* Two main colors that look like the same one: nearly the same hue, or both close to white */
const hueOf = h => { const [a, b, c] = rgb(h), m = Math.max(a, b, c), d = m - Math.min(a, b, c); return d < 60 ? null : (60 * (m === a ? (b - c) / d : m === b ? 2 + (c - a) / d : 4 + (a - b) / d) + 360) % 360; };
const alike = (a, b) => { const x = hueOf(a), y = hueOf(b); return x === null || y === null ? x === y : Math.min(Math.abs(x - y), 360 - Math.abs(x - y)) < 32; };
const KINDS = { spot: 'spots', beam: 'washes' };
const QUIET = ['full', 'breathe', 'pairs'];
const LISTENING = ['Listening', '#ffd9a8', '#ffffff', '#ffffff'];
/* Not every look needs all lamps. Soft songs and parts get washes alone, hard and sparse ones spots alone. Peaks start with everything.
   Sets look.lamps to 'both', 'spot' or 'beam' and returns whether the whole song uses one kind. */
function pickLamps(looks, c, edge, r, taste, listening) {
  const like = x => .1 * (taste['lamps:' + x] || 0), spots = clamp(1.4 * edge - .15 - .3 * c.acousticness + like('spot') - like('beam')), whole = !listening && c.energy < .4 && c.dynamics < .35 && like('both') <= 0, kind = r() < spots ? 'spot' : 'beam';
  for (const [section, l] of Object.entries(looks)) {
    const share = { calm: .6, verse: .45, build: .3, drop: .2, bridge: 1.5, outro: .6 }[section] + .3 * (.5 - c.energy) + .25 * c.dynamics * (section === 'drop' ? -1 : 1) + like('spot') / 2 + like('beam') / 2 - like('both');
    l.forEach((o, i) => { const alone = r() < share, x = r() < spots ? 'spot' : 'beam'; // always two draws, so a rating changes as little as possible
      o.lamps = listening ? 'both' : whole ? kind : alone && !(section === 'drop' && (i === 0 || i === l.length - 1)) ? x : 'both'; });
  }
  return whole;
}

/* Which fixtures of a row of n belong to a zone: the inner half or the outer quarters. Fewer than four have no inside. */
const ZONES = ['all', 'inner', 'outer'], ZONE_NAMES = { all: 'All', inner: 'Inner', outer: 'Outer' };
const inZone = (zone, i, n) => { const q = Math.round(n / 4); return n < 4 || (zone !== 'inner' && zone !== 'outer') || (i >= q && i < n - q) === (zone === 'inner'); };
/* Quieter parts may use only the inner or only the outer lamps, so the peak opens the whole row. A build opens it on its way. Builds and later looks of a peak may
   send one pattern through all lamps. Only looks with both kinds of lamps. The first look of a peak keeps the room bright: bloom or nothing. Sets zone, row and the dimmers. */
function pickZones(looks, c, grand, r, taste, listening) {
  const like = k => .1 * (taste[k] || 0);
  for (const [section, l] of Object.entries(looks)) l.forEach((o, i) => {
    const x = r(), y = r(), z = r(), w = r(), first = section === 'drop' && i === 0; if (listening || o.lamps !== 'both') return;
    if (first) { if (x < .05 + .2 * grand + like('row:on') - like('row:off')) { o.row = true; o.dimmer = o.beam = 'bloom'; } return; } // always the same draws, so a rating changes as little as possible
    const part = { calm: .5, verse: .4, build: .25, outro: .5 }[section] || 0, wave = { build: .5, drop: .4 }[section] || 0, parted = like('zone:inner') / 2 + like('zone:outer') / 2 - like('zone:all');
    if (part && x < part + .5 * (c.dynamics - .4) + parted) o.zone = y < .75 + like('zone:inner') - like('zone:outer') ? 'inner' : 'outer';
    else if (wave && w < wave + .4 * (c.energy - .5) + like('row:on') - like('row:off')) { o.row = true; o.dimmer = o.beam = section === 'build' && z < .35 ? 'pairs' : section === 'drop' && z < .2 ? 'bloom' : 'roll'; }
  });
}

/* Bloom opens once per bar. In some looks of a peak it opens with the beat instead, or with every second one in calmer songs. */
function pickBlooms(looks, c, r) {
  for (const o of looks.drop) { const often = r() < .5, on = [o.lamps !== 'beam' && o.dimmer, o.lamps !== 'spot' && o.beam].filter(Boolean); if (often && on.includes('bloom') && on.every(x => x === 'bloom' || x === 'full')) o.dimmerTempo = c.energy > .55 ? 4 : 2; }
}

/* One kind of lamp moves, the other holds a position: that reads as one clear picture. Everything moves together only at big moments.
   Lamps with a busy pattern rather hold still. Returns nothing, sets movement and beamMovement. */
const BUSY = ['double', 'roll', 'bloom', 'chase', 'bounce', 'alternate', 'sparkle'], STILL = ['still', 'center'];
function pickMovers(looks, c, edge, r) {
  for (const [section, l] of Object.entries(looks)) l.forEach((o, i) => {
    const big = section === 'drop' && i === 0, x = r(), y = r(), pose = STILL[r() < .6 ? 0 : 1], none = { calm: .15, verse: .1, build: .05, drop: 0, bridge: .1, outro: .2 }[section] + .3 * edge;
    const all = section === 'drop' ? clamp(.15 + .55 * (c.energy - .4) + (big ? .35 : 0)) : .1 * c.energy;
    if (x < none && !big) { o.movement = pose; o.beamMovement = pose; return; }
    if (x > 1 - all && o.lamps === 'both') { if (y < .6 && o.movement !== 'random') o.beamMovement = o.movement; return; } // often the same move for the whole row
    const spots = o.lamps !== 'both' ? o.lamps === 'spot' : y < (BUSY.includes(o.dimmer) ? .35 : BUSY.includes(o.beam) ? .9 : .7);
    if (spots) o.beamMovement = pose; else o.movement = pose;
  });
}

/* How a peak opens. bloom: from the middle outwards, wave: from one side to the other, slam: all at once. Hard songs slam, wide ones bloom, playful ones may run. */
const ENTRIES = { bloom: 'open from the middle', wave: 'run through the row', slam: 'hit all at once' };
/* After how many beats the entrance reaches lamp i of n */
const entryDelay = (e, i, n) => e.span * (e.way === 'bloom' ? fromMiddle(i, n) : n > 1 ? (e.right ? n - 1 - i : i) / (n - 1) : 0) * .75;
const pickEntry = (edge, playful, grand, r) => { const w = { bloom: .2 + .4 * grand, wave: .15 + .5 * playful, slam: .15 + .75 * edge ** 2 }; let z = r() * (w.bloom + w.wave + w.slam); return Object.keys(w).find(k => (z -= w[k]) < 0) || 'bloom'; };

const REACH = .3; // how much worse than the best an option may fit and still be picked, less often the worse it fits
/* Light profile of a song. Every choice is scored against the character; chance picks between the options that fit well.
   choice = { theme: name | '', custom: [3 hex colors] | null, variant, character: {...} | null }, features = { bpm, character?, theme?, listening?, avoid?: themes of the last songs }
   taste = { 'movement:fan': -3 to 3, ... } learned from ratings. */
function songProfile(key, choice = {}, features = {}, taste = {}) {
  const v = choice.variant | 0, r = rng(hashS(key + '#' + v)), bpm = features.bpm || 120;
  const known = o => Object.fromEntries(Object.entries(o || {}).filter(x => Number.isFinite(x[1]))), c = { ...PRESETS.pop[1], ...known(features.character), ...known(choice.character) }, soft = c.acousticness;
  const edge = clamp(c.hardness * (1.1 - .3 * c.valence) - .25 * soft), playful = clamp(c.danceability * (.15 + .95 * c.valence) - .35 * edge), grand = clamp(.25 + .75 * c.dynamics - .3 * edge);
  const rate = (kind, name, target) => -TRAITS[kind][name].reduce((a, t, i) => a + WEIGHTS[kind][i] * (t - target[i]) ** 2, 0) + .07 * (taste[kind + ':' + name] || 0);
  const choose = (kind, target, names, used = []) => { const l = names.map(n => [n, rate(kind, n, target) - (n === 'bloom' ? .15 : 0) - (used.includes(n) ? .22 : 0)]).sort((a, b) => b[1] - a[1]), top = l.filter(x => x[1] > l[0][1] - REACH).slice(0, 5), w = top.map(x => Math.exp((x[1] - l[0][1]) / (REACH / 2))); let z = r() * w.reduce((a, x) => a + x); return (top.find((_, i) => (z -= w[i]) < 0) || top[0])[0]; };
  const found = chooseTheme();
  /* Mood cannot be measured. Without it only energy and hardness count, loosely, so many themes fit and the song's name decides.
     Themes and hues of the last few songs step back, so a playlist does not stay in one color. */
  function chooseTheme() {
    const mood = Number.isFinite(choice.character?.valence) || (Number.isFinite(features.character?.valence) && features.character.valence !== .5), target = [c.energy, edge, c.valence, clamp(.12 + .3 * soft + .5 * c.valence)], W = mood ? WEIGHTS.theme : [.35, .5, 0, 0];
    const avoid = (features.avoid || []).map(n => THEMES.find(t => t[0] === n)).filter(Boolean), l = THEMES.map(t => [t[0], -TRAITS.theme[t[0]].reduce((a, x, i) => a + W[i] * (x - target[i]) ** 2, 0) + .07 * (taste['theme:' + t[0]] || 0) - (avoid.includes(t) ? .5 : avoid.some(a => alike(a[1], t[1])) ? .15 : 0)]).sort((a, b) => b[1] - a[1]);
    const top = l.filter(x => x[1] > l[0][1] - (mood ? .16 : .13)).slice(0, mood ? 9 : 14); return top[Math.floor(r() * top.length)][0];
  }
  // The colors belong to the song: once chosen they stay (features.theme), however the measurement develops. Until the first one it stays warm white.
  const auto = features.theme || found, t = choice.custom ? ['Custom colors', ...choice.custom] : !choice.theme && features.listening ? LISTENING : THEMES.find(x => x[0] === (choice.theme || auto)) || THEMES[0];
  const accent = choice.custom || Math.min(...rgb(t[3])) > 150 ? 3 : 2; // the third color only if it is close to white, so no look falls out of the two main colors
  const colorful = clamp(.2 + .7 * playful + .25 * c.valence - .5 * edge), behavior = {
    entry: pickEntry(edge, playful, grand, rng(hashS(key + '#entry' + v))), blinder: c.energy < .45 || soft > .65 ? 0 : clamp((c.energy - .35) * 1.3 + .3 * c.dynamics), dark: c.energy > .5 && c.dynamics > .28, fill: c.energy > .55 && soft < .5,
    fade: lerp(6, 1, c.energy), peak: lerp(.6, 1, clamp(c.energy * 1.2)), reach: lerp(.55, 1, clamp(.6 * c.energy + .5 * grand)),
  };
  const looks = {}, all = k => Object.keys(TRAITS[k]), moves = all('movement').filter(x => !STILL.includes(x)); // pickMovers decides who holds still
  for (const section of SECTIONS) {
    const e = SECTION_ENERGY[section](c.energy), k = { drop: 1, build: .8, verse: .7 }[section] || .5, target = [e, edge * k, playful * (section === 'outro' ? .5 : 1), section === 'drop' ? grand : .6 * grand], l = looks[section] = [], used = { m: [], d: [], b: [], w: [], g: [] };
    const patterns = { calm: QUIET, bridge: QUIET, outro: QUIET, verse: [...QUIET, 'pulse', 'chase', 'bounce', 'roll'] }[section] || all('dimmer').filter(x => x !== 'off'); // quiet parts do not flash, a verse has rhythm but keeps the hard patterns for later
    for (let i = 0; i < (section === 'drop' ? 5 : 3); i++) {
      // Washes carry the mood: calmer than the spots.
      const low = [e * .75, target[1] * .7, target[2] * .8, target[3]], o = {
        movement: choose('movement', target, moves.filter(x => x !== 'random' || (c.energy > .8 && playful > .6)), used.m), dimmer: choose('dimmer', target, patterns, used.d),
        beamMovement: choose('movement', low, moves.filter(x => x !== 'random'), used.b), gobo: choose('gobo', target, GOBOS, used.g),
      };
      o.beam = choose('dimmer', low, section === 'drop' && i === 0 ? ['full', 'full', 'pulse'].slice(edge > .5 ? 1 : 0) : patterns.filter(x => !BUSY.includes(o.dimmer) || !BUSY.includes(x)), used.w); // never two busy patterns at once, and the washes fill the room when a peak opens
      used.m.push(o.movement); used.d.push(o.dimmer); used.b.push(o.beamMovement); used.w.push(o.beam); used.g.push(o.gobo);
      const want = lerp(16, 150, e ** 1.5); o.tempo = [.25, .5, 1, 2].filter(x => bpm * x < 235).reduce((a, x) => Math.abs(Math.log(bpm * x / want)) < Math.abs(Math.log(bpm * a / want)) ? x : a);
      o.zoom = section === 'drop' ? .3 : .55; o.size = behavior.reach * (section === 'drop' ? 1 : .7); o.brightness = behavior.peak * BRIGHT[section];
      o.twoTone = playful > .45 && r() < playful - .2;
      // Color 1 runs through the whole song, with color 2, alone, or for a moment with white. Hard peaks may turn white completely.
      const single = r() > colorful + (section === 'drop' ? .35 : 0), pair = section === 'drop' && i === 4 && accent === 3 && edge > .45 ? [3, 3] : single ? [1, 1] : section === 'drop' ? [[1, 2], [2, 1], [1, accent], [2, 1], [1, 2]][i] : [[1, 2], [2, 1], [1, accent]][i];
      if (section === 'bridge') pair.fill(2);
      o.colors = pair.map(k => t[k]); o.color = pair[0] === pair[1] ? 'single' : e > .6 && r() < playful * .7 ? (r() < .5 ? 'bar' : 'alternate') : grand > .6 && edge < .35 && r() < .6 ? (r() < .5 ? 'blend' : 'gradient') : 'split';
      l.push(L(section + i, '', o));
    }
  }
  const whole = pickLamps(looks, c, edge, rng(hashS(key + '#lamps' + v)), taste, t === LISTENING), alone = new Set(); pickZones(looks, c, grand, rng(hashS(key + '#zones' + v)), taste, t === LISTENING); pickMovers(looks, c, edge, rng(hashS(key + '#moves' + v))); pickBlooms(looks, c, rng(hashS(key + '#blooms' + v)));
  for (const o of Object.values(looks).flat()) {
    if (o.lamps !== 'both') alone.add(o.lamps);
    // Colors split between the two kinds would leave only one of them, or flip the whole room, so they go side by side or it is color 1 alone.
    if (o.lamps !== 'both' && /split|bar/.test(o.color)) { if (o.colors[0] !== o.colors[1] && playful > .45) o.color = 'alternate'; else { o.color = 'single'; o.colors = [t[1], t[1]]; } }
  }
  const speed = { .25: 'quarter speed', .5: 'half speed', 1: 'normal speed', 2: 'double speed' }[looks.drop[0].tempo], reasons = [
    [c.energy < .4 ? 'Low energy' : c.energy < .75 ? 'Medium energy' : 'High energy', `${speed} at the peaks, up to ${Math.round(behavior.peak * 100)}% brightness`],
    [c.valence < .35 ? 'Dark mood' : c.valence < .65 ? 'Neutral mood' : 'Happy mood', choice.custom || choice.theme ? `would suggest ${auto}, you chose ${t[0]}` : t === LISTENING ? 'still listening, colors follow after a few seconds' : `${t[0]} colors`],
    [edge > .6 ? 'Hard sound' : edge > .3 ? 'Some punch' : 'Soft sound', edge > .6 ? 'sharp patterns, few colors' : edge > .3 ? 'clear beats, open beams' : 'round patterns and gentle fades'],
    [playful > .55 ? 'Playful groove' : 'Straight feel', playful > .55 ? 'changing pairs, more colors' : 'regular, clear layouts'],
    [c.dynamics > .28 ? 'Clear contrast' : 'Little contrast', (behavior.dark ? 'dark moment before the peak' : 'no dark moment') + (behavior.blinder ? `, blinder at ${Math.round(behavior.blinder * 100)}%` : ', no blinder')],
    ['Peaks', ENTRIES[behavior.entry] + ' when the music really jumps'],
    ['Lamps', whole ? `only ${KINDS[[...alone][0]]}, it is a small song` : alone.size ? 'all, at times only ' + [...alone].sort().reverse().map(x => KINDS[x]).join(' or only ') : 'always all'],
    ['Zones', [...new Set(Object.values(looks).flat().map(o => o.zone))].filter(z => z !== 'all').sort().map(z => `at times only the ${z} lamps`).concat(Object.values(looks).flat().some(o => o.row) ? ['waves through the whole row'] : []).join(', ') || 'always the whole row'],
    ['Looks', 'each part keeps its own, a new one only when the sound changes'],
  ];
  return { key, theme: t, auto, found, character: c, behavior, looks, reasons };
}

/* How far a build has come, 0 to 1. Its end is often known only a few beats ahead, so the engine smooths the jump. */
const buildUp = m => { const known = isFinite(m.nextIn) && m.nextIn > 16, rise = .7 * (known ? m.beatsIn / (m.beatsIn + m.nextIn) : 1 - Math.exp(-m.beatsIn / 24)); return isFinite(m.nextIn) ? lerp(rise, 1, clamp(1 - m.nextIn / 12)) : rise; };
const lookName = o => o.dimmer === 'off' ? LABELS[o.beamMovement] + ', ' + LABELS[o.beam] : LABELS[o.movement] + ', ' + LABELS[o.dimmer] + (o.gobo === 'open' ? '' : ', ' + LABELS[o.gobo]);
function autopilot(m, intensity, song, k) {
  const l = song.looks[m.section] || song.looks.calm, bar = Math.floor(m.beatsIn / 4);
  // Like a chorus, a part comes back with its own look and keeps it. Only when its sound changes (m.turn) a variation comes, and with the next change the first look returns.
  const turn = m.turn || 0, nth = m.nth || 0, look = { ...l[turn % 2 ? 1 + (nth + (turn >> 1)) % (l.length - 1) : 0] }, B = song.behavior;
  look.palette = song.theme[0];
  let dark = 1, blinder = 0, strobe = 0, entry = null, gather = false;
  if (m.section === 'build') {
    look.brightness = B.peak * (.5 + .45 * k); look.zoom = lerp(.6, .25, k); look.size *= lerp(1.1, .4, k); // beams gather, the peak opens them again
    if (k > .6 && song.looks.drop[0].lamps === 'both') look.lamps = 'both'; if (k > .6) look.zone = 'all'; if (k >= .75 && B.fill) look.dimmerTempo = 2;
    if (m.next === 'drop' && m.nextIn > 1 && m.nextIn <= 3 && intensity > .6 && B.blinder > .5) strobe = 10;
  }
  if (B.dark && m.next === 'drop' && m.nextIn <= 1) { dark = 0; gather = B.entry === 'bloom'; } // one beat of darkness before a peak, with or without a build
  if (m.section === 'drop') {
    // m.size: a song heard before, so its biggest peak is known
    const grow = Number.isFinite(m.size) ? clamp(m.size) : clamp(nth / 2 + bar / 64); look.brightness *= lerp(.85, 1, grow); look.size *= lerp(.8, 1, grow); // the first peak keeps something back for the last
    if (m.beatsIn < 3 && intensity > .3) blinder = lerp(.75, 1, grow) * B.blinder * Math.exp(-1.6 * m.beatsIn);
    if (B.fill && bar > 3 && m.nextIn <= 4 && intensity > .4) { look.dimmer = 'double'; look.beam = 'pulse'; } // small fill in the last bar
  }
  /* The entrance. m.jump = by how many dB the sound jumps where this part begins, unknown for sources without measurement. A peak needs a clear step,
     another part a big one, such as the band coming in. The biggest peak takes its time. */
  const big = m.section === 'drop' && m.size >= .95, jump = m.jump ?? (m.section === 'drop' ? 4 : 0), way = B.entry, span = lerp(4, 1, clamp(song.character.energy * 1.3 - .15)) * (big ? 1.5 : 1);
  if (way !== 'slam' && intensity > .25 && m.beatsIn < span + 3 && (m.section === 'drop' ? jump >= 2.5 : m.section === 'verse' && jump >= 5)) entry = { way, span, flash: (m.section === 'drop' ? 1 : .4) * B.blinder * intensity, at: m.beatsIn, cut: B.dark, right: nth % 2 === 1 };
  // A short outlier in the music is shown inside the same look: dark while the band pauses, more light for a hit.
  if (m.accent === 'stop' && m.beatsIn >= 2) dark = Math.min(dark, lerp(.6, .1, song.character.energy));
  if (m.accent === 'hit' && m.beatsIn >= 4) { look.brightness = Math.min(1, look.brightness * 1.35); blinder = Math.max(blinder, .5 * B.blinder * intensity * Math.exp(-1.2 * frac(m.beat))); }
  if (entry && !(m.accent === 'hit' && m.beatsIn >= 4)) blinder = 0; // it flashes lamp by lamp instead
  return { look, dark, blinder, strobe, entry, gather, fade: m.section === 'drop' ? .15 : m.section === 'build' ? 1 : B.fade };
}

/* Fixture profiles. Channel types: */
const CHANNELS = { pan: 'Pan', panfine: 'Pan fine', tilt: 'Tilt', tiltfine: 'Tilt fine', dimmer: 'Dimmer', dimstrobe: 'Dimmer + Strobe', shutter: 'Shutter / Strobe', red: 'Red', green: 'Green', blue: 'Blue', white: 'White', colorwheel: 'Color wheel', gobo: 'Gobo wheel', goborotate: 'Gobo rotation', zoom: 'Zoom', focus: 'Focus', prism: 'Prism', tempo: 'Pan/Tilt speed', fixed: 'Fixed value' };
const K = (s) => s.split(' ').map(x => ({ kind: x, value: 0 }));
const wheel = (twoTone, width, ...l) => [...l.map(([name, color], i) => ({ name, color, color2: '', value: Math.floor(i * width + width / 2) })), ...(twoTone ? l.map(([name, color], i) => { const n = l[(i + 1) % l.length]; return { name: name + ' / ' + n[0], color, color2: n[1], value: Math.floor((i + l.length) * width + width / 2) }; }) : [])];
const WHEEL_COLORS = [['White', '#ffffff'], ['Red', '#ff1010'], ['Green', '#10d030'], ['Blue', '#1030ff'], ['Yellow', '#ffe020'], ['Orange', '#ff7a10'], ['Light blue', '#40c8ff'], ['Pink', '#ff30a0']];
const goboWheel = () => ['open', 'bubbles', 'zebra', 'maze', 'swirl', 'burst', 'clover', 'ring'].map((pattern, i) => ({ pattern, value: i * 8 + 4 }));
const WHEEL_DARK = 140; // ms, an estimate, set per profile
const SPOT = { role: 'spot', colorDark: WHEEL_DARK, goboDark: WHEEL_DARK, panRange: 540, tiltRange: 230, swing: 50, beamAngle: 13, dimMin: 0, dimMax: 255 }, WASH = { role: 'wash', panRange: 540, tiltRange: 180, swing: 50, beamAngle: 25, dimMin: 8, dimMax: 134, open: 255, strobeSlow: 135, strobeFast: 239, colorwheel: [], gobos: [] };
/* Templates from manuals of similar devices. Only the device's own manual or a test shows whether they match. */
const TEMPLATES = [
  { id: 'spot', name: 'Spot 80W, 11 channels', ...SPOT, channels: K('pan panfine tilt tiltfine colorwheel gobo shutter dimmer tempo fixed fixed'), open: 252, strobeSlow: 131, strobeFast: 16, colorwheel: wheel(true, 8, ...WHEEL_COLORS), gobos: goboWheel() },
  { id: 'wash', name: 'Wash 7x15W, 14 channels', ...WASH, channels: K('pan panfine tilt tiltfine tempo dimstrobe red green blue white fixed fixed fixed fixed') },
  { id: 'spotb', name: 'Spot 80W, 11 ch. alt.', ...SPOT, channels: K('pan panfine tilt tiltfine tempo dimmer shutter colorwheel gobo fixed fixed'), open: 0, strobeSlow: 1, strobeFast: 255, colorwheel: wheel(true, 8, ...WHEEL_COLORS), gobos: goboWheel() },
  { id: 'spot9', name: 'Spot 80W, 9 channels', ...SPOT, channels: K('pan tilt colorwheel gobo shutter dimmer tempo fixed fixed'), open: 252, strobeSlow: 131, strobeFast: 16, colorwheel: wheel(true, 8, ...WHEEL_COLORS), gobos: goboWheel() },
  { id: 'wash9', name: 'Wash 7x15W, 9 channels', ...WASH, channels: K('pan tilt dimstrobe red green blue white tempo fixed') },
];
const RIG = { v: 1, profiles: JSON.parse(JSON.stringify(TEMPLATES.slice(0, 2))), fixtures: ['spot', 'wash', 'spot', 'wash', 'wash', 'spot', 'wash', 'spot'].map(profile => ({ profile, address: 1, panInvert: false, tiltInvert: false, panZero: 0 })) };
const groupOf = p => p.role === 'spot' ? 'spot' : 'beam';
const profileOf = (rig, l) => rig.profiles.find(p => p.id === l.profile) || rig.profiles[0];
const has = (p, kind) => p.channels.some(k => k.kind === kind);
const assignAddresses = a => { let n = 1; for (const l of a.fixtures) { l.address = n; n += profileOf(a, l).channels.length; } return a; };
assignAddresses(RIG);
function nearestColor(p, c) { // closest color on the wheel, regardless of brightness
  const nrm = x => { const m = Math.max(...x, 1); return x.map(v => v / m); }, a = nrm(c); let best = 0, d = 9;
  p.colorwheel.forEach((s, i) => { if (s.color2) return; const b = nrm(rgb(s.color)), q = a.reduce((x, v, j) => x + (v - b[j]) ** 2, 0); if (q < d) { d = q; best = i; } }); return best;
}
function nearestTwoTone(p, c, c2) { // two-tone wheel position that holds the main color and comes closest to the second
  const h = p.colorwheel[nearestColor(p, c)]?.color, z = p.colorwheel[nearestColor(p, c2)]?.color; let best = -1, w = -1;
  p.colorwheel.forEach((s, i) => { if (!s.color2) return; const x = [s.color, s.color2]; if (!x.includes(h)) return; const q = x.includes(z) && z !== h ? 2 : x.includes('#ffffff') ? 1 : 0; if (q > w) { w = q; best = i; } }); return best;
}

const AREA = { spot: { x: 0, y: 0, b: 1, h: 1 }, beam: { x: 0, y: 0, b: 1, h: 1 } }; // movement area per group: center (-1 to 1), width and depth (0 to 1)
function compute(look, m, intensity, rig, area = AREA, drums = null) {
  const colorBeat = m.beat * (/chase|beat/.test(look.color) ? dimmerSpeed('pulse', look.fx?.colorSpeed || 1, m.bpm) : look.fx?.colorSpeed || 1), c = look.colors.map(rgb), pr = rig.fixtures.map(l => profileOf(rig, l)), n = pr.length, count = { spot: 0, beam: 0 };
  const k = { spot: 0, beam: 0 };
  const wheel = pr.find(p => p.colorwheel.length && has(p, 'colorwheel')); if (look.color === 'single' && wheel) c[0] = rgb(wheel.colorwheel[nearestColor(wheel, c[0])].color); // washes match the wheel
  const reach = look.size * lerp(.45, 1, intensity), brightness = look.brightness * lerp(.35, 1, intensity) * lerp(.75, 1, m.level);
  const on = p => (groupOf(p) === 'spot' ? look.dimmer : look.beam) !== 'off', zone = pr.some((p, i) => on(p) && inZone(look.zone, i, n)) ? look.zone : 'all'; // never an empty zone
  const lit = pr.map((p, i) => inZone(zone, i, n)), all = lit.filter(Boolean).length; pr.forEach((p, i) => { if (lit[i]) count[groupOf(p)]++; });
  const row = look.row && look.dimmer === look.beam && (look.fx?.spot?.dimmerSpeed || 0) === (look.fx?.beam?.dimmerSpeed || 0); let r = 0;
  // Two groups that both pulse share the drums: kicks belong to the spots, snares to the washes. One alone takes both.
  const shared = !row && look.dimmer === 'pulse' && look.beam === 'pulse', drum = drums && { spot: .22 + .78 * drums.light(1, shared ? .3 : 1, m.bpm), beam: .22 + .78 * drums.light(shared ? .3 : 1, 1, m.bpm) };
  return pr.map((p, i) => {
    const gr = groupOf(p), spot = gr === 'spot', S = look.fx?.[gr] || {}, [q, t] = MOVES[spot ? look.movement : look.beamMovement](n > 1 ? i / (n - 1) * 2 - 1 : .3, m.beat * (S.speed || look.tempo), { size: S.size ?? 1, spread: S.spread ?? 1, offset: S.offset ?? undefined }), w = spot ? 0 : 1;
    const place = lit[i] ? k[gr]++ : 0, seat = lit[i] ? r++ : 0, dk = spot ? look.dimmer : look.beam, level = !lit[i] ? 0 : 1 - (1 - (drum && dk === 'pulse' ? drum[gr] : DIMMER[dk](row ? seat : place, row ? all : count[gr], m.beat * dimmerSpeed(dk, S.dimmerSpeed || look.dimmerTempo || 1, m.bpm), S.dimmerOffset ?? undefined))) * (dk === 'off' ? 1 : S.depth ?? 1);
    const hasWheel = has(p, 'colorwheel') && p.colorwheel.length > 0, f = colorAt(look.color, { i, n, k: place, m: count[gr] || 1, wash: w, stepped: hasWheel, b: colorBeat }, c);
    const hb = hasWheel && look.twoTone ? nearestTwoTone(p, f, c[spot ? 1 : 0]) : -1, fr = hb >= 0 ? hb : hasWheel ? nearestColor(p, f) : -1;
    const g = has(p, 'gobo') && p.gobos.some(x => x.pattern === look.gobo) ? look.gobo : 'open';
    const F = area[gr];
    return { kind: p.role, off: !lit[i] || dk === 'off', pan: clamp(F.x + q * reach * F.b, -1, 1), tilt: clamp(F.y + t * reach * F.h, -1, 1), dim: level * brightness * (p.role === 'wash' && m.section === 'drop' ? .8 : 1),
      rgb: hasWheel ? rgb(p.colorwheel[fr].color) : f.slice(), rgb2: hb >= 0 ? rgb(p.colorwheel[fr].color2) : null, wheel: fr, gobo: spot ? g : 'open', spin: has(p, 'goborotate') ? frac(m.beat / 16) : .12, zoom: look.zoom, angle: has(p, 'zoom') ? lerp(p.beamAngle, 45, look.zoom) : p.beamAngle, swing: p.swing, prism: has(p, 'prism') && m.section === 'drop' && look.dimmer === 'full', strobe: 0 };
  });
}

class Engine {
  constructor() { this.reset(); }
  reset() { this.key = ''; this.build = null; this.fade = 1; this.from = null; this.last = null; this.info = {}; this.drums = new Drums(); }
  /* ctl: { auto, scene (look or null), song (songProfile), intensity 0..1, strobeAllowed, blinder, strobe, blackout, area, rest: { light, color } while no music plays,
     overrides: { spot: { movement, dimmer, gobo, speed, dimmerSpeed, size, spread, offset, depth, dimmerOffset }, beam: same without gobo, color, colors, palette, colorSpeed }, limits: { spot, beam } } */
  step(m, dt, ctl, rig = RIG) {
    if (this.last && this.last.length !== rig.fixtures.length) this.reset();
    this.drums.step(m.hits, dt); let look, x = { dark: 1, blinder: 0, strobe: 0 }, source;
    if (ctl.scene) { look = ctl.scene; source = 'scene'; }
    else if (ctl.auto && m.idle && ctl.rest) { // calm and still, from the washes if there are any
      const wash = rig.fixtures.some(l => groupOf(profileOf(rig, l)) === 'beam'), c = ctl.rest.color;
      look = L('rest', 'Break light', { colors: [c, c], color: 'split', movement: 'still', beamMovement: 'still', dimmer: wash ? 'off' : 'full', beam: 'full', brightness: ctl.rest.light, zoom: .8 }); x.fade = 5; source = 'rest'; }
    else if (ctl.auto) {
      const now = buildUp(m); this.build = m.section !== 'build' ? null : this.build == null ? now : this.build + clamp(now - this.build, -.3 * dt, .3 * dt);
      x = autopilot(m, ctl.intensity, ctl.song, this.build ?? 0); look = x.look; source = 'auto';
      const n = { spot: 0, beam: 0 }; rig.fixtures.forEach(l => n[groupOf(profileOf(rig, l))]++);
      const U = ctl.overrides || {}, lit = look.lamps, other = lit === 'spot' ? 'beam' : 'spot', power = g => n[g] ? ctl.limits ? ctl.limits[g] : 1 : 0, by = g => U[g]?.dimmer;
      // One kind alone only if that leaves enough light: at least two lamps, not turned down, and nobody switched something else by hand.
      if (lit !== 'both' && n[lit] > 1 && power(lit) >= Math.min(.25, power(other)) && by(lit) !== 'off' && (!by(other) || by(other) === 'off')) look[lit === 'spot' ? 'beam' : 'dimmer'] = 'off'; else look.lamps = 'both';
      // Part of the row, or one pattern through all of it, only makes sense if both kinds of lamps really shine and nobody chose another dimmer.
      if (look.lamps !== 'both' || by('spot') || by('beam') || Math.min(power('spot'), power('beam')) < .25) { look.zone = 'all'; look.row = false; }
      // If the moving kind is missing or dark, the other one takes over its move.
      if (power('spot') < .05 && STILL.includes(look.beamMovement) && look.movement !== 'random') look.beamMovement = look.movement; else if (power('beam') < .05 && STILL.includes(look.movement)) look.movement = look.beamMovement;
      look.name = { both: '', spot: 'Spots only, ', beam: 'Washes only, ' }[look.lamps] + { all: '', inner: 'Inner lamps, ', outer: 'Outer lamps, ' }[look.zone] + (look.row ? 'Whole row, ' : '') + (m.section === 'drop' && look.dimmerTempo ? lookName(look).replaceAll(LABELS.bloom, LABELS.bloom + (look.dimmerTempo > 2 ? ' on every beat' : ' on every second beat')) : lookName(look)); look.id += look.lamps + look.zone + look.row + look.movement + look.beamMovement; }
    else { look = L('base', 'Base light', { colors: ['#ffffff', '#ffcf9a'], dimmer: 'off', beam: 'full', brightness: .4 }); source = 'base'; }
    let ovr = '';
    if (source !== 'scene' && source !== 'rest' && ctl.overrides) { // live overrides replace single building blocks of the autopilot
      const U = ctl.overrides, S = U.spot || {}, B = U.beam || {}; look = { ...look };
      if (S.movement) look.movement = S.movement; if (S.dimmer) look.dimmer = S.dimmer; if (S.gobo) look.gobo = S.gobo;
      if (B.movement) look.beamMovement = B.movement; if (B.dimmer) look.beam = B.dimmer; look.fx = U;
      ovr = [S.movement, S.dimmer, S.gobo, B.movement, B.dimmer, U.color, U.colors].join();
      const plain = look.colors[0] === look.colors[1], T = ctl.song && ctl.song.theme; // one-color looks need a second color to show an effect
      if (U.colors) { look.colors = U.colors.slice(0, 2); look.palette = U.palette || ''; if (!U.color && plain && (look.lamps || 'both') === 'both') look.color = 'split'; } else if (U.color && U.color !== 'single' && plain && T) look.colors = [T[1], T[2]];
      if (U.color) look.color = U.color;
    }
    const key = source + look.id + look.colors.join() + ovr, override = ovr !== this.ovr; this.ovr = ovr;
    if (key !== this.key) {
      this.from = this.last; this.key = key; this.fade = this.from ? 0 : 1;
      this.duration = (override ? .4 : source === 'scene' ? .5 : x.fade || 4) * 60 / m.bpm;
    }
    // Chosen by hand, a pulse keeps to the grid if it has its own speed or runs along the lamps.
    const own = g => ctl.overrides?.[g]?.dimmerSpeed || ctl.overrides?.[g]?.dimmerOffset, drums = source === 'auto' && m.hits && !own('spot') && !own('beam') && (look.dimmer === 'pulse' || look.beam === 'pulse') ? this.drums : null;
    if (drums) look.name = look.name.replaceAll(LABELS.pulse, 'Kick and snare');
    const rest = source === 'rest', fresh = compute(look, rest ? { ...m, level: 1 } : m, rest ? 1 : ctl.intensity, rig, ctl.area, drums), prev = this.last;
    // Lamps that are switched off stay where they are. If the next part is close and known, they already go to its first look.
    const soon = source === 'auto' && m.nextIn <= 4 && ctl.song.looks[m.next]?.[0], ahead = soon && fresh.some(f => f.off) ? compute(soon, m, ctl.intensity, rig, ctl.area) : null;
    fresh.forEach((f, i) => { const to = f.off && (ahead || prev)?.[i]; if (to) { f.pan = to.pan; f.tilt = to.tilt; } });
    // Heads gather in the dark right before a peak that opens from the middle, so the beams fly apart with it.
    if (x.gather) compute({ ...look, movement: 'center', beamMovement: 'center' }, m, ctl.intensity, rig, ctl.area).forEach((c, i) => { fresh[i].pan = c.pan; fresh[i].tilt = c.tilt; });
    this.fade = clamp(this.fade + dt / (this.duration || .01)); const k = this.fade * this.fade * (3 - 2 * this.fade);
    const first = x.entry ? Math.min(...fresh.map((f, i) => f.off ? Infinity : entryDelay(x.entry, i, fresh.length))) : 0; // the entrance starts at the first lamp that is lit at all
    fresh.forEach((f, i) => {
      const v = this.from && this.from[i], since = x.entry ? x.entry.at - Math.max(0, entryDelay(x.entry, i, fresh.length) - first) : null; f.since = since;
      if (since !== null) { const g = clamp(since / Math.max(.1, x.entry.span / 3)); f.dim = lerp(x.entry.cut ? 0 : v ? v.dim : 0, f.dim, g); } else if (v && k < 1) f.dim = lerp(v.dim, f.dim, k);
      if (v && k < 1) { if (f.wheel < 0) f.rgb = f.rgb.map((c, j) => lerp(v.rgb[j], c, k)); f.angle = lerp(v.angle, f.angle, k); f.zoom = lerp(v.zoom, f.zoom, k); }
      if (prev) { const max = 2.4 * dt; f.pan = prev[i].pan + clamp(f.pan - prev[i].pan, -max, max); f.tilt = prev[i].tilt + clamp(f.tilt - prev[i].tilt, -max, max); // motors are slow
        const p = profileOf(rig, rig.fixtures[i]), turn = Math.max(f.wheel >= 0 && f.wheel !== prev[i].wheel ? p.colorDark ?? WHEEL_DARK : 0, has(p, 'gobo') && f.gobo !== prev[i].gobo ? p.goboDark ?? WHEEL_DARK : 0) / 1000;
        f.wheelTime = Math.max(turn, (prev[i].wheelTime || 0) - dt, 0); }
    });
    this.last = fresh.map(f => ({ ...f }));
    const blind = Math.max(ctl.blinder ? 1 : 0, x.blinder * ctl.intensity), hz = ctl.strobeAllowed ? (ctl.strobe ? 11 : x.strobe) : 0;
    this.info = { source, look, name: look.name, palette: look.palette || '', blinder: blind, entry: x.entry ? x.entry.way : '' };
    return fresh.map(f => {
      const flash = Math.max(blind, f.since >= 0 && f.since !== null ? x.entry.flash * Math.exp(-1.6 * f.since) : 0);
      f.dim *= x.dark; f.strobe = hz; if (hz) f.dim = Math.max(f.dim, .8); if (f.wheelTime > 0) f.dim = 0; // color and gobo wheel turn in the dark
      f.blind = flash;
      if (flash > .01) { f.dim = Math.max(f.dim, flash); if (f.wheel < 0) f.rgb = f.rgb.map((c, j) => lerp(c, [255, 236, 205][j], flash * .8)); }
      if (ctl.blackout) f.dim = 0;
      const g = ctl.limits ? ctl.limits[f.kind === 'spot' ? 'spot' : 'beam'] : 1; // limit per group, also applies to blinder and strobe
      f.dim = clamp(f.dim) * clamp(g); return f;
    });
  }
}

const OWN_VALUE = ['fixed', 'focus', 'goborotate']; // channels that keep the value set in the profile
/* DMX by profile. aim: pan and tilt per fixture in degrees from the middle of the motor range, from Aim.Solver. */
function toDmx(fx, rig = RIG, aim = new Aim.Solver().step(fx, rig, profileOf, 0)) {
  const d = new Uint8Array(512), by = x => Math.round(clamp(x) * 255);
  rig.fixtures.forEach((l, i) => {
    const f = fx[i], p = profileOf(rig, l); if (!f || l.address + p.channels.length > 513) return; // never send half a fixture
    const rgbLamp = has(p, 'red') || has(p, 'green') || has(p, 'blue') || has(p, 'white'), P = Math.round(clamp(.5 + aim[i].pan / p.panRange) * 65535), T = Math.round(clamp(.5 + aim[i].tilt / p.tiltRange) * 65535);
    // The white LED takes over the white part of a color. For the blinder all LEDs light up together.
    const w = has(p, 'white') ? Math.min(...f.rgb) : 0, [red, green, blue] = f.rgb.map(x => lerp(x - w, x, f.blind || 0)), gobo = p.gobos.find(g => g.pattern === f.gobo) || p.gobos.find(g => g.pattern === 'open');
    const strobe = f.strobe ? Math.round(lerp(p.strobeSlow, p.strobeFast, clamp(f.strobe / 20))) : 0;
    const value = { pan: P >> 8, panfine: P & 255, tilt: T >> 8, tiltfine: T & 255, dimmer: by(f.dim), shutter: strobe || p.open, red, green, blue, white: w, colorwheel: f.wheel >= 0 ? p.colorwheel[f.wheel]?.value : 0, gobo: gobo ? gobo.value : 0, zoom: by(f.zoom), prism: f.prism ? 255 : 0, tempo: 0 };
    // One channel for dimmer and strobe always strobes at full brightness. That is only right if the colors can dim or full brightness is allowed.
    value.dimstrobe = f.dim <= .002 ? 0 : strobe && (rgbLamp || f.dim > .95) ? strobe : Math.round(lerp(p.dimMin, p.dimMax, f.dim));
    if (!has(p, 'dimmer')) { if (rgbLamp && (!has(p, 'dimstrobe') || strobe)) for (const x of ['red', 'green', 'blue', 'white']) value[x] *= f.dim; else if (!rgbLamp && !has(p, 'dimstrobe') && f.dim < .05) value.shutter = p.closed; }
    p.channels.forEach((k, j) => { d[l.address - 1 + j] = Math.round(OWN_VALUE.includes(k.kind) ? k.value : value[k.kind] || 0); });
  });
  return d;
}
function conflicts(a) {
  const b = {}, r = []; a.fixtures.forEach((l, i) => { const p = profileOf(a, l), n = p.channels.length; if (!['dimmer', 'dimstrobe', 'shutter', 'red', 'white'].some(k => has(p, k))) r.push(`Fixture ${i + 1} has no channel to turn it dark`); if (l.address + n - 1 > 512) r.push(`Fixture ${i + 1} runs past channel 512 and stays off`); for (let k = l.address; k < l.address + n; k++) { if (b[k] !== undefined) { r.push(`Fixtures ${b[k] + 1} and ${i + 1} overlap from channel ${k}`); break; } } for (let k = l.address; k < l.address + n; k++) b[k] ??= i; }); return r;
}
/* Limits of a lamp in motor degrees: [pan min, pan max, tilt min, tilt max], at least 5 apart, or null */
const cleanBox = (b, p) => { if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) return null; const f = (a, z, m) => { a = clamp(a, -m, m - 5); return [a, clamp(z, a + 5, m)]; }; return [...f(b[0], b[1], p.panRange / 2), ...f(b[2], b[3], p.tiltRange / 2)]; };
const isHex = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
/* Accept imported or saved rig data with valid values only */
function sanitizeRig(x) {
  const z = (v, a, b, f) => v !== '' && v !== null && Number.isFinite(+v) ? clamp(+v, a, b) : f, t = (v, f) => String(v || f).slice(0, 24); if (!x || !Array.isArray(x.profiles) || !Array.isArray(x.fixtures) || !x.profiles.length) throw new Error('Not a rig');
  const profiles = x.profiles.slice(0, 20).map((p, i) => ({ id: t(p.id, 'p' + i), name: t(p.name, 'Fixture'), role: ['beam', 'wash'].includes(p.role) ? p.role : 'spot', dimMin: z(p.dimMin, 0, 255, 0), dimMax: z(p.dimMax, 0, 255, 255), channels: (p.channels || []).slice(0, 40).map(k => ({ kind: CHANNELS[k.kind] ? k.kind : 'fixed', value: Math.round(z(k.value, 0, 255, 0)) })), panRange: z(p.panRange, 90, 720, 540), tiltRange: z(p.tiltRange, 90, 360, 270), colorDark: Math.round(z(p.colorDark, 0, 2000, WHEEL_DARK)), goboDark: Math.round(z(p.goboDark, 0, 2000, WHEEL_DARK)), swing: z(p.swing, 5, 90, 50), beamAngle: z(p.beamAngle, 1, 60, 10), open: z(p.open, 0, 255, 255), closed: z(p.closed, 0, 255, 0), strobeSlow: z(p.strobeSlow, 0, 255, 10), strobeFast: z(p.strobeFast, 0, 255, 250),
    colorwheel: (p.colorwheel || []).slice(0, 24).map(s => ({ name: t(s.name, 'Color'), color: isHex(s.color) ? s.color : '#ffffff', color2: isHex(s.color2) ? s.color2 : '', value: Math.round(z(s.value, 0, 255, 0)) })), gobos: (p.gobos || []).slice(0, 24).map(g => ({ pattern: GOBOS.includes(g.pattern) ? g.pattern : 'open', value: Math.round(z(g.value, 0, 255, 0)) })) }));
  return { v: 1, profiles, fixtures: x.fixtures.slice(0, 32).map(l => ({ profile: profiles.some(p => p.id === t(l.profile, '')) ? t(l.profile, '') : profiles[0].id, address: Math.round(z(l.address, 1, 512, 1)), panInvert: !!l.panInvert, tiltInvert: !!l.tiltInvert, panZero: z(l.panZero, -180, 180, 0), box: cleanBox(l.box, profiles.find(p => p.id === t(l.profile, '')) || profiles[0])})) };
}
const api = { ZONES, ENTRIES, entryDelay, fromMiddle, ZONE_NAMES, inZone, cleanBox, SECTIONS, COLORS, colorAt, Aim, OFFSET, SETTINGS, isHex, TEMPLATES, groupOf, Engine, AREA, toDmx, songProfile, sanitizeRig, conflicts, assignAddresses, profileOf, nearestColor, has, rgb, RIG, CHANNELS, LABELS, THEMES, CHARACTER, PRESETS, TRAITS, SCENES, MOVES, DIMMER, GOBOS, clamp, lerp, frac, mod, makeLook: L };
if (typeof module !== 'undefined') module.exports = api; else root.LightEngine = api;
})(this);
