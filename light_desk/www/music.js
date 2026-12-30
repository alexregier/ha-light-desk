/* Music sources: demo tracks, your own audio file, tap tempo.
   plan = { bpm, start (second of the first downbeat), parts: [{ a, e, section }] in Beats, envelope? } */
(function (root) {
const C = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

/* Analyzes a whole file: tempo, beat grid and song parts. Assumes a fixed tempo in 4/4. */
function analyze(channels, sr) {
  const hop = Math.round(sr / 100), n = Math.floor(channels[0].length / hop), fps = sr / hop;
  const lo = new Float32Array(n), al = new Float32Array(n); let y = 0, y2 = 0;
  const k = 1 - Math.exp(-2 * Math.PI * 140 / sr), A = channels[0], B = channels[1] || A;
  for (let f = 0, s = 0; f < n; f++) {
    let l = 0, a = 0;
    for (let j = 0; j < hop; j++, s++) { const v = (A[s] + B[s]) / 2; y += k * (v - y); y2 += k * (y - y2); l += y2 * y2; a += v * v; }
    lo[f] = Math.sqrt(l / hop); al[f] = Math.sqrt(a / hop);
  }
  const on = new Float32Array(n), lg = (x, i) => Math.log(1e-4 + x[i]);
  for (let i = 2; i < n; i++) on[i] = Math.max(0, lg(lo, i) - lg(lo, i - 2)) * lo[i] + .5 * Math.max(0, lg(al, i) - lg(al, i - 2)) * al[i];
  let mean = 0; for (const v of on) mean += v / n; for (let i = 0; i < n; i++) on[i] = Math.min(on[i], mean * 12) - mean;
  // Rough tempo by autocorrelation, slightly biased toward 120 BPM
  const ac = l => { let s = 0; const q = Math.floor(l), r = l - q; for (let i = 0; i + q + 1 < n; i += 1) s += on[i] * (on[i + q] * (1 - r) + on[i + q + 1] * r); return s; };
  let best = -1e9, bpm = 120;
  for (let b = 70; b < 180; b += .5) { const l = 60 * fps / b, s = (ac(l) + .5 * ac(2 * l) + .25 * ac(4 * l)) * Math.exp(-.5 * (Math.log2(b / 122) / .7) ** 2); if (s > best) { best = s; bpm = b; } }
  // Fine tempo and phase together: lay a grid over the whole song
  const gridScore = (b, ph) => { const l = 60 * fps / b; let s = 0; for (let x = ph; x < n - 1; x += l) { const q = x | 0; s += Math.max(on[q], on[q + 1]); } return s * l; };
  let ph = 0; best = -1e9; const coarse = bpm;
  for (const st of [.05, .005]) { const m = st === .05 ? coarse : bpm, w = st === .05 ? .8 : .06; for (let b = m - w; b <= m + w; b += st) { const l = 60 * fps / b; for (let p = 0; p < l; p += 1) { const s = gridScore(b, p); if (s > best) { best = s; bpm = b; ph = p; } } } }
  if (Math.abs(bpm - Math.round(bpm)) < .04) bpm = Math.round(bpm);
  const l = 60 * fps / bpm, beats = Math.floor((n - ph) / l), eb = new Float32Array(beats), lb = new Float32Array(beats);
  for (let b = 0; b < beats; b++) { let e = 0, u = 0, c = 0; for (let i = Math.floor(ph + b * l); i < ph + (b + 1) * l && i < n; i++, c++) { e += al[i]; u += lo[i]; } eb[b] = e / c; lb[b] = u / c; }
  // Downbeat: the beat with the strongest energy jumps
  let d = 0; best = -1; for (let o = 0; o < 4; o++) { let s = 0; for (let b = o + 4; b + 4 <= beats; b += 4) { let v = 0, w = 0; for (let j = 0; j < 4; j++) { v += eb[b + j] + 2 * lb[b + j]; w += eb[b - 1 - j] + 2 * lb[b - 1 - j]; } s += (v - w) ** 2; } if (s > best) { best = s; d = o; } }
  const T = Math.max(1, Math.floor((beats - d) / 4)), en = [];
  for (let t = 0; t < T; t++) { let v = 0; for (let j = 0; j < 4; j++) v += eb[d + t * 4 + j] + 1.5 * lb[d + t * 4 + j]; en.push(v); }
  const so = [...en].sort((a, b) => a - b), p10 = so[Math.floor(T * .1)], p90 = so[Math.floor(T * .9)], nn = en.map(v => C((v - p10) / (p90 - p10 || 1)));
  const gl = nn.map((_, t) => { const w = nn.slice(Math.max(0, t - 1), t + 2).sort((a, b) => a - b); return w[w.length >> 1]; });
  const flat = (p90 - p10) < .25 * p90; // hardly any dynamics: treat as one continuous part
  let section = gl.map(v => flat ? 'drop' : v > .68 ? 'drop' : v > .4 ? 'verse' : 'calm');
  const runs = () => { const r = []; section.forEach((t, i) => { const z = r[r.length - 1]; z && z.t === t ? z.n++ : r.push({ t, i, n: 1 }); }); return r; };
  for (const r of runs()) if (r.n < 3 && r.i > 0) for (let i = 0; i < r.n; i++) section[r.i + i] = section[r.i - 1];
  for (const r of runs()) if (r.t !== 'drop') {
    const end = r.i + r.n;
    if (end >= T) { if (r.i > 0) section.fill('outro', r.i); }
    else if (section[end] === 'drop') section.fill('build', Math.max(r.i, end - Math.min(8, Math.ceil(r.n / 2))), end);
  }
  const parts = runs().map(r => ({ a: r.i * 4, e: (r.i + r.n) * 4, section: r.t }));
  const mx = p90 / 4 || 1;
  // Character measured from the sound. Mood cannot be measured this way and stays neutral.
  let hf = 0, tot = 0, prev = 0, hits = 0; for (let i = 0; i < A.length; i += 1) { const v = (A[i] + B[i]) / 2, h = v - prev; prev = v; hf += h * h; tot += v * v; }
  for (let i = 1; i < n - 1; i++) if (on[i] > mean * 2 && on[i] >= on[i - 1] && on[i] > on[i + 1]) hits++;
  const mid = (a, f = .5) => [...a].sort((x, y) => x - y)[Math.floor(a.length * f)], rms = Math.sqrt(tot / A.length), loud = C((20 * Math.log10(rms + 1e-6) + 24) / 16), bassy = C(mid(lo, .7) / (mid(al, .7) || 1) * 1.3), bright = C(Math.sqrt(hf / (tot || 1)) * (sr / 44100) * 4), density = C(hits / (n / fps) / 5);
  const r2 = x => Math.round(C(x) * 100) / 100, energy = .45 * loud + .3 * density + .25 * C((bpm - 70) / 90);
  const character = { energy: r2(energy), valence: .5, danceability: r2(.3 + .4 * bassy + .3 * density), acousticness: r2(1 - .7 * loud - .5 * bassy), hardness: r2(.5 * loud * bassy + .3 * bright + .25 * density), dynamics: r2((p90 - p10) / (p90 || 1)) };
  return { bpm, character, start: (ph + d * l) / fps, parts, envelope: { fps, al, max: Math.max(...eb) || 1 } };
}

const TK = (a, t, section) => ({ a: a * 4, e: (a + t) * 4, section });
/* Known songs: tempo and character. Energy, mood, groove and acoustic come from public song databases, hardness and contrast are set by ear. */
const known = (artist, title, bpm, energy, valence, danceability, acousticness, hardness, dynamics) => ({ artist, title, bpm, character: { energy, valence, danceability, acousticness, hardness, dynamics } });
const LIBRARY = [
  known('Kraftklub', 'Songs für Liam', 157, .97, .55, .52, .02, .75, .4), known('Kraftklub', 'Schüsse in die Luft', 143, .97, .77, .57, .02, .7, .4),
  known('Leoniden', 'L.O.V.E.', 150, .7, .64, .51, 0, .4, .55), known('Das Lumpenpack', 'Hauch mich mal an', 118, .64, .73, .52, .15, .3, .5),
];
const plain = t => String(t).toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
const lookUp = name => { const n = plain(name); return LIBRARY.find(s => n.includes(plain(s.artist)) && n.includes(plain(s.title))); };

const makeDemo = (name, bpm, groove, character, chords, ...t) => { let n = 0; const parts = t.map(([k, section]) => { const x = TK(n, k, section); n += k; return x; }); return { name, bpm, character, start: 0, groove, chords, parts, duration: n * 240 / bpm }; };
const DEMOS = {
  demo: makeDemo('Demo House', 124, 'house', { energy: .78, valence: .65, danceability: .88, acousticness: .03, hardness: .45, dynamics: .55 }, [[57, 60, 64], [53, 57, 60], [48, 55, 64], [55, 59, 62]], [4, 'calm'], [8, 'build'], [16, 'drop'], [8, 'calm'], [8, 'build'], [16, 'drop'], [6, 'outro']),
  demo2: makeDemo('Demo Ballad', 82, 'ballad', { energy: .25, valence: .2, danceability: .35, acousticness: .7, hardness: .1, dynamics: .5 }, [[60, 64, 67], [55, 59, 62], [57, 60, 64], [53, 57, 60]], [8, 'calm'], [4, 'build'], [8, 'drop'], [8, 'calm'], [4, 'build'], [12, 'drop'], [4, 'outro']),
  demo3: makeDemo('Demo Drum and Bass', 172, 'dnb', { energy: .95, valence: .3, danceability: .6, acousticness: .02, hardness: .85, dynamics: .6 }, [[50, 57, 65], [50, 57, 65], [58, 62, 65], [55, 62, 70]], [8, 'calm'], [8, 'build'], [32, 'drop'], [8, 'calm'], [8, 'build'], [32, 'drop'], [6, 'outro']),
};
const DEMO = DEMOS.demo;
const BASE = { calm: .3, verse: .5, build: .6, drop: 1, bridge: .4, outro: .3 };

class Player {
  constructor() { this.kind = 'demo'; this.plan = DEMO; this.duration = DEMO.duration; this.pos = 0; this.playing = false; this.sound = false; this.tap = { name: '', bpm: 120, origin: 0, section: 'calm', from: 0, idx: 0 }; this.ctx = null; }
  audio() { if (!this.ctx) this.ctx = new (root.AudioContext || root.webkitAudioContext)(); if (this.ctx.state === 'suspended') this.ctx.resume(); return this.ctx; }
  clock() { return this.soundOn ? this.ctx.currentTime - (this.ctx.outputLatency || this.ctx.baseLatency || 0) : performance.now() / 1000; }
  time() { let t = this.playing ? this.pos + this.clock() - this.t0 : this.pos; if (t >= this.duration) { this.seek(0); t = 0; } return Math.max(0, t); }
  _stopSound() { clearInterval(this.iv); if (this.src) { try { this.src.stop(); } catch (e) {} this.src = null; } if (this.out) { this.out.disconnect(); this.out = null; } this.soundOn = false; }
  play() {
    if (this.playing) return; this.playing = true;
    if (this.sound && !['tap', 'bridge'].includes(this.kind)) {
      const c = this.audio(); this.out = c.createGain(); this.out.gain.value = this.kind !== 'file' ? .55 : .9; this.out.connect(c.destination); this.soundOn = true;
      this.t0 = c.currentTime + .06; const start = this.t0;
      if (this.kind === 'file') { this.src = c.createBufferSource(); this.src.buffer = this.buffer; this.src.connect(this.out); this.src.start(start, this.pos); }
      else { const s16 = 60 / this.plan.bpm / 4; let n = Math.ceil(this.pos / s16 - 1e-6); const tick = () => { while (n * s16 - this.pos + start < c.currentTime + .35) { if (n * s16 < this.duration - .01) this.note(n, n * s16 - this.pos + start); n++; } }; tick(); this.iv = setInterval(tick, 90); }
    } else this.t0 = performance.now() / 1000;
  }
  pause() { if (!this.playing) return; const t = this.pos + this.clock() - this.t0; this.playing = false; this.pos = Math.max(0, t); this._stopSound(); }
  seek(t) { const l = this.playing; if (l) this.pause(); this.pos = C(t, 0, this.duration - .1); if (l) this.play(); }
  setSound(on) { const l = this.playing; if (l) this.pause(); this.sound = on; if (l) this.play(); }
  note(n, t) { // small synthesizer for the demo tracks
    const c = this.ctx, st = n % 16, beat = n / 4, part = this.plan.parts.find(x => beat < x.e); if (!part) return;
    const section = part.section, rest = part.e - beat, bar = Math.floor(beat / 4), g = (v, a, d) => { const x = c.createGain(); x.gain.setValueAtTime(0, t); x.gain.linearRampToValueAtTime(v, t + a); x.gain.exponentialRampToValueAtTime(.0008, t + d); x.connect(this.out); return x; };
    const osc = (shape, f, v, a, d, cut) => { const o = c.createOscillator(); o.type = shape; o.frequency.setValueAtTime(f, t); let z = g(v, a, d); if (cut) { const fi = c.createBiquadFilter(); fi.type = 'lowpass'; fi.frequency.value = cut; fi.connect(z); z = fi; } o.connect(z); o.start(t); o.stop(t + d + .02); return o; };
    const noise = (v, d, hp) => { if (!this.nb) { this.nb = c.createBuffer(1, c.sampleRate, c.sampleRate); const q = this.nb.getChannelData(0); for (let i = 0; i < q.length; i++) q[i] = Math.random() * 2 - 1; } const s = c.createBufferSource(); s.buffer = this.nb; const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp; s.connect(f); f.connect(g(v, .002, d)); s.start(t, 0, d + .02); };
    const P = this.plan, chords = P.chords[bar % 4], hz = m => 440 * 2 ** ((m - 69) / 12), kick = v => osc('sine', 140, v, .002, .28).frequency.exponentialRampToValueAtTime(44, t + .11), snare = v => noise(v, .17, 1600);
    if (P.groove === 'house') { if (section === 'drop' || (section === 'build' && rest > 1)) if (st % 4 === 0) kick(.9);
      if (section === 'drop') { if (st % 4 === 2) noise(.16, .07, 7000); if (st % 8 === 4) snare(.28); if (st % 4) osc('sawtooth', hz(chords[0] - 24), .3, .005, .13, 420); if ([0, 3, 6, 10, 13].includes(st)) chords.forEach(m => osc('sawtooth', hz(m + 12), .09, .005, .24, 3200)); } }
    if (P.groove === 'ballad' && section === 'drop') { if (st === 0 || st === 8 || st === 10) kick(.7); if (st === 4 || st === 12) snare(.26); if (st % 2 === 0) noise(.05, .05, 8000); if (st === 0) osc('triangle', hz(chords[0] - 24), .4, .01, 1.6, 500); if (st % 4 === 0) osc('triangle', hz(chords[(n >> 2) % 3] + 12), .13, .01, .7); }
    if (P.groove === 'dnb') { if (section === 'drop') { if (st === 0 || st === 10) kick(.95); if (st === 4 || st === 12) snare(.34); if (st % 2 === 0) noise(.09, .04, 8000); if ([0, 3, 6, 11, 14].includes(st)) osc('sawtooth', hz(chords[0] - 24 + (st === 11 ? 3 : 0)), .34, .01, .22, 300 + 60 * st); } else if (section === 'build' && rest > 1 && st % 8 === 0) kick(.6); }
    if (st === 0 && (section !== 'drop' || P.groove !== 'house')) chords.forEach(m => osc('triangle', hz(m), section === 'build' ? .13 : section === 'drop' ? .08 : .2, .25, 60 / P.bpm * 4.4, 1400));
    if (section === 'calm' && st % 4 === 2) osc('sine', hz(chords[(n >> 2) % 3] + 24), .08, .01, .5);
    if (section === 'build' && rest > 1 && rest <= 16) { const density = rest <= 5 ? 1 : rest <= 9 ? 2 : 4; if (st % density === 0) noise(.06 + .16 * (1 - rest / 16), .08, 1500); }
  }
  async loadFile(f) {
    const b = await this.audio().decodeAudioData(await f.arrayBuffer()); await new Promise(r => setTimeout(r, 30));
    if (b.duration < 8) throw new Error('Too short');
    const plan = analyze(Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i)), b.sampleRate);
    this.pause(); this.kind = 'file'; this.buffer = b; plan.name = f.name.replace(/\.[^.]+$/, '').slice(0, 80); this.plan = plan; this.duration = b.duration; this.pos = 0; this.sound = true;
  }
  /* Follows Music Assistant through the bridge of the Home Assistant add-on. */
  connect(onChange) {
    const open = () => { const ws = new WebSocket(new URL('ws', location.href).href.replace(/^http/, 'ws').split('#')[0]);
      this.ws = ws; ws.onmessage = e => { const m = JSON.parse(e.data); if (m.connected === undefined) { this.onDesk?.(m); return; } const old = this.remote; m.at = performance.now() / 1000; this.remote = m; if (!old || ['connected', 'playing', 'title', 'artist', 'locked', 'beatSource', 'one', 'library'].some(k => old[k] !== m[k]) || !old.character !== !m.character) onChange(); };
      ws.onclose = () => { this.remote = null; this.ws = null; this.onDesk?.({ closed: true }); onChange(); setTimeout(open, 2000); }; };
    open();
  }
  get remoteSong() { const m = this.remote; return m && m.title ? (m.artist ? m.artist + ' - ' : '') + m.title : ''; }
  /* New tempo without a jump: the running beat and part stay where they are */
  setTapTempo(bpm) { const T = this.tap, t = this.time(), beat = (t - T.origin) * T.bpm / 60; T.bpm = C(bpm, 40, 220); T.origin = t - beat * 60 / T.bpm; }
  switchTo(kind) { this.pause(); this.kind = kind; this.pos = 0; if (DEMOS[kind]) { this.plan = DEMOS[kind]; this.duration = this.plan.duration; } if (kind === 'bridge') this.duration = Infinity; if (kind === 'tap') { this.tap.origin = 0; this.tap.from = 0; this.duration = Infinity; } }
  get song() { return this.kind === 'bridge' ? this.remoteSong || 'Music Assistant' : this.kind === 'tap' ? this.tap.name || 'Live music' : this.plan.name; }
  /* Music state for the engine, offset in seconds */
  state(offset = 0) {
    if (this.kind === 'bridge') return follow(this.remote, this.remote ? performance.now() / 1000 - this.remote.at : 0);
    const t = this.time() + offset;
    if (this.kind === 'tap') { const T = this.tap, beat = (t - T.origin) * T.bpm / 60, inside = Math.max(0, beat - T.from); return { beat, bpm: T.bpm, level: BASE[T.section], bass: 0, section: T.section, nth: T.idx, beatsIn: inside, len: T.section === 'build' ? 32 : Infinity, next: '', nextIn: Infinity }; }
    const p = this.plan, beat = (t - p.start) * p.bpm / 60; let i = p.parts.findIndex(x => beat < x.e); if (i < 0) i = p.parts.length - 1;
    const x = p.parts[i], y = p.parts[i + 1]; let level = BASE[x.section];
    if (p.envelope) level = C((p.envelope.al[Math.max(0, Math.min(p.envelope.al.length - 1, Math.floor(t * p.envelope.fps)))] || 0) / p.envelope.max);
    return { beat, bpm: p.bpm, level, section: x.section, nth: p.parts.slice(0, i).filter(q => q.section === x.section).length, beatsIn: Math.max(0, beat - x.a), len: x.e - x.a, next: y ? y.section : '', nextIn: y ? x.e - beat : Infinity };
  }
}
/* Music Assistant state m, received dt seconds ago, continued until now. The add-on has already applied the light timing. */
function follow(m, dt) {
  if (!m || !m.playing || m.bpm === undefined || dt > 3) return { beat: Date.now() / 1000 % 86400, bpm: 60, level: 0, section: 'calm', nth: 0, beatsIn: 0, len: Infinity, next: '', nextIn: Infinity, idle: true };
  const d = dt * m.bpm / 60, end = Number.isFinite(m.nextIn); return { ...m, hits: Array.isArray(m.hits) ? m.hits.map(([t, ...x]) => [t - dt, ...x]) : null, pos: Number.isFinite(m.pos) ? m.pos + dt : null, beat: m.beat + d, beatsIn: Math.max(0, m.beatsIn + d), nextIn: end ? m.nextIn - d : Infinity, len: m.section === 'build' && end ? m.beatsIn + m.nextIn : Infinity };
}
/* Parts of a song as [[start in seconds, kind], ...], the first one at 0. Every edit returns a new list. */
const Parts = {
  // Neighbours of the same kind may stay, so a part can be split first and changed afterwards. joined() makes one of them at part i.
  tidy(l, end) { const out = []; for (const [at, kind] of [...l].sort((a, b) => a[0] - b[0])) { if (at >= end) continue; if (out.length && at - out.at(-1)[0] < .25) out.pop(); out.push([Math.max(0, at), kind]); } if (out.length) out[0] = [0, out[0][1]]; return out; },
  joined: (l, i) => l.filter((p, j) => !((j === i || j === i + 1) && j > 0 && l[j - 1][1] === p[1])),
  at: (l, t) => Math.max(0, l.findLastIndex(p => p[0] <= t)),
  setKind: (l, i, kind, end) => Parts.tidy(Parts.joined(l.map((p, j) => j === i ? [p[0], kind] : p), i), end),
  move: (l, i, by, end) => i < 1 ? l : Parts.tidy(l.map((p, j) => j === i ? [C(p[0] + by, l[i - 1][0] + 1, (l[i + 1]?.[0] ?? end) - 1), p[1]] : p), end),
  split(l, t, kind, end) { const n = Parts.tidy([...l.filter(p => Math.abs(p[0] - t) >= .25), [t, kind]], end); return Parts.joined(n, Parts.at(n, t)); }, // another kind from t until the part there ends
  cut: (l, t, end) => l.some(p => Math.abs(p[0] - t) < 1) || t > end - 1 ? l : Parts.tidy([...l, [t, l[Parts.at(l, t)][1]]], end), // two parts of the same kind
  drop: (l, i, end) => l.length < 2 ? l : Parts.tidy(l.filter((p, j) => j !== i && !(j === i + 1 && i > 0 && p[1] === l[i - 1][1])), end),
};
const api = { Parts, follow, LIBRARY, lookUp, Player, analyze, DEMO, DEMOS };
if (typeof module !== 'undefined') module.exports = api; else root.Music = api;
})(this);
