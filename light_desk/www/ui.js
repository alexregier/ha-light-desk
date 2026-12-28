/* User interface. Engine, music, stage and icons live in their own files. */
{
const $ = i => document.getElementById(i), KEY = 'lightdesk-1', { SCENES, MOVES, DIMMER, GOBOS, LABELS, THEMES, CHARACTER, PRESETS, CHANNELS, RIG, makeLook, clamp } = LightEngine;
const COLOR_NAMES = { single: 'One color', split: 'Spots / wash', alternate: 'Alternate', bar: 'Swap', gradient: 'Gradient', blend: 'Moving gradient', chase: 'Running color', beat: 'Beat flash', rainbow: 'Rainbow' }, COLOR_MODES = Object.keys(COLOR_NAMES), PARTS = { calm: ['Calm', '#356d78'], build: ['Build', '#a5652a'], drop: ['Peak', '#c63a28'], outro: ['Outro', '#5d5560'] };
const clone = x => JSON.parse(JSON.stringify(x)), pl = new Music.Player(), en = new LightEngine.Engine(), esc = t => String(t).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const { sanitizeScene, FIELDS, noOverrides, defaults } = DeskState;
// Settings: in this browser, or in the add-on for all devices. Then only the view stays here.
let mem = {}; try { mem = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
let { scenes, rig, songs, taste, overrides, area, limits, intensity, offset, ownColors, strobeOk, latch, auto } = defaults(window.BRIDGE ? {} : mem);
let active = -1, held = -1, preview = false, slot = 0, undo = [], flash = { blinder: 0, strobe: 0, blackout: 0 }; // active = latched preset, held = preset while a pad is pressed
const bu = new Stage($('cv'), rig, Array.isArray(mem.view) && mem.view.length === 2 && mem.view.every(Number.isFinite) ? mem.view : null);
let changed = true, saveTimer; const save = () => { changed = true; clearTimeout(saveTimer); saveTimer = setTimeout(store, 200); };
const store = () => { clearTimeout(saveTimer); try { localStorage.setItem(KEY, JSON.stringify({ v: 1, view: bu.view, ...(window.BRIDGE ? {} : Object.fromEntries(Object.keys(SHARED).filter(k => !DeskState.TEMPORARY.includes(k)).map(k => [k, SHARED[k][0]()]))) })); } catch (e) {} }; addEventListener('pagehide', store);
// Rebuilding a panel must not interrupt someone who is typing or dragging in it
let pointer = false; const waiting = new Map(), busy = () => pointer || $('main').contains(document.activeElement) && /^(text|number|textarea)$/.test(document.activeElement.type || ''), later = (key, f) => { if (busy()) waiting.set(key, f); else f(); }, runWaiting = () => { if (waiting.size && !busy()) { const l = [...waiting.values()]; waiting.clear(); l.forEach(f => f()); } };
addEventListener('pointerdown', () => pointer = true, true); for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => setTimeout(() => { pointer = false; }), true);
const keepFocus = (box, f) => { const q = 'button,input,select', i = [...box.querySelectorAll(q)].indexOf(document.activeElement); f(); if (i >= 0) box.querySelectorAll(q)[i]?.focus({ preventScroll: true }); };
const press = (b, v) => b.setAttribute('aria-pressed', !!v);
document.querySelectorAll('[data-ic]').forEach(e => e.outerHTML = icon(e.dataset.ic));
const UNITS = { of: ' ms' }, fader = (id, v) => { const e = $(id); if (v !== undefined) e.value = v; e.style.setProperty('--v', (e.value - e.min) / (e.max - e.min) * 100 + '%'); e.parentElement.querySelector('output').textContent = Math.round(e.value) + (UNITS[id] || '%'); };
document.addEventListener('input', e => { if (e.target.type === 'range' && e.target.id) fader(e.target.id); }, true);
let group = 'both';

// Tiles with live icons: dots and bars show the effect in time with the music
const liveIcons = [], POS = [-1, -.33, .33, 1], svg = (vb, s) => `<svg viewBox="${vb}" aria-hidden="true">${s}</svg>`;
const dotsOf = v => ({ circle: [-1, 1], eight: [-1, 1], cross: [-1, 1], mirror: [-1, 1], random: [-1, 1], steps: [-1, 1], sweep: [0] })[v] || POS; // every dot has its own line, fewer dots where lines would overlap
const trace = v => v === 'random' ? '' : dotsOf(v).map(s => '<path fill="none" stroke="currentColor" stroke-width=".05" opacity=".4" d="M' + Array.from({ length: 193 }, (_, i) => MOVES[v](s, i / 8).map((x, j) => (j ? x * .75 : x * 1.6).toFixed(3)).join(' ')).join('L') + '"/>').join('');
const ICON_COLORS = [[255, 95, 138], [56, 198, 220]], iconColor = (v, i, beat) => `rgb(${LightEngine.colorAt(v, { i, n: 4, k: i % 3 ? i - 1 : i / 3, m: 2, wash: i % 3 ? 1 : 0, stepped: !(i % 3), b: beat }, ICON_COLORS).map(Math.round)})`; // spot, wash, wash, spot
const thumbnail = (kind, v) => kind === 'movement' ? svg('-1.9 -1 3.8 2', trace(v) + dotsOf(v).map(() => '<circle r=".15" fill="currentColor"/>').join('')) : kind === 'dimmer' ? svg('0 0 40 24', POS.map((_, i) => `<rect x="${4 + i * 8.5}" y="3" width="6.5" height="18" fill="none" stroke="currentColor" stroke-width=".7" opacity=".5"/><rect class="b" x="${4 + i * 8.5}" y="3" width="6.5" height="18" fill="currentColor"/>`).join(''))
  : kind === 'gobo' ? `<canvas data-gobo="${v}"></canvas>` : kind === 'color' ? svg('0 0 40 24', [0, 1, 2, 3].map(i => i % 3 ? `<rect class="c" x="${2 + i * 9.5}" y="8" width="7.5" height="7.5" fill="${iconColor(v, i, 0)}"/>` : `<circle class="c" cx="${6 + i * 9.5}" cy="12" r="4" fill="${iconColor(v, i, 0)}"/>`).join('')) : kind === 'tempo' ? svg('0 0 40 24', Array.from({ length: { .25: 1, .5: 2, 1: 4, 2: 8 }[v] }, (_, i, n = { .25: 1, .5: 2, 1: 4, 2: 8 }[v]) => `<rect x="${3 + i * 34 / n}" y="5" width="2.4" height="14" fill="currentColor"/>`).join('')) : kind === 'twoTone' ? svg('0 0 40 24', `<path d="M20 2a10 10 0 0 0 0 20z" fill="#ff5f8a"/><path d="M20 2a10 10 0 0 1 0 20z" fill="${v ? '#38c6dc' : '#ff5f8a'}"/>`) : '';
const gobos = w => w.querySelectorAll('canvas[data-gobo]').forEach(c => { c.width = c.height = 84; const g = c.getContext('2d'); g.translate(42, 42); Stage.prototype.pattern.call({ g }, c.dataset.gobo, 38, '244,243,241', '244,243,241', 1); });
const SPEEDS = { .25: 'Quarter', .5: 'Half', 1: 'Normal', 2: 'Double' }, VALUES = { movement: Object.keys(MOVES), dimmer: Object.keys(DIMMER), gobo: GOBOS, tempo: [.25, .5, 1, 2], color: COLOR_MODES, twoTone: ['', '1'] }, nameOf = (a, v) => a === 'tempo' ? SPEEDS[v] : a === 'twoTone' ? (v ? 'Two-tone' : 'One color') : a === 'color' ? COLOR_NAMES[v] : LABELS[v];
function tiles(el, kind, value, apply, withAuto) {
  for (let i = liveIcons.length; i--;) if (!liveIcons[i].el.isConnected || el.contains(liveIcons[i].el)) liveIcons.splice(i, 1);
  el.classList.toggle('five', kind === 'tempo' && !!withAuto);
  el.innerHTML = (withAuto ? `<button data-v="" data-auto="1" aria-pressed="${!value}">${icon('auto')}<span>Auto</span></button>` : '') + VALUES[kind].map(v => `<button data-v="${v}" aria-pressed="${String(v) === String(value ?? '')}">${thumbnail(kind, v)}<span>${nameOf(kind, v)}</span></button>`).join('');
  gobos(el); if (kind === 'movement' || kind === 'dimmer' || kind === 'color') el.querySelectorAll('button:not([data-auto])').forEach(b => liveIcons.push({ el: b, kind, v: b.dataset.v, t: [...b.querySelectorAll(kind === 'movement' ? 'circle' : kind === 'color' ? '.c' : '.b')] }));
  el.onclick = e => { const b = e.target.closest('button'); if (!b) return; for (const x of el.children) press(x, x === b); apply(kind === 'tempo' && b.dataset.v ? +b.dataset.v : kind === 'twoTone' ? !!b.dataset.v : b.dataset.v); };
}
const animateIcons = beat => { const shown = new Map(); for (const l of liveIcons) { const box = l.el.parentElement; if (!shown.has(box)) shown.set(box, !!box?.offsetParent); if (!shown.get(box)) continue; l.t.forEach((e, i) => { if (l.kind === 'movement') { const [x, y] = MOVES[l.v](dotsOf(l.v)[i], beat); e.setAttribute('cx', (x * 1.6).toFixed(3)); e.setAttribute('cy', (y * .75).toFixed(3)); } else if (l.kind === 'color') e.setAttribute('fill', iconColor(l.v, i, beat)); else e.setAttribute('opacity', DIMMER[l.v](i, 4, beat).toFixed(2)); }); } };
const tabs = (el, list, current, f) => { const m = a => { for (const b of $(el).children) press(b, b.dataset.v === a); }; $(el).innerHTML = list.map(([v, n, i]) => `<button data-v="${v}">${icon(i)}<span>${n}</span></button>`).join(''); $(el).onclick = e => { const b = e.target.closest('button'); if (b && !b.disabled) { m(b.dataset.v); f(b.dataset.v); } }; m(current); return m; };

// Screens
const SCREENS = [['live', 'Live'], ['effects', 'Effects'], ['song', 'Song'], ['scenes', 'Presets'], ['fixtures', 'Setup']]; let screen = '';
$('nav').innerHTML = SCREENS.map(([k, n]) => `<a href="#${k}" data-s="${k}">${icon(k)}${n}</a>`).join('');
const showScreen = () => { const h = location.hash.slice(1), s = SCREENS.some(x => x[0] === h) ? h : screen || 'live'; if (s === screen) return; screen = s; $('main').dataset.s = s; document.querySelectorAll('[data-screen]').forEach(e => e.hidden = e.dataset.screen !== s); for (const a of $('nav').children) a.dataset.s === s ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); $('main').scrollTop = 0; if (s !== 'scenes') setPreview(false); setPulse(false); if (s !== 'live' && caught) { catching(null); saveNote(''); } if (s === 'fixtures') renderBackup(); fitStage(); };
addEventListener('hashchange', showScreen);
// Small stage where the settings matter more than the picture. The button overrules that until the page is closed.
const sizes = {}; let setupTab = 'patch'; const sizeKey = () => screen === 'fixtures' && setupTab !== 'aim' && !pulse ? 'setup' : 'show', isCompact = () => sizes[sizeKey()] ?? sizeKey() === 'setup';
function fitStage() { const v = isCompact(); $('stageWrap').classList.toggle('compact', v); $('compact').innerHTML = icon(v ? 'expand' : 'compact'); } const setPulse = v => { pulse = v; press($('pulseBtn'), v); fitStage(); }; $('pulseBtn').onclick = () => setPulse(!pulse);
$('compact').onclick = () => { sizes[sizeKey()] = !isCompact(); fitStage(); };
// Look around: drag the stage, or pick a view
const showView = () => { for (const b of $('views').children) press(b, Stage.VIEWS[b.dataset.v].every((x, i) => Math.abs(x - bu.view[i]) < 1)); }, turn = (a, e) => { bu.setView(a, e); showView(); };
$('views').innerHTML = [['front', 'Front'], ['angle', '3D'], ['top', 'Top']].map(([v, n]) => `<button data-v="${v}">${n}</button>`).join(''); showView(); $('views').onclick = e => { const b = e.target.closest('button'); if (b) { turn(...Stage.VIEWS[b.dataset.v]); save(); } };
let look3d = null; $('cv').addEventListener('pointerdown', e => { try { $('cv').setPointerCapture(e.pointerId); } catch (x) {} look3d = { x: e.clientX, y: e.clientY, v: bu.view }; });
$('cv').addEventListener('pointermove', e => { if (look3d) turn(look3d.v[0] - (e.clientX - look3d.x) * .35, look3d.v[1] + (e.clientY - look3d.y) * .35); }); for (const t of ['pointerup', 'pointercancel']) $('cv').addEventListener(t, () => { if (look3d) { look3d = null; save(); } });
$('cv').addEventListener('keydown', e => { const d = { ArrowLeft: [5, 0], ArrowRight: [-5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key]; if (d) { e.preventDefault(); turn(bu.view[0] + d[0], bu.view[1] + d[1]); save(); } });

// Pads
const pads = $('pads'); pads.innerHTML = scenes.map((_, i) => `<button id="pad${i}"></button>`).join(''); $('scenePick').innerHTML = scenes.map((_, i) => `<button data-i="${i}"></button>`).join('');
const renderPads = () => scenes.forEach((s, i) => { for (const b of [$('pad' + i), $('scenePick').children[i]]) { b.textContent = s.name; b.style.setProperty('--f', s.colors[0]); b.style.setProperty('--g', s.colors[1]); } const on = active === i || held === i; $('pad' + i).classList.toggle('on', on); press($('pad' + i), on); press($('scenePick').children[i], i === slot); });
const setActive = i => { active = i; if (i >= 0) stopPreview(); renderPads(); }, setHeld = i => { held = i; if (i >= 0) stopPreview(); renderPads(); }, stopPreview = () => { preview = false; press($('preview'), false); };
// Save look: keep what the autopilot shows right now on a pad
let caught = null, noteTimer; const saveNote = (t, u) => { $('saveNote').hidden = !t; $('saveNote').firstElementChild.textContent = t; $('saveUndo').hidden = !u; clearTimeout(noteTimer); if (t && !caught) noteTimer = setTimeout(() => saveNote(''), 8000); };
const catching = v => { caught = v; press($('saveLook'), !!v); $('pads').classList.toggle('choose', !!v); };
$('saveLook').onclick = () => { if (caught) { catching(null); saveNote(''); return; } const l = en.info.look; if (en.info.source !== 'auto' || !l) { saveNote(auto ? 'Release the preset first, then save the automatic look.' : 'Turn on Auto first, then save its look.'); return; }
  catching(clone(l)); saveNote('Tap the pad to replace with this look.'); };
const keepLook = i => { const old = scenes[i].name; lastEdit = ''; pushUndo('save', i); scenes[i] = DeskState.lookToScene(caught, `${caught.palette || ''} ${LABELS[caught.dimmer === 'off' ? caught.beamMovement : caught.movement]}`.trim(), i); catching(null); lastEdit = ''; saveNote(`Saved as "${scenes[i].name}", replaces "${old}".`, true); renderScene(); save(); };
$('saveUndo').onclick = () => { undoStep(); saveNote(''); };
const padDown = i => caught ? keepLook(i) : latch ? setActive(active === i ? -1 : i) : setHeld(i), padUp = i => { if (held === i) setHeld(-1); };
const holdable = (b, on, off) => { b.addEventListener('pointerdown', e => { if (e.button || b.disabled) return; try { b.setPointerCapture(e.pointerId); } catch (x) {} on(); }); for (const t of ['pointerup', 'pointercancel']) b.addEventListener(t, off); b.addEventListener('contextmenu', e => e.preventDefault());
  b.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); on(); } }); b.addEventListener('keyup', e => { if (e.key === 'Enter' || e.key === ' ') off(); }); b.addEventListener('blur', off); };
scenes.forEach((_, i) => holdable($('pad' + i), () => padDown(i), () => padUp(i)));
const fb = {}; document.querySelectorAll('#flash [data-f]').forEach(b => { const f = b.dataset.f; fb[f] = v => { if (v && b.disabled) return; flash[f] = v; b.classList.toggle('on', !!v); }; holdable(b, () => fb[f](1), () => fb[f](0)); });
const setLatch = v => { latch = v; press($('latch'), v); $('padHint').textContent = v ? 'Tap a pad to take over, tap again to return.' : 'Hold a pad to take over, let go to return.'; if (!v) setActive(-1); };
$('latch').onclick = () => { setLatch(!latch); save(); };
const setAuto = v => { auto = v; press($('autoBtn'), v); }; $('autoBtn').onclick = () => setAuto(!auto);
const setBlackout = v => { flash.blackout = v ? 1 : 0; press($('blackout'), v); }; $('blackout').onclick = () => setBlackout(!flash.blackout);
const setStrobe = v => { strobeOk = v; press($('strobeBtn'), v); document.querySelector('[data-f=strobe]').hidden = !v; if (!v) fb.strobe(0); }; $('strobeBtn').onclick = () => { setStrobe(!strobeOk); save(); };
// One button next to the status that leads back to the automatic show, on every screen
const NOTICE = { dark: ['blackout', 'Lights on', () => setBlackout(false)], off: ['auto', 'Turn on Auto', () => setAuto(true)], preset: ['scenes', 'Release preset', () => setActive(-1)], effects: ['auto', 'Back to auto', () => clearOverrides()] }; let notice = '';
const renderNotice = () => { const n = flash.blackout ? 'dark' : active >= 0 ? 'preset' : !auto ? 'off' : hasOverrides() ? 'effects' : ''; if (n === notice) return; notice = n; $('notice').hidden = !n; if (n) $('notice').innerHTML = icon(NOTICE[n][0]) + NOTICE[n][1]; }; $('notice').onclick = () => { NOTICE[notice]?.[2](); renderNotice(); };
$('st').oninput = e => { intensity = +e.target.value; save(); }; $('of').oninput = e => { offset = +e.target.value; save(); };
for (const g of ['spot', 'beam']) $('g' + g).oninput = e => { limits[g] = e.target.value / 100; save(); };

// Music
/* Parts of the current song: from the add-on, or from the plan of a demo or file. known: up to where they are known, in seconds */
let songMap = null; const mapNow = () => { if (pl.kind === 'tap') return null; if (pl.kind !== 'bridge') { const p = pl.plan; return { duration: pl.duration, parts: p.parts.map((x, i) => [i ? x.a * 60 / p.bpm + p.start : 0, x.section]), pos: pl.time(), known: pl.duration, mine: !!p.found }; }
  const m = songMap, r = pl.remote; if (!m || !r || r.title !== m.title || r.artist !== m.artist || !m.parts.length) return null; const pos = Number.isFinite(r.pos) ? clamp(r.pos + performance.now() / 1000 - r.at, 0, m.duration) : null; return { ...m, pos: r.playing ? pos : null, known: m.complete ? m.duration : Math.max(m.parts.at(-1)[0] + 1, pos ?? 0) }; };
const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const mapBars = m => m.parts.map(([a, k], i) => { const e = Math.min(m.parts[i + 1]?.[0] ?? m.known, m.known); return `<span style="width:${(e - a) / m.duration * 100}%;background:${PARTS[k][1]}">${PARTS[k][0]}</span>`; }).join('') + (m.known < m.duration ? `<span class="unknown" style="width:${(1 - m.known / m.duration) * 100}%">Not heard yet</span>` : '') + '<i></i>';
let mapDrawn = 0; const renderTimeline = () => { const m = mapNow(), l = $('timeline'); l.hidden = !m; l.classList.toggle('fixed', pl.kind === 'bridge'); if (m) l.innerHTML = mapBars(m); mapDrawn = m?.known ?? 0; renderParts(); };
const renderTransport = () => { $('play').innerHTML = icon(pl.playing ? 'pause' : 'play'); $('play').ariaLabel = pl.playing ? 'Pause' : 'Play'; press($('sound'), pl.sound); $('sound').innerHTML = icon(pl.sound ? 'sound' : 'mute'); $('sound').ariaLabel = pl.sound ? 'Mute' : 'Unmute'; $('sound').hidden = ['tap', 'bridge'].includes(pl.kind); $('play').hidden = pl.kind === 'bridge'; $('tapbox').hidden = pl.kind !== 'tap'; $('filebox').hidden = pl.kind !== 'file'; $('power').hidden = !window.BRIDGE; $('mabox').hidden = pl.kind !== 'bridge'; };
$('play').onclick = () => { pl.playing ? pl.pause() : pl.play(); renderTransport(); };
$('sound').onclick = () => { pl.setSound(!pl.sound); renderTransport(); };
let taps = []; $('source').onchange = e => { const v = e.target.value; if (v === 'file') { e.target.value = pl.kind; $('file').click(); return; } pl.switchTo(v); taps = []; pl.play(); renderTransport(); renderTimeline(); refreshSong(); save(); if (v === 'tap' || v === 'bridge') location.hash = 'live'; };
let message = '';
$('fileBtn').onclick = () => $('file').click();
$('file').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; message = 'Analyzing ' + f.name; try { await pl.loadFile(f); $('source').value = 'file'; pl.play(); message = ''; } catch (x) { message = x.message === 'Too short' ? 'This file is too short, it needs at least 8 seconds.' : 'Could not read this file. Please try MP3 or WAV.'; setTimeout(() => message = '', 6000); } renderTransport(); renderTimeline(); refreshSong(); };
const L = $('timeline'), seekTo = e => { const r = L.getBoundingClientRect(); if (pl.kind !== 'bridge') pl.seek(clamp((e.clientX - r.left) / r.width) * pl.duration); }; L.addEventListener('pointerdown', seekTo);
L.addEventListener('keydown', e => { const d = { ArrowRight: 5, ArrowLeft: -5 }[e.key]; if (d) { e.preventDefault(); pl.seek(pl.time() + d); } });
const tap = () => { if (!pl.playing) { pl.play(); renderTransport(); } const t = pl.time(), T = pl.tap; if (taps.length && t - taps[taps.length - 1] > 2) taps = []; taps.push(t); if (taps.length > 12) taps.shift(); const n = taps.length;
  if (n > 2) { const prev = (t - T.origin) * T.bpm / 60 - T.from, m = (n - 1) / 2, mt = taps.reduce((a, b) => a + b) / n; let z = 0, q = 0; taps.forEach((x, i) => { z += (i - m) * (x - mt); q += (i - m) ** 2; }); const per = z / q; T.bpm = clamp(60 / per, 40, 220); T.origin = mt - m * 60 / T.bpm; T.from = (t - T.origin) * T.bpm / 60 - Math.max(0, prev); $('tapBtn').textContent = 'Tap: ' + T.bpm.toFixed(1) + ' BPM'; } };
$('tapBtn').addEventListener('pointerdown', tap); $('tapBtn').addEventListener('click', e => { if (!e.detail) tap(); });
$('parts').innerHTML = Object.entries(PARTS).map(([k, t]) => `<button data-t="${k}" aria-pressed="${k === 'calm'}">${t[0]}</button>`).join('');
$('parts').onclick = e => { const k = e.target.dataset.t; if (!k) return; const T = pl.tap; T.section = k; T.idx++; T.from = Math.round((pl.time() - T.origin) * T.bpm / 60); for (const b of $('parts').children) press(b, b.dataset.t === k); };


// Settings of an effect as sliders. null means: as the effect was designed
const SETTING = { size: ['Movement size', 'size', 150], spread: ['Distance between fixtures', 'both', 150], offset: ['Wave across fixtures', 'random', 100], depth: ['Dimmer depth', 'dimmer', 100], dimmerOffset: ['Wave across fixtures', 'random', 100] };
function sliders(el, kind, effect, get, set, word) {
  const list = LightEngine.SETTINGS[kind][effect || ''] || ['depth'], normal = f => /ffset/.test(f) ? (LightEngine.OFFSET[effect] || 0) * 100 : 100;
  el.innerHTML = list.map(f => `<label class="fader"><input type="range" id="${el.id}-${f}" min="0" max="${SETTING[f][2]}"><span>${icon(SETTING[f][1])}${SETTING[f][0]}<output></output></span></label>`).join('') + (list.length ? `<button class="mini" data-r>${icon('reset')}Reset sliders</button>` : '');
  const show = f => { const v = get(f); fader(`${el.id}-${f}`, v == null ? normal(f) : v * 100); if (v == null) $(`${el.id}-${f}`).parentElement.querySelector('output').textContent = word; }, button = () => { const b = el.querySelector('[data-r]'); if (b) b.disabled = list.every(f => get(f) == null); };
  for (const f of list) { show(f); $(`${el.id}-${f}`).oninput = e => { set(f, e.target.value / 100); button(); }; } button();
  if (list.length) el.querySelector('[data-r]').onclick = () => { list.forEach(f => set(f, null)); list.forEach(show); button(); };
}
const block = (id, t) => `<div class="muted">${t}</div><div class="ka" id="${id}"></div>`;

const themeButtons = () => THEMES.map(t => `<button data-t="${t[0]}"><b style="background:linear-gradient(90deg,${t[1]} 45%,${t[2]} 45% 80%,${t[3]} 80%)"></b>${t[0]}</button>`).join('');
// Effects: overrides on top of the autopilot
let effectTab = 'color';
const HELP = { color: 'How the two colors are spread over the fixtures. Washes blend smoothly, spots have a color wheel and switch between its colors.', movement: 'Where the fixtures move.', dimmer: 'How the fixtures brighten and dim with the beat.', gobo: 'Pattern of the spots.', tempo: 'Everything stays on the beat. Double dimmer speed falls back to normal when a fast song would make it flash too quickly.' };
const renderEffects = () => {
  const f = effectTab === 'area', spotOnly = effectTab === 'gobo', speed = effectTab === 'tempo'; $('effectPanel').hidden = f; $('areaPanel').hidden = !f; $('fgr').hidden = spotOnly || effectTab === 'color'; if (f) return;
  $('effectTitle').innerHTML = icon(effectTab) + { movement: 'Movement', dimmer: 'Dimmer', gobo: 'Gobo', tempo: 'Speed', color: 'Color' }[effectTab]; $('effectHelp').textContent = HELP[effectTab] + ' Your choice replaces the autopilot, presets stay untouched.';
  const g = spotOnly ? ['spot'] : gr(), same = k => g.every(x => overrides[x][k] === overrides[g[0]][k]) ? overrides[g[0]][k] : ' ', set = (k, v) => { for (const x of g) if (v == null || v === '') delete overrides[x][k]; else overrides[x][k] = v; renderOverrides(); }, extra = $('effectExtra'), differ = () => $('effectDiffer').hidden = !(speed ? ['speed', 'dimmerSpeed'] : [effectTab]).some(k => same(k) === ' '); extra.innerHTML = ''; differ(); $('effectSub').hidden = !speed;
  if (speed) { tiles($('effectTiles'), 'tempo', same('speed'), v => { set('speed', v); differ(); }, true); extra.innerHTML = block('dimmerSpeed', 'Dimmer') + block('colorSpeed', 'Color, for all fixtures'); tiles($('dimmerSpeed'), 'tempo', same('dimmerSpeed'), v => { set('dimmerSpeed', v); differ(); }, true); tiles($('colorSpeed'), 'tempo', overrides.colorSpeed, v => { overrides.colorSpeed = v || null; renderOverrides(); }, true); return; }
  if (effectTab === 'color') { $('effectDiffer').hidden = true; tiles($('effectTiles'), 'color', overrides.color, v => { overrides.color = v || null; renderOverrides(); }, true);
    extra.innerHTML = `<div class="muted">Colors for every song</div><div class="themes" id="liveThemes"><button data-v="">${icon('auto')}From the song</button>${themeButtons()}</div><div class="row"><button id="liveOwn">${icon('edit')}My colors</button><label class="row"><input type="color" id="own0" value="${ownColors[0]}" aria-label="My color 1">1</label><label class="row"><input type="color" id="own1" value="${ownColors[1]}" aria-label="My color 2">2</label></div>`;
    const mark = () => { for (const b of $('liveThemes').children) press(b, (b.dataset.v ?? b.dataset.t) === overrides.palette); press($('liveOwn'), overrides.palette === 'My colors'); renderOverrides(); }, own = () => { overrides.colors = [...ownColors]; overrides.palette = 'My colors'; mark(); };
    $('liveThemes').onclick = e => { const b = e.target.closest('button'); if (!b) return; const t = THEMES.find(t => t[0] === b.dataset.t); overrides.colors = t ? [t[1], t[2]] : null; overrides.palette = t ? t[0] : ''; mark(); }; $('liveOwn').onclick = own; for (const i of [0, 1]) $('own' + i).oninput = e => { ownColors[i] = e.target.value; own(); save(); }; mark(); return; }
  const settings = () => { if (effectTab === 'gobo') return; const v = same(effectTab); sliders(extra, effectTab, v === ' ' ? '' : v, k => overrides[g[0]][k], set, 'Auto'); };
  tiles($('effectTiles'), effectTab, same(effectTab), v => { set(effectTab, v); settings(); differ(); }, true); settings();
};
const hasOverrides = () => !!(overrides.colorSpeed || overrides.color || overrides.colors || [overrides.spot, overrides.beam].some(u => Object.values(u).some(v => v != null && v !== ''))), renderOverrides = () => { $('nav').children[1].classList.toggle('override', hasOverrides()); };
const clearOverrides = () => { overrides = noOverrides(); renderEffects(); renderOverrides(); };

// Scene editor
let sceneTab = 'color', presetGroup = 'spot', lastEdit = ''; const pushUndo = (id, ...slots) => { if (id !== lastEdit || !undo.length) undo.push(slots.map(i => [i, clone(scenes[i])])); lastEdit = id; if (undo.length > 40) undo.shift(); }; // only the edited presets, others may change them meanwhile
const undoStep = () => { for (const [i, s] of undo.pop() || []) scenes[i] = s; lastEdit = ''; renderScene(); save(); };
const setPreview = v => { preview = v; press($('preview'), v); renderPads(); }; // only on this screen, a running preset stays on
const setSceneValue = (keys, v, quiet) => { pushUndo(keys + '#' + slot, slot); const s = scenes[slot]; for (const k of [].concat(keys)) if (k === 'f0' || k === 'f1') s.colors[+k[1]] = v; else if (k.startsWith('fx.')) { const q = k.split('.'); if (q[2]) s.fx[q[1]][q[2]] = v; else s.fx[q[1]] = v; } else s[k] = v; if (!quiet) setPreview(true); else renderPads(); wheelInfo(); $('undo').disabled = false; save(); };
const renderScene = () => { const s = scenes[slot], e = $('sceneEdit'), k = (id, kind, field) => tiles($(id), kind, kind === 'twoTone' ? (s[field] ? '1' : '') : s[field], v => setSceneValue(field, v)); $('undo').disabled = !undo.length; renderPads();
  if (sceneTab === 'color') { e.innerHTML = `<label class="muted">Name<input type="text" id="ename" class="field" maxlength="22" value="${esc(s.name)}"></label><div class="row"><label class="row"><input type="color" id="ea" value="${s.colors[0]}">Color 1</label><label class="row"><input type="color" id="eb" value="${s.colors[1]}">Color 2</label></div><p class="muted" id="wheelInfo"></p>` + block('kf', 'Color effect, circles are spots') + `<label class="fader"><input type="range" id="ebrightness" min="5" max="100"><span>${icon('dimmer')}Brightness<output></output></span></label>`; fader('ebrightness', s.brightness * 100); $('ebrightness').oninput = y => setSceneValue('brightness', y.target.value / 100); $('ename').oninput = x => setSceneValue('name', x.target.value.trim() || SCENES[slot].name, true); $('ea').oninput = x => setSceneValue('f0', x.target.value); $('eb').oninput = x => setSceneValue('f1', x.target.value); k('kf', 'color', 'color'); wheelInfo(); }
  const two = sceneTab === 'movement' || sceneTab === 'dimmer' || sceneTab === 'more', g = presetGroup === 'both' ? ['spot', 'beam'] : [presetGroup]; $('sgr').hidden = !two;
  const equal = (list, id, show) => { const same = list.every(v => v === list[0]); $(id).hidden = same; return same ? list[0] : show; }, differ = id => `<p class="muted" id="${id}" hidden>Spots and wash differ here. A choice applies to both.</p>`;
  if (sceneTab === 'movement' || sceneTab === 'dimmer') { const fields = g.map(x => ({ movement: { spot: 'movement', beam: 'beamMovement' }, dimmer: { spot: 'dimmer', beam: 'beam' } })[sceneTab][x]); e.innerHTML = '<div class="ka" id="k1"></div>' + differ('kd') + '<div id="k1s" class="settings"></div>';
    const show = () => sliders($('k1s'), sceneTab, equal(fields.map(f => s[f]), 'kd', ''), f => s.fx[g[0]][f], (f, v) => setSceneValue(g.map(x => `fx.${x}.${f}`), v), 'Default'); tiles($('k1'), sceneTab, equal(fields.map(f => s[f]), 'kd', ' '), v => { setSceneValue(fields, v); show(); }); show(); }
  if (sceneTab === 'gobo') { e.innerHTML = block('k3', 'Pattern of the spots') + block('k4', 'Colors in the beam'); k('k3', 'gobo', 'gobo'); k('k4', 'twoTone', 'twoTone'); }
  if (sceneTab === 'more') { e.innerHTML = block('k1', 'Movement') + differ('d1') + block('k2', 'Dimmer') + differ('d2') + block('k5', 'Color, for all fixtures'); [['k1', 'speed', 'd1'], ['k2', 'dimmerSpeed', 'd2']].forEach(([id, f, d]) => { const now = () => equal(g.map(x => s.fx[x][f]), d, ' '); tiles($(id), 'tempo', now(), v => { setSceneValue(g.map(x => `fx.${x}.${f}`), v); now(); }); }); tiles($('k5'), 'tempo', s.fx.colorSpeed, v => setSceneValue('fx.colorSpeed', v)); } };
const wheelInfo = () => { if (!$('wheelInfo')) return; const p = rig.profiles.find(p => p.role === 'spot' && p.colorwheel.length && LightEngine.has(p, 'colorwheel')), n = i => p.colorwheel[LightEngine.nearestColor(p, LightEngine.rgb(scenes[slot].colors[i]))].name; $('wheelInfo').textContent = p ? `On the spots' color wheel: ${n(0)} for color 1, ${n(1)} for color 2.` : ''; };
$('scenePick').onclick = e => { const b = e.target.closest('button'); if (b) { slot = +b.dataset.i; lastEdit = ''; renderScene(); setPreview(true); } };
$('preview').onclick = () => setPreview(!preview); $('undo').onclick = undoStep;
$('reset').onclick = () => { lastEdit = ''; pushUndo('reset', slot); scenes[slot] = sanitizeScene(null, slot); lastEdit = ''; renderScene(); save(); };

// Backup
const showLimits = () => { for (const g of ['spot', 'beam']) fader('g' + g, limits[g] * 100); };
const renderBackup = () => $('json').value = JSON.stringify({ v: 1, scenes, songs, taste, rig, area, limits });
$('copy').onclick = async () => { try { await navigator.clipboard.writeText($('json').value); $('jm').textContent = 'Copied'; } catch (e) { $('json').select(); $('jm').textContent = 'Text is selected, please copy it yourself'; } };
$('load').onclick = () => { try { let d = JSON.parse($('json').value); if (Array.isArray(d)) d = { scenes: d }; else if (d.profiles) d = { rig: d }; const fresh = d.rig && FIELDS.rig(d.rig), list = Array.isArray(d.scenes) && d.scenes.length ? d.scenes : null; if (!list && !fresh || d.rig && !fresh) throw 0;
  if (list) { lastEdit = ''; pushUndo('load', ...scenes.keys()); scenes = scenes.map((s, i) => list[i] ? sanitizeScene(list[i], i) : s); lastEdit = ''; }
  if (d.songs) songs = FIELDS.songs(d.songs); if (d.taste) taste = FIELDS.taste(d.taste); if (d.area) area = FIELDS.area(d.area); if (d.limits) { limits = FIELDS.limits(d.limits); showLimits(); }
  if (fresh) editRig(() => rig = fresh); renderScene(); renderArea(); refreshSong(); renderBackup(); save(); $('jm').textContent = 'Loaded'; } catch (e) { $('jm').textContent = 'This is not a valid backup'; } };

// Keyboard
const inField = e => /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'range', FK = { b: 'blinder', s: 'strobe' }, pressed = {}; // pressed: release by physical key, Shift may change the character
addEventListener('keydown', e => { if (off || inField(e) || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return; const k = e.key.toLowerCase(); if (k >= '1' && k <= '8' && k.length === 1) { padDown(k - 1); pressed[e.code] = () => padUp(k - 1); } else if (FK[k]) { if (k === 's' && !strobeOk) return; fb[FK[k]](1); pressed[e.code] = () => fb[FK[k]](0); } else if (k === 'a') $('autoBtn').click(); else if (k === 'x') $('blackout').click(); else if (k === 't' && pl.kind === 'tap') tap(); else if (k === ' ' && !/BUTTON|SUMMARY|A/.test(e.target.tagName)) { e.preventDefault(); $('play').click(); } });
addEventListener('keyup', e => { pressed[e.code]?.(); delete pressed[e.code]; });
addEventListener('blur', () => { for (const f in fb) fb[f](0); setHeld(-1); });

// DMX monitor
let cells = []; const renderDmx = () => { $('dmx').innerHTML = rig.fixtures.map((l, i) => { const p = LightEngine.profileOf(rig, l); return `<div class="fixture">Fixture ${i + 1}, ${esc(p.name)}, address ${l.address}</div>` + p.channels.map((k, j) => `<div title="${CHANNELS[k.kind]}">${icon(k.kind)}<span data-c="${l.address - 1 + j}">0</span></div>`).join(''); }).join(''); cells = [...$('dmx').querySelectorAll('[data-c]')]; };

// Movement area
const gr = () => group === 'both' ? ['spot', 'beam'] : [group], xy = $('xy');
const renderArea = () => { for (const g of ['spot', 'beam']) { const f = area[g], e = $('f' + g), l = clamp(f.x - f.b, -1, 1), r = clamp(f.x + f.b, -1, 1), o = clamp(f.y - f.h, -1, 1), u = clamp(f.y + f.h, -1, 1); e.style.cssText = `left:${(l + 1) * 50}%;width:max(6px,${(r - l) * 50}%);top:${(o + 1) * 50}%;height:max(6px,${(u - o) * 50}%);opacity:${gr().includes(g) ? 1 : .35}`; }
  const f = area[gr()[0]]; fader('fb', f.b * 100); fader('fh', f.h * 100); };
const setArea = (k, v) => { for (const g of gr()) area[g][k] = clamp(v, k === 'b' || k === 'h' ? 0 : -1, 1); renderArea(); save(); };
let drag = null; xy.addEventListener('pointerdown', e => { try { xy.setPointerCapture(e.pointerId); } catch (x) {} const f = area[gr()[0]]; drag = { px: e.clientX, py: e.clientY, x: f.x, y: f.y }; });
xy.addEventListener('pointermove', e => { if (!drag) return; const r = xy.getBoundingClientRect(); setArea('x', drag.x + (e.clientX - drag.px) / r.width * 2); setArea('y', drag.y + (e.clientY - drag.py) / r.height * 2); });
for (const t of ['pointerup', 'pointercancel']) xy.addEventListener(t, () => drag = null);
xy.addEventListener('keydown', e => { const d = { ArrowLeft: ['x', -.05], ArrowRight: ['x', .05], ArrowUp: ['y', -.05], ArrowDown: ['y', .05] }[e.key]; if (d) { e.preventDefault(); setArea(d[0], area[gr()[0]][d[0]] + d[1]); } });
$('fb').oninput = e => setArea('b', e.target.value / 100); $('fh').oninput = e => setArea('h', e.target.value / 100);
$('areaReset').onclick = () => { for (const g of gr()) area[g] = { ...LightEngine.AREA[g] }; renderArea(); save(); };

// Song profiles
let deskSong = null; const heard = () => deskSong?.name === pl.song ? deskSong : {}; // what the add-on measured
let song; const bpmNow = () => pl.kind === 'tap' ? pl.tap.bpm : pl.kind === 'bridge' ? heard().bpm : pl.plan.bpm, choice = () => songs[pl.song] || {};
const setChoice = o => { songs[pl.song] = { ...choice(), ...o }; const k = Object.keys(songs); if (k.length > 400) delete songs[k[0]]; refreshSong(); save(); };
$('themes').innerHTML = themeButtons();
$('character').innerHTML = Object.entries(CHARACTER).map(([k, [n, lo, hi]]) => `<label class="fader"><input type="range" id="c-${k}" min="0" max="100" aria-label="${n}, from ${lo} to ${hi}"><span>${icon(k)}${n}<small id="d-${k}"></small><output></output></span></label>`).join('');
$('presets').innerHTML = Object.entries(PRESETS).map(([k, [n, c]]) => `<button data-v="${k}"><span class="bars">${Object.keys(CHARACTER).map(x => `<i style="height:${c[x] * 100}%"></i>`).join('')}</span><span>${n}</span></button>`).join('');
const knownSong = () => ['tap', 'bridge'].includes(pl.kind) || pl.kind === 'file' ? Music.lookUp(pl.song) : null;
const measured = () => knownSong()?.character || (pl.kind === 'tap' ? null : pl.kind === 'bridge' ? heard().character : pl.plan.character);
function refreshSong() { const w = DeskState.cleanChoice(choice());
  song = DeskState.profileFor(pl.song, { ...(pl.kind === 'bridge' ? heard() : {}), bpm: bpmNow(), character: measured() }, songs, taste); en.key = ''; $('songname').textContent = pl.song;
  for (const b of $('themes').children) press(b, !w.custom && b.dataset.t === song.theme[0]); press($('themeAuto'), !w.custom && !w.theme); press($('custom'), !!w.custom); $('customColors').hidden = !w.custom; if (w.custom) w.custom.forEach((c, i) => $('t' + i).value = c);
  for (const [k, [, lo, hi]] of Object.entries(CHARACTER)) { const v = song.character[k]; if (document.activeElement !== $('c-' + k)) $('c-' + k).value = v * 100; fader('c-' + k); $('d-' + k).textContent = v < .35 ? lo : v > .65 ? hi : ''; }
  for (const b of $('presets').children) press(b, !!w.character && Object.keys(CHARACTER).every(k => Math.abs(PRESETS[b.dataset.v][1][k] - song.character[k]) < .006));
  $('charSource').textContent = w.character ? 'Set by you.' : knownSong() ? 'From the song library.' : pl.kind === 'bridge' ? (heard().character ? 'Measured while it plays. Mood cannot be measured, please set it yourself.' : 'Listening. The character is measured after about 12 seconds.') : pl.kind === 'file' ? 'Measured from your file. Mood cannot be measured, please set it yourself.' : pl.kind === 'tap' ? 'Not known yet. Set it here or pick a typical song below.' : 'Example values of this demo.'; $('charReset').disabled = !w.character;
  $('why').innerHTML = song.reasons.map(([a, b]) => `<b>${esc(a)}</b><span>${esc(b)}</span>`).join(''); $('tasteReset').disabled = !Object.keys(taste).length; }
$('character').addEventListener('input', e => { const k = e.target.id.slice(2); setChoice({ character: { ...song.character, [k]: e.target.value / 100 } }); });
$('presets').onclick = e => { const b = e.target.closest('button'); if (b) setChoice({ character: { ...PRESETS[b.dataset.v][1] } }); };
$('charReset').onclick = () => setChoice({ character: null });
$('themes').onclick = e => { const b = e.target.closest('button'); if (b) setChoice({ theme: b.dataset.t, custom: null }); }; $('themeAuto').onclick = () => setChoice({ theme: '', custom: null });
$('custom').onclick = () => setChoice({ custom: choice().custom ? null : song.theme.slice(1) }); for (const i of [0, 1, 2]) $('t' + i).oninput = () => setChoice({ custom: [0, 1, 2].map(j => $('t' + j).value) });
$('variant').onclick = () => setChoice({ variant: (choice().variant | 0) + 1 });
// Ratings: what is on stage right now becomes more or less likely, in every song
let ratingTimer; const ratingNote = t => { $('tasteNote').textContent = t; clearTimeout(ratingTimer); ratingTimer = setTimeout(() => $('tasteNote').textContent = '', 5000); };
const rateLook = d => { const l = en.info.look; if (en.info.source !== 'auto' || !l) { ratingNote('Ratings work while the autopilot is running.'); return; }
  const keys = ['lamps:' + l.lamps]; if (l.dimmer !== 'off') keys.push('movement:' + l.movement, 'dimmer:' + l.dimmer, 'gobo:' + l.gobo); if (l.beam !== 'off') keys.push('movement:' + l.beamMovement, 'dimmer:' + l.beam); if (!choice().theme && !choice().custom) keys.push('theme:' + song.theme[0]);
  for (const k of new Set(keys)) { const [a, b] = k.split(':'); if (LightEngine.TRAITS[a][b] && !/:(still|center)$/.test(k)) taste[k] = clamp((taste[k] || 0) + d, -3, 3); }
  if (d < 0) setChoice({ variant: (choice().variant | 0) + 1 }); else { refreshSong(); save(); } ratingNote(d > 0 ? 'Noted. You will see more like this.' : 'Noted. Here is another fitting variant.'); };
$('fits').onclick = () => rateLook(1); $('fitsNot').onclick = () => rateLook(-1); $('tasteReset').onclick = () => { taste = {}; refreshSong(); save(); ratingNote('Your ratings are cleared.'); };
$('known').innerHTML = Music.LIBRARY.map(s => `<option value="${esc(s.artist)} - ${esc(s.title)}">`).join('');
// Parts: see and correct how the song is built
let partShown = -1, partPick = -1, partUndo = [], partSong = '';
const renderParts = () => { const m = mapNow(), box = $('partsBox'); if (partSong !== pl.song) { partSong = pl.song; partPick = -1; partUndo = []; }
  box.hidden = !m; $('partsNone').hidden = !!m; $('partsNone').textContent = pl.kind === 'tap' ? 'Choose the part yourself on Live while you tap.' : 'The parts appear here as soon as a song with a known length plays.'; if (!m) return;
  if (partPick >= m.parts.length) partPick = -1; const i = partPick < 0 ? Music.Parts.at(m.parts, m.pos ?? 0) : partPick, [at, kind] = m.parts[i], end = m.parts[i + 1]?.[0] ?? m.known;
  $('partMap').innerHTML = mapBars(m); [...$('partMap').querySelectorAll('span:not(.unknown)')].forEach((e, j) => e.classList.toggle('on', j === i));
  $('partInfo').textContent = pl.kind !== 'bridge' ? (m.mine ? 'Changed by you, until you reload the page.' : pl.kind === 'file' ? 'Found in your file.' : 'Example song.') : m.mine ? 'Set by you. This always wins.' + (m.complete ? '' : ' The rest follows as it plays.') : m.complete ? `Learned from ${m.plays} ${m.plays === 1 ? 'play' : 'plays'}.` : `First time: found while it plays, ${Math.round(m.heard * 100)}% heard so far. Next time everything is known in advance.`; if (m.lyrics) $('partInfo').textContent += ' The lyrics show where the chorus is.'; if (m.corrected) $('partInfo').textContent += ` Your corrections in ${m.corrected} ${m.corrected === 1 ? 'song' : 'songs'} help to judge all others.`;
  $('oneBox').hidden = pl.kind !== 'bridge'; const one = pl.remote?.one; $('oneInfo').textContent = m.one === 'hand' ? 'First beat of the bar: set by you.' : one ? 'First beat of the bar: found.' : 'First beat of the bar: still listening for it.'; $('oneTap').disabled = !pl.remote?.locked;
  $('partName').textContent = `${partPick < 0 ? 'Now' : 'Part ' + (i + 1)}: ${PARTS[kind][0]}, ${clock(at)} to ${clock(end)}`; $('partFollow').disabled = partPick < 0;
  $('partKind').innerHTML = Object.entries(PARTS).map(([k, t]) => `<button data-v="${k}" aria-pressed="${k === kind}"><b style="background:${t[1]}"></b>${t[0]}</button>`).join('');
  for (const b of $('partMove').querySelectorAll('button')) b.disabled = i < 1; $('partHere').disabled = i < 1 || m.pos === null; $('partDrop').disabled = m.parts.length < 2;
  $('partSplit').querySelectorAll('button').forEach(b => b.disabled = m.pos === null); $('partUndo').disabled = !partUndo.length; $('partAuto').disabled = !m.mine; };
const applyParts = (m, parts) => { if (pl.kind === 'bridge') { send({ parts: { title: m.title, artist: m.artist, parts, upto: m.known } }); songMap = { ...songMap, parts: parts || m.parts, mine: !!parts }; }
  else { const p = pl.plan, last = p.parts.at(-1).e, beat = s => Math.max(0, Math.round((s - p.start) * p.bpm / 60)); pl.plan = parts ? { ...p, found: p.found || p.parts, parts: parts.map(([a, section], i) => ({ a: i ? beat(a) : p.parts[0].a, e: parts[i + 1] ? beat(parts[i + 1][0]) : last, section })) } : { ...p, parts: p.found || p.parts, found: null }; }
  renderTimeline(); };
const editParts = f => { const m = mapNow(); if (!m) return; const i = partPick < 0 ? Music.Parts.at(m.parts, m.pos ?? 0) : partPick, next = f(m, i); if (!next || JSON.stringify(next.parts) === JSON.stringify(m.parts)) return; partUndo.push(m.mine ? m.parts : null); if (partUndo.length > 30) partUndo.shift(); partPick = next.follow ? -1 : Math.min(next.pick ?? Music.Parts.at(next.parts, m.parts[i][0]), next.parts.length - 1); applyParts(m, next.parts); };
$('partMap').onclick = e => { const m = mapNow(), r = $('partMap').getBoundingClientRect(); if (!m) return; const t = clamp((e.clientX - r.left) / r.width) * m.duration; if (t < m.known) { partPick = Music.Parts.at(m.parts, t); renderParts(); } };
$('oneTap').onpointerdown = () => send({ one: true }); $('oneTap').onkeydown = e => { if (!e.repeat && (e.key === 'Enter' || e.key === ' ')) send({ one: true }); };
$('partFollow').onclick = () => { partPick = -1; renderParts(); };
$('partKind').onclick = e => { const k = e.target.closest('button')?.dataset.v; if (k) editParts((m, i) => ({ parts: Music.Parts.setKind(m.parts, i, k, m.duration) })); };
$('partMove').onclick = e => { const s = +e.target.closest('button')?.dataset.s; if (s) editParts((m, i) => { const parts = Music.Parts.move(m.parts, i, s, m.duration); return { parts, pick: i }; }); };
$('partHere').onclick = () => editParts((m, i) => ({ parts: Music.Parts.move(m.parts, i, m.pos - m.parts[i][0], m.duration), pick: i }));
$('partSplit').onclick = e => { const k = e.target.closest('button')?.dataset.v; if (k) editParts(m => m.pos === null ? null : { parts: Music.Parts.split(m.parts, m.pos, k, m.duration), follow: true }); };
$('partDrop').onclick = () => editParts((m, i) => ({ parts: Music.Parts.drop(m.parts, i, m.duration), pick: Math.max(0, i - 1) }));
$('partUndo').onclick = () => { const m = mapNow(); if (m && partUndo.length) { partPick = -1; applyParts(m, partUndo.pop()); } };
$('partAuto').onclick = () => { const m = mapNow(); if (m) { partUndo.push(m.parts); partPick = -1; applyParts(m, null); } };
$('partSplit').innerHTML = Object.entries(PARTS).map(([k, t]) => `<button data-v="${k}"><b style="background:${t[1]}"></b>${t[0]}</button>`).join('');
$('partMove').innerHTML = [-5, -1, -.2, .2, 1, 5].map(s => `<button data-s="${s}" aria-label="Start ${Math.abs(s)} seconds ${s < 0 ? 'earlier' : 'later'}">${s < 0 ? '−' : '+'}${Math.abs(s)}</button>`).join('');
$('tapname').onchange = e => { pl.tap.name = e.target.value.trim(); const k = knownSong(); if (k) { pl.setTapTempo(k.bpm); taps = []; $('tapBtn').textContent = 'Tap: ' + k.bpm + ' BPM'; } refreshSong(); };
// Music Assistant, only inside the Home Assistant add-on
const bridgeChanged = () => { const m = pl.remote; $('maState').textContent = !m ? 'Connecting to the add-on' : !m.connected ? 'Waiting for Music Assistant' : !m.playing ? 'Connected, nothing is playing' : pl.remoteSong || 'Playing';
  $('maNote').textContent = !m || !m.connected ? `Music Assistant should find the player "${m?.player || 'Light desk'}" by itself.` : !m.playing ? `Group "${m.player}" with your speaker in Music Assistant and start music on that group.` : !m.locked ? 'Finding the tempo.' : `Beats from ${m.beatSource}.`;
  if (pl.kind === 'bridge') { if (pl.song !== bridgeSong) { bridgeSong = pl.song; refreshSong(); renderTimeline(); } else renderParts(); } }; let bridgeSong = '';

// Fixture editor
let pid = rig.profiles[0].id, rigUndo = [], highlightTimer, openFixture = -1; const P = () => rig.profiles.find(p => p.id === pid) || rig.profiles[0];
const options = (o, v) => Object.entries(o).map(([k, n]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(n)}</option>`).join(''), X = (a, i, n) => `<button class="mini" data-x="${a}" data-i="${i}" aria-label="Delete ${n}" style="padding:0">${icon('trash')}</button>`, numberInput = (n, a, v, lo, hi, l) => `<input type="number" class="field" data-${n}="${a}" value="${v}" min="${lo}" max="${hi}" aria-label="${l}">`;
const renderRig = () => {
  $('fixtures').innerHTML = rig.fixtures.map((l, i) => { const p = LightEngine.profileOf(rig, l), open = i === openFixture, aimed = LightEngine.Aim.saved(l); return `<div class="lz" data-l="${i}"><button data-a="open" aria-expanded="${open}"><b>${i + 1}</b>${icon(p.role === 'spot' ? 'spot' : 'beam')}<span>${esc(p.name)}</span><small class="muted">DMX ${l.address}${aimed ? ', limits ✓' : ''}</small>${icon(open ? 'compact' : 'expand')}</button>` + (!open ? '' : `<div class="more"><div class="two"><label class="muted">Profile<select class="field" data-k="profile">${options(Object.fromEntries(rig.profiles.map(p => [p.id, p.name])), l.profile)}</select></label><label class="muted">DMX address${numberInput('k', 'address', l.address, 1, 512, 'Address')}</label></div>
${aimed ? '<p class="muted">Direction and mounting come from the saved room limits.</p>' : `<div class="row"><label class="row muted"><input type="checkbox" data-k="panInvert"${l.panInvert ? ' checked' : ''}> Invert pan</label><label class="row muted"><input type="checkbox" data-k="tiltInvert"${l.tiltInvert ? ' checked' : ''}> Invert tilt</label><label class="row muted">Pan zero in degrees <span style="width:84px">${numberInput('k', 'panZero', l.panZero, -180, 180, 'Pan zero')}</span></label></div>`}
<div class="row"><button class="mini" data-a="show">${icon('eye')}Show</button><button class="mini" data-a="left"${i ? '' : ' disabled'} aria-label="Move left">${icon('left')}</button><button class="mini" data-a="right"${i < rig.fixtures.length - 1 ? '' : ' disabled'} aria-label="Move right">${icon('right')}</button><button class="mini" data-a="trash"${rig.fixtures.length > 1 ? '' : ' disabled'} aria-label="Delete">${icon('trash')}</button></div></div>`) + '</div>'; }).join('');
  $('conflictMsg').textContent = LightEngine.conflicts(rig).slice(0, 3).join('. '); $('rigUndo').disabled = !rigUndo.length; const p = P(); pid = p.id; $('profileSelect').innerHTML = options(Object.fromEntries(rig.profiles.map(p => [p.id, p.name])), pid); $('profileDelete').disabled = rig.profiles.length < 2;
  const h = a => LightEngine.has(p, a);
  $('profile').innerHTML = `<div class="two"><label>Name<input type="text" class="field" data-p="name" maxlength="24" value="${esc(p.name)}"></label><label>Role<select class="field" data-p="role">${options({ spot: 'Spot', wash: 'Wash', beam: 'Beam' }, p.role)}</select></label>
<label>Beam angle in degrees${numberInput('p', 'beamAngle', p.beamAngle, 1, 60, 'Beam angle')}</label><label>Max. swing in degrees${numberInput('p', 'swing', p.swing, 5, 90, 'Maximum swing')}</label><label>Pan range in degrees${numberInput('p', 'panRange', p.panRange, 90, 720, 'Pan range')}</label><label>Tilt range in degrees${numberInput('p', 'tiltRange', p.tiltRange, 90, 360, 'Tilt range')}</label></div>
<b>DMX channels</b>${p.channels.map((k, i) => `<div class="kz"><span class="muted">${i + 1}</span>${icon(k.kind)}<select class="field" data-ka="${i}" aria-label="Channel ${i + 1}">${options(CHANNELS, k.kind)}</select>${['fixed', 'focus', 'goborotate'].includes(k.kind) ? numberInput('kw', i, k.value, 0, 255, 'Value') : '<span></span>'}${X('channels', i, 'channel')}</div>`).join('')}<button data-n="channels">${icon('plus')}Channel</button>
${h('shutter') || h('dimstrobe') ? `<b>Dimmer and strobe values</b><div class="two">${h('dimstrobe') ? `<label>Dimmer dark${numberInput('p', 'dimMin', p.dimMin, 0, 255, 'Dimmer dark')}</label><label>Dimmer full${numberInput('p', 'dimMax', p.dimMax, 0, 255, 'Dimmer full')}</label>` : `<label>Shutter open${numberInput('p', 'open', p.open, 0, 255, 'Shutter open')}</label><label>Shutter closed${numberInput('p', 'closed', p.closed, 0, 255, 'Shutter closed')}</label>`}<label>Strobe slow${numberInput('p', 'strobeSlow', p.strobeSlow, 0, 255, 'Strobe slow')}</label><label>Strobe fast${numberInput('p', 'strobeFast', p.strobeFast, 0, 255, 'Strobe fast')}</label></div>` : ''}
${h('colorwheel') ? `<b>Color wheel: name and DMX value</b>${p.colorwheel.map((s, i) => `<div class="kz g${s.color2 ? ' z' : ''}"><input type="color" data-ff="${i}" value="${s.color}" aria-label="Color">${s.color2 ? `<input type="color" data-f2="${i}" value="${s.color2}" aria-label="Second color">` : ''}<input type="text" class="field" data-fn="${i}" value="${esc(s.name)}" maxlength="24" aria-label="Name">${numberInput('fw', i, s.value, 0, 255, 'DMX value')}${X('colorwheel', i, 'color')}</div>`).join('')}<div class="row"><button data-n="colorwheel">${icon('plus')}Color</button><button data-n="twoTone">${icon('plus')}Two-tone</button></div>` : ''}
${h('gobo') ? `<b>Gobo wheel: closest pattern and DMX value</b>${p.gobos.map((g, i) => `<div class="kz o"><canvas data-gobo="${g.pattern}"></canvas><select class="field" data-gm="${i}" aria-label="Pattern">${options(Object.fromEntries(GOBOS.map(x => [x, LABELS[x]])), g.pattern)}</select>${numberInput('gw', i, g.value, 0, 255, 'DMX value')}${X('gobos', i, 'gobo')}</div>`).join('')}<button data-n="gobos">${icon('plus')}Gobo</button>` : ''}`;
  gobos($('profile'));
};
const rigChanged = () => { bu.rig = rig; bu.resize(); en.reset(); solver.reset(); setTimeout(() => later('rig', () => keepFocus($('main'), renderRig))); // after the click or Tab that ended the input
  renderDmx(); wheelInfo(); $('dots').innerHTML = rig.fixtures.map(l => `<i class="${LightEngine.profileOf(rig, l).role === 'spot' ? 's' : ''}"></i>`).join(''); save(); };
const editRig = f => { rigUndo.push(clone(rig)); if (rigUndo.length > 40) rigUndo.shift(); f(); rig = LightEngine.sanitizeRig(rig); rigChanged(); };
$('fixtures').addEventListener('change', e => { const i = e.target.closest('[data-l]')?.dataset.l, k = e.target.dataset.k; if (k) editRig(() => rig.fixtures[i][k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value); });
$('fixtures').addEventListener('click', e => { const a = e.target.closest('button')?.dataset.a, i = +e.target.closest('[data-l]')?.dataset.l, l = rig.fixtures; if (!a) return; if (a === 'open') { openFixture = openFixture === i ? -1 : i; renderRig(); return; } if (a === 'show') { bu.highlight = i; clearTimeout(highlightTimer); highlightTimer = setTimeout(() => bu.highlight = -1, 2500); return; } editRig(() => { if (a === 'trash') { l.splice(i, 1); openFixture = -1; } else { const j = openFixture = a === 'left' ? i - 1 : i + 1; [l[i], l[j]] = [l[j], l[i]]; } }); });
$('fixtureAdd').onclick = () => { if (rig.fixtures.length < 32) editRig(() => rig.fixtures.push({ profile: pid, address: Math.min(512, Math.max(0, ...rig.fixtures.map(l => l.address + LightEngine.profileOf(rig, l).channels.length - 1)) + 1) })); }; $('readdress').onclick = () => editRig(() => LightEngine.assignAddresses(rig));
$('rigUndo').onclick = () => { if (rigUndo.length) { rig = rigUndo.pop(); rigChanged(); if (aiming) pickCorner(corner); } };
$('profileSelect').onchange = e => { pid = e.target.value; renderRig(); }; $('profileCopy').onclick = () => editRig(() => { const n = clone(P()); n.id = 'p' + Date.now().toString(36); n.name = (n.name + ' copy').slice(0, 24); rig.profiles.push(n); pid = n.id; }); $('profileDelete').onclick = () => { if (rig.profiles.length > 1) editRig(() => { const p = P(), i = rig.profiles.indexOf(p); rig.profiles.splice(i, 1); pid = rig.profiles[0].id; rig.fixtures.forEach(l => { if (l.profile === p.id) l.profile = (rig.profiles.find(q => q.role === p.role) || rig.profiles[0]).id; }); }); };
$('profile').addEventListener('change', e => { const d = e.target.dataset, v = e.target.value, p = P(); editRig(() => { if (d.p) p[d.p] = v; else if (d.ka) p.channels[d.ka].kind = v; else if (d.kw) p.channels[d.kw].value = v; else if (d.ff) p.colorwheel[d.ff].color = v; else if (d.f2) p.colorwheel[d.f2].color2 = v; else if (d.fn) p.colorwheel[d.fn].name = v; else if (d.fw) p.colorwheel[d.fw].value = v; else if (d.gm) p.gobos[d.gm].pattern = v; else if (d.gw) p.gobos[d.gw].value = v; }); });
$('profile').addEventListener('click', e => { const { x, i, n } = e.target.closest('button')?.dataset || {}; if (x) { if (x === 'channels' && P().channels.length < 2) return; editRig(() => P()[x].splice(i, 1)); } else if (n === 'twoTone') editRig(() => P().colorwheel.push({ name: 'Two-tone', color: '#ff1010', color2: '#1030ff', value: 0 })); else if (n) editRig(() => P()[n].push({ channels: { kind: 'fixed', value: 0 }, colorwheel: { name: 'New color', color: '#ffffff', value: 0 }, gobos: { pattern: 'bubbles', value: 0 } }[n])); });
$('templateSelect').innerHTML = '<option value="">Choose</option>' + LightEngine.TEMPLATES.map((v, i) => `<option value="${i}">${esc(v.name)}</option>`).join('');
$('templateSelect').onchange = e => { const v = LightEngine.TEMPLATES[e.target.value]; e.target.value = ''; if (v) editRig(() => { Object.assign(P(), clone(v), { id: pid }); LightEngine.assignAddresses(rig); }); };
$('rigReset').onclick = () => { editRig(() => rig = clone(RIG)); renderBackup(); $('jm').textContent = 'Fixtures are reset. Undo is on the Fixtures tab.'; };


// Aim: save four corners per fixture, the frame that its beam never leaves. Corner 4 stands for the whole area.
const CORNERS = ['Back left', 'Back right', 'Front right', 'Front left'], EDGE = [[-1, -1], [1, -1], [1, 1], [-1, 1]], ALL = 4, solver = new LightEngine.Aim.Solver(), MAP = 2.7; // map: 45 degrees are 1, so 2 is horizontal
let aimed = 0, corner = 0, jog = { pan: 0, tilt: 0 }, tracing = false, traceTime = 0, tracePoint = [0, 0], aiming = false, together = false;
const { Aim } = LightEngine, aimFix = () => rig.fixtures[aimed] || rig.fixtures[aimed = 0], aimProfile = () => LightEngine.profileOf(rig, aimFix()), aimFrame = () => Aim.saved(aimFix()), count = l => l.frame ? l.frame.filter(Boolean).length : 0;
const angles = (d, prev) => Aim.solve(d, prev, aimProfile(), 9, null, true), rounded = c => c.map(x => +x.toFixed(3));
const startCorner = (l, i) => { const F = i === ALL && Aim.saved(l); if (F) return angles(F.at(0, 0), { pan: l.frame[0][0], tilt: 0 }); const c = l.frame?.[i] || Aim.defaultCorners(l, LightEngine.profileOf(rig, l))[i]; return { pan: c[0], tilt: c[1] }; };
const onMap = d => { const r = Math.hypot(d[0], d[1]) || 1, k = Math.min(MAP, Math.atan2(r, d[2]) / Math.PI * 4) / r; return [d[0] * k, d[1] * k]; }, spotOnMap = (pan, tilt) => { const d = Aim.direction(pan, tilt); return onMap(Math.hypot(d[0], d[1]) < 1e-6 ? [0, 0, 1] : d); };
const setJog = (pan, tilt) => { const p = aimProfile(); jog = { pan: clamp(pan, -p.panRange / 2, p.panRange / 2), tilt: clamp(tilt, -p.tiltRange / 2, p.tiltRange / 2) }; };
const drawBeam = q => { const [x, y] = spotOnMap(q.pan, q.tilt), b = $('aimBeam'); if (!b) return; b.setAttribute('cx', x); b.setAttribute('cy', y); const l = $('aimLine'); l.setAttribute('x2', x); l.setAttribute('y2', y);
  if ($('panValue')) { $('panValue').textContent = q.pan.toFixed(1) + '°'; $('tiltValue').textContent = q.tilt.toFixed(1) + '°'; } };
const JOGS = [[['pan', 'Pan', 'pan'], ['tilt', 'Tilt', 'tilt']], [['side', 'Left, right', 'pan'], ['depth', 'Back, front', 'tilt'], ['turn', 'Turn', 'reset']]]; let jogsFor = -1;
const renderJogs = () => { const k = corner === ALL ? 1 : 0; if (k === jogsFor) return; jogsFor = k;
  $('jogs').innerHTML = JOGS[k].map(([a, n, ic]) => `<div class="jog">${icon(ic)}<b>${n}</b><output${k ? '' : ` id="${a}Value"`}></output>${[-10, -1, -.1, .1, 1, 10].map(s => `<button data-axis="${a}" data-step="${s}" aria-label="${n} ${s} degrees">${s > 0 ? '+' : '−'}${Math.abs(s)}</button>`).join('')}</div>`).join(''); };
const aimEdge = F => EDGE.flatMap(([u, v], i) => { const [a, b] = EDGE[(i + 1) % 4]; return Array.from({ length: 12 }, (_, k) => F.at(u + (a - u) * k / 12, v + (b - v) * k / 12)); }); // around the area
const renderAim = () => { const l = aimFix(), n = count(l), F = aimFrame(), done = rig.fixtures.filter(x => Aim.saved(x)).length; if (corner === ALL && !F) corner = 0; renderJogs();
  $('aimPick').innerHTML = rig.fixtures.map((x, i) => `<button data-i="${i}" aria-pressed="${i === aimed}" aria-label="Fixture ${i + 1}${Aim.saved(x) ? ', limits saved' : ''}">${icon(LightEngine.profileOf(rig, x).role === 'spot' ? 'spot' : 'beam')}<span>${i + 1}${Aim.saved(x) ? ' ✓' : ''}</span></button>`).join('');
  const pts = (l.frame || []).map(c => c && spotOnMap(c[0], c[1])), edge = F ? aimEdge(F).map(onMap) : [];
  $('aimMap').innerHTML = `<path d="M-${MAP} 0H${MAP}M0-${MAP}V${MAP}" stroke="#333" stroke-width=".015"/><circle r="1" fill="none" stroke="#333" stroke-width=".015"/><circle r="2" fill="none" stroke="#777" stroke-width=".02" stroke-dasharray=".08 .06"/><text y="2.6" font-size=".19" text-anchor="middle" fill="#aaa">horizontal, up from here</text>${F ? `<polygon points="${edge.map(p => p.map(x => x.toFixed(3)).join()).join(' ')}" fill="var(--a)" fill-opacity=".14" stroke="var(--a)" stroke-width=".03"/>` : ''}<line id="aimLine" x1="0" y1="0" stroke="#fff" stroke-width=".02" opacity=".5"/><circle r=".07" fill="#777"/>${pts.map((p, i) => p ? `<circle cx="${p[0]}" cy="${p[1]}" r=".14" fill="var(--a)"/><text x="${p[0]}" y="${p[1] + .07}" font-size=".2" font-weight="700" text-anchor="middle" fill="#000">${i + 1}</text>` : '').join('')}<circle id="aimBeam" r=".19" fill="none" stroke="#fff" stroke-width=".05"/>`;
  $('corners').innerHTML = [0, 1, 3, 2].map(i => `<button data-i="${i}" aria-pressed="${i === corner && !tracing}">${i + 1}. ${CORNERS[i]}<small>${l.frame?.[i] ? 'Saved' : 'Not saved'}</small></button>`).join('') + `<button data-i="${ALL}" class="wide" aria-pressed="${corner === ALL && !tracing}"${F ? '' : ' disabled'}>Whole area<small>Moves all four corners, saved at once</small></button>`;
  $('cornerSave').hidden = corner === ALL; $('cornerSave').innerHTML = icon('plus') + 'Save corner ' + (corner + 1); $('cornerSave').disabled = tracing;
  $('aimState').textContent = F ? 'Limits active. This fixture stays inside them.' : n === 4 ? 'These corners do not form an area. Check that they go around in order.' : n ? `${4 - n} more to go. Until then a default area is used.` : 'No limits saved. A default area straight below the fixture is used.';
  const others = done - (F ? 1 : 0); $('trace').disabled = !F; press($('trace'), tracing); $('aimClear').disabled = !n; $('aimTogether').disabled = !others; press($('aimTogether'), together && others > 0); $('aimCopies').hidden = !F;
  $('aimCopies').querySelector('p').textContent = `Copy the limits of fixture ${aimed + 1} to`; drawBeam(jog); };
const pickCorner = i => { tracing = false; corner = i === ALL && !aimFrame() ? 0 : i; const c = startCorner(aimFix(), corner); setJog(c.pan, c.tilt); renderAim(); };
const nextOpen = () => { for (let k = 1; k <= 4; k++) { const i = (corner + k) % 4; if (!aimFix().frame?.[i]) return i; } return -1; };
$('aimPick').onclick = e => { const b = e.target.closest('button'); if (b) { aimed = +b.dataset.i; const o = [0, 1, 2, 3].find(i => !aimFix().frame?.[i]); pickCorner(o ?? corner); } }; // with limits: the same corner, to compare fixtures
$('corners').onclick = e => { const b = e.target.closest('button'); if (b) pickCorner(+b.dataset.i); };
$('cornerSave').onclick = () => { editRig(() => { const l = aimFix(); l.frame = l.frame || [null, null, null, null]; l.frame[corner] = rounded([jog.pan, jog.tilt]); }); const n = nextOpen(); if (n >= 0) pickCorner(n); else renderAim(); };
const moveArea = (axis, s) => { const f = Aim.moveCorners(aimFix().frame, axis, s, aimProfile()); if (!f) { $('aimState').textContent = 'Not moved, a corner would get out of reach. Lower the front corners first or take a smaller step.'; return; } editRig(() => aimFix().frame = f.map(rounded)); pickCorner(ALL); };
$('jogs').onclick = e => { const d = e.target.closest('button')?.dataset; if (!d?.step) return; tracing = false; const s = +d.step; if (corner === ALL) { moveArea(d.axis, s); return; } setJog(jog.pan + (d.axis === 'pan' ? s : 0), jog.tilt + (d.axis === 'tilt' ? s : 0)); renderAim(); };
let mapDrag = false; const moveOnMap = e => { const r = $('aimMap').getBoundingClientRect(), x = ((e.clientX - r.left) / r.width * 2 - 1) * MAP, y = ((e.clientY - r.top) / r.height * 2 - 1) * MAP, m = Math.hypot(x, y), a = Math.min(m * Math.PI / 4, aimProfile().tiltRange * Math.PI / 360), k = m > 1e-6 ? Math.sin(a) / m : 0, q = angles([x * k, y * k, Math.cos(a)], jog); setJog(q.pan, q.tilt); drawBeam(jog); };
$('aimMap').addEventListener('pointerdown', e => { if (corner === ALL) pickCorner(0); try { $('aimMap').setPointerCapture(e.pointerId); } catch (x) {} mapDrag = true; if (tracing) { tracing = false; renderAim(); } moveOnMap(e); });
$('aimMap').addEventListener('pointermove', e => { if (mapDrag) moveOnMap(e); }); for (const t of ['pointerup', 'pointercancel']) $('aimMap').addEventListener(t, () => mapDrag = false);
$('trace').onclick = () => { tracing = !tracing; traceTime = 0; renderAim(); }; $('aimTogether').onclick = () => { together = !together; renderAim(); };
$('aimClear').onclick = () => { editRig(() => aimFix().frame = null); pickCorner(0); };
$('aimCopies').onclick = e => { const g = e.target.closest('button')?.dataset.to; if (!g) return; const from = aimFix(); let n = 0;
  editRig(() => rig.fixtures.forEach(l => { const p = LightEngine.profileOf(rig, l); if (l === from || (g !== 'all' && LightEngine.groupOf(p) !== g)) return; l.frame = Aim.copyCorners(from.frame, from, l, p).map(rounded); n++; })); together = n > 0; renderAim();
  $('aimState').textContent = n ? `Copied to ${n} fixture${n > 1 ? 's' : ''}. They hang elsewhere, so now pick each one and move its whole area.` : 'There is no other fixture of this kind.'; };
/* While aiming: white beams from the jog position, everything else dark. together: the other fixtures show the same corner or the same point while tracing. */
const aimLive = () => [aimed, +jog.pan.toFixed(2), +jog.tilt.toFixed(2), ...(together ? (tracing ? tracePoint : corner === ALL ? [0, 0] : EDGE[corner]).map(x => +x.toFixed(3)) : [])];
const aimStep = (fx, pos, dt) => { const F = tracing && aimFrame(); if (F) { traceTime = (traceTime + dt / 3) % 4; const k = traceTime | 0, f = (traceTime % 1) * 2 - 1; tracePoint = [[f, -1], [1, f], [-f, 1], [-1, -f]][k]; const q = Aim.solve(F.at(...tracePoint), jog, aimProfile(), dt, null, true); jog = { pan: q.pan, tilt: q.tilt }; drawBeam(jog); }
  DeskState.aimFx(fx, pos, aimLive(), rig, solver.frames, { blackout: flash.blackout, limits }); };

// Every shared setting: read, store, show
const SHARED = {
  scenes: [() => scenes, v => scenes = v, renderScene], rig: [() => rig, v => { rig = v; rigUndo = []; rigChanged(); }, () => { if (aiming) renderAim(); }], songs: [() => songs, v => songs = v, refreshSong], taste: [() => taste, v => taste = v, refreshSong],
  overrides: [() => FIELDS.overrides(overrides), v => overrides = v, () => { renderEffects(); renderOverrides(); }], area: [() => area, v => area = v, renderArea], limits: [() => limits, v => limits = v, showLimits],
  intensity: [() => intensity, v => intensity = v, () => fader('st', intensity)], offset: [() => offset, v => offset = v, () => fader('of', offset)], ownColors: [() => ownColors, v => ownColors = v, renderEffects], strobeOk: [() => strobeOk, setStrobe],
  latch: [() => latch, v => { if (v !== latch) setLatch(v); }], auto: [() => auto, setAuto], blackout: [() => !!flash.blackout, setBlackout], active: [() => active, v => { if (v !== active) setActive(v); }],
}, SAVED = ['scenes', 'rig', 'songs', 'taste']; // big ones, only compared after a change
/* Add-on: settings are shared by all devices, and the add-on computes the light for the lamps from the same values.
   Changes are numbered. Until the add-on confirms one, values from others for the same setting are older and ignored. */
const NOBODY = { hold: -1, blinder: false, strobe: false }; let pulse = false, others = NOBODY, synced = null, online = false, off = false, sent = 0, lastSync = 0, lastLive = '', liveAt = 0, serverDmx = null; const unconfirmed = {};
const readShared = k => JSON.stringify(SHARED[k][0]()), send = o => { if (pl.ws?.readyState === 1) pl.ws.send(JSON.stringify(o)); };
pl.onDesk = m => {
  if (m.map !== undefined) { songMap = m.map; renderTimeline(); return; }
  if (m.closed) { online = false; serverDmx = null; others = NOBODY; for (const k in unconfirmed) { synced[k] = ''; delete unconfirmed[k]; } }
  if (m.power !== undefined) { off = !m.power; $('offBox').hidden = !off; if (off) online = false; }
  if (m.live) others = m.live; if (m.dmx) serverDmx = m.dmx; if (m.song) { deskSong = m.song; refreshSong(); } if (m.ack) for (const k in unconfirmed) if (unconfirmed[k] === m.ack) delete unconfirmed[k];
  if (m.doc) { const first = !synced; synced = synced || {}; online = true; for (const k in SHARED) if (k in m.doc && !(k in unconfirmed) && JSON.stringify(m.doc[k]) !== synced[k] && (first || readShared(k) === synced[k])) { const before = k === 'scenes' ? JSON.stringify(scenes[slot]) : ''; SHARED[k][1](m.doc[k]); synced[k] = readShared(k); const show = SHARED[k][2]; if (show) k === 'scenes' && before === JSON.stringify(scenes[slot]) ? renderPads() : later(k, show); } changed = true; }
};
function syncDesk(now, onAim) { if (!online) return;
  const l = JSON.stringify({ hold: held, blinder: !!flash.blinder, strobe: !!flash.strobe, pulse, aim: onAim ? aimLive() : null, dmx: screen === 'fixtures' && setupTab === 'dmx' });
  if (l !== lastLive ? now - liveAt > 40 : now - liveAt > 2000) { lastLive = l; liveAt = now; send({ live: JSON.parse(l) }); }
  if (now - lastSync < 80) return; lastSync = now; let set = null; for (const k in SHARED) { if (!changed && SAVED.includes(k)) continue; const v = readShared(k); if (v !== synced[k]) { synced[k] = v; (set = set || {})[k] = JSON.parse(v); } } changed = false; if (set) { sent++; for (const k in set) unconfirmed[k] = sent; send({ set, n: sent }); } }
document.addEventListener('visibilitychange', () => { if (document.hidden) { store(); lastLive = ''; send({ live: {} }); } });
// Off switch, asks for a second tap
let sureTimer; $('power').onclick = () => { const b = $('power'); if (b.dataset.sure) { delete b.dataset.sure; b.innerHTML = icon('power'); send({ power: false }); return; } b.dataset.sure = 1; b.textContent = 'Turn off?'; clearTimeout(sureTimer); sureTimer = setTimeout(() => { delete b.dataset.sure; b.innerHTML = icon('power'); }, 3000); }; $('powerOn').onclick = () => { send({ power: true }); $('powerOn').disabled = true; setTimeout(() => $('powerOn').disabled = false, 3000); };

let lastTime = performance.now(), frameCount = 0;
const frame = () => { const now = performance.now(), dt = Math.min(.1, (now - lastTime) / 1000); lastTime = now; if (off) return; runWaiting();
  const m = pl.state(offset / 1000), fx = en.step(m, dt, { auto, song, area, overrides, limits, scene: preview ? scenes[slot] : held >= 0 ? scenes[held] : others.hold >= 0 ? scenes[others.hold] : active >= 0 ? scenes[active] : null, intensity: intensity / 100, strobeAllowed: strobeOk, blinder: flash.blinder || others.blinder, strobe: flash.strobe || others.strobe, blackout: flash.blackout }, rig);
  const pos = solver.step(fx, rig, LightEngine.profileOf, dt), onAim = aiming && screen === 'fixtures'; if (onAim) aimStep(fx, pos, dt); if (pulse || others.pulse) DeskState.pulseFx(fx, m.beat, rig, { blackout: flash.blackout, limits }); syncDesk(now, onAim);
  { const F = onAim && aimFrame(), o = bu.lamps[aimed]; bu.outline = F && o ? aimEdge(F).map(d => Stage.meet(o, F.toRoom(d)).p) : null; }
  bu.draw(fx, solver.rays(), flash.blackout || onAim ? 0 : en.info.blinder * Math.max(limits.spot, limits.beam), now / 1000); animateIcons(m.beat);
  if (screen === 'effects' && effectTab === 'area') { const pk = $('dots').children; fx.forEach((f, i) => { if (pk[i]) { pk[i].style.left = (f.pan + 1) * 50 + '%'; pk[i].style.top = (f.tilt + 1) * 50 + '%'; pk[i].style.opacity = .3 + .7 * f.dim; } }); }
  if (frameCount++ % 8 === 0) { renderNotice(); const i = en.info, who = { auto: 'Auto: ', scene: preview ? window.BRIDGE ? 'Preview on this screen: ' : 'Preview: ' : 'Preset: ', base: '' }[i.source];
    $('look').textContent = message || (window.BRIDGE && !online ? 'Not connected. Changes are sent later.' : hasOverrides() && i.source === 'auto' ? 'Auto with your effects' : who + i.name) + (i.palette && i.source === 'auto' && (online || !window.BRIDGE) ? ', ' + i.palette : '');
    const nt = Math.ceil(m.nextIn / 4); $('bar').textContent = `${PARTS[m.section][0]}, ${m.bpm.toFixed(1).replace('.0', '')} BPM, bar ${Math.max(1, Math.floor(m.beat / 4) + 1)}` + (m.next ? `, ${PARTS[m.next][0]} in ${nt}` : '');
    const M = mapNow(); if (M && (M.known < M.duration ? Math.abs(M.known - mapDrawn) > 1 : mapDrawn !== M.known)) renderTimeline(); if (!M !== L.hidden) renderTimeline();
    if (M) { const p = (M.pos ?? 0) / M.duration * 100, on = screen === 'song' && !$('partsBox').closest('[data-o-tab]').hidden; L.setAttribute('aria-valuenow', Math.round(p)); for (const z of [L, $('partMap')]) { const c = z.querySelector('i'); if (c) { c.style.left = p + '%'; c.hidden = M.pos === null; } }
      if (on) { $('partPos').textContent = M.pos === null ? 'Paused' : `${clock(M.pos)} of ${clock(M.duration)}`; const j = Music.Parts.at(M.parts, M.pos ?? 0); if (partPick < 0 && j !== partShown) { partShown = j; renderParts(); } } }
    if (screen === 'fixtures' && !$('dmx').closest('.fe').hidden) { const d = serverDmx || LightEngine.toDmx(fx, rig, pos); cells.forEach(c => c.textContent = d[c.dataset.c]); } }
};
const loop = () => { requestAnimationFrame(loop); frame(); }; // an error in one frame must not stop the page
tabs('etabs', [['color', 'Color', 'color'], ['movement', 'Move', 'movement'], ['dimmer', 'Dimmer', 'dimmer'], ['gobo', 'Gobo', 'gobo'], ['tempo', 'Speed', 'tempo'], ['area', 'Area', 'area']], effectTab, v => { effectTab = v; renderEffects(); });
tabs('fgr', [['both', 'Both', 'both'], ['spot', 'Spots', 'spot'], ['beam', 'Wash', 'beam']], group, v => { group = v; renderEffects(); renderArea(); });
tabs('stabs', [['color', 'Color', 'color'], ['movement', 'Move', 'movement'], ['dimmer', 'Dimmer', 'dimmer'], ['gobo', 'Gobo', 'gobo'], ['more', 'Speed', 'tempo']], sceneTab, v => { sceneTab = v; renderScene(); });
tabs('sgr', [['both', 'Both', 'both'], ['spot', 'Spots', 'spot'], ['beam', 'Wash', 'beam']], presetGroup, v => { presetGroup = v; renderScene(); });
tabs('songtabs', [['look', 'Look', 'eye'], ['character', 'Character', 'dimmer'], ['colors', 'Colors', 'color'], ['parts', 'Parts', 'tempo']], 'look', v => document.querySelectorAll('[data-o-tab]').forEach(e => e.hidden = e.dataset.oTab !== v));
tabs('ltabs', [['patch', 'Fixtures', 'fixtures'], ['aim', 'Limits', 'area'], ['profile', 'Profile', 'edit'], ['dmx', 'DMX', 'numbers'], ['general', 'General', 'tempo']], setupTab, v => { setupTab = v; document.querySelectorAll('[data-l-tab]').forEach(e => e.hidden = e.dataset.lTab !== v); setPulse(false); $('rigUndo').hidden = v === 'dmx' || v === 'general'; renderBackup(); aiming = v === 'aim'; tracing = false; if (aiming) pickCorner(corner); fitStage(); });
setStrobe(strobeOk); fader('st', intensity); fader('of', offset); showLimits();
setLatch(latch); setAuto(auto); $('memNote').textContent = `Character, colors and ratings are remembered in ${window.BRIDGE ? 'the add-on' : 'this browser'}.`; $('power').innerHTML = icon('power'); refreshSong(); renderScene(); renderTimeline(); renderArea(); renderEffects(); renderOverrides(); rigChanged(); showScreen();
if (window.BRIDGE) { $('source').prepend(new Option('Music Assistant', 'bridge')); $('source').value = 'bridge'; pl.switchTo('bridge'); pl.play(); renderTimeline(); refreshSong(); pl.connect(bridgeChanged); bridgeChanged(); } else pl.seek(26 * 60 / 124); if (!window.BRIDGE && !matchMedia('(prefers-reduced-motion:reduce)').matches) pl.play(); renderTransport(); loop();
const h = window.claude?.hot; h?.snapshot?.(() => ({ kind: pl.kind, pos: pl.time() })); h?.ready?.(d => { if (!d) return; if (Music.DEMOS[d.kind]) { if (d.kind !== 'demo') { $('source').value = d.kind; pl.switchTo(d.kind); pl.play(); renderTransport(); renderTimeline(); refreshSong(); } pl.seek(d.pos || 0); }  });
}
