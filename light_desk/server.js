/* Computes the light of the desk and sends it to the lamps. Started by bridge.py, talks to it in lines of JSON:
   in:  { music } | { open: id } | { drop: id } | { forget: true } the current song, or its name | { from: id, msg: { set?, n?, live?, recall?: name of a song } }
   out: { to: [ids], msg } | { offset: light timing in ms } */
const fs = require('fs'), path = require('path'), { Desk } = require('./www/state.js'), { ArtNet } = require('./artnet.js');
const FILE = path.join(process.env.LIGHT_DESK_DATA || '/data', 'desk.json'), now = () => performance.now() / 1000, log = t => process.stderr.write(t + '\n');
let saved = {}; try { saved = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') { log('Settings file is damaged, a copy is kept as desk.json.bad'); try { fs.renameSync(FILE, FILE + '.bad'); } catch (x) {} } }
const desk = new Desk(saved), pages = new Set(), out = (to, msg) => { if (to.length) process.stdout.write(JSON.stringify({ to, msg }) + '\n'); };
let dirty = false; const save = () => { if (!dirty) return; dirty = false; try { const f = fs.openSync(FILE + '.new', 'w'); fs.writeSync(f, JSON.stringify(desk.toSave())); fs.fsyncSync(f); fs.closeSync(f); fs.renameSync(FILE + '.new', FILE); } catch (e) { dirty = true; log('Could not save settings: ' + e.message); } };
const told = new Map(), tellLive = () => { for (const id of pages) { const l = desk.live(id), t = JSON.stringify(l); if (told.get(id) !== t) { told.set(id, t); out([id], { live: l }); } } };
const heard = () => { const { name, bpm, character, theme, listening } = desk.heard; return { name, bpm, character, theme, listening }; }; let toldSong = '', kept = ''; const tellSong = ids => { const t = JSON.stringify(heard()); if (t !== toldSong) { toldSong = t; out(ids, { song: heard() }); } };
const tellOffset = () => process.stdout.write(JSON.stringify({ offset: desk.doc.offset }) + '\n');
const net = new ArtNet(log), aimNet = () => net.target(desk.doc.output, desk.dark());
function handle(m) {
  if (m.music) { desk.setMusic(m.music, now()); desk.song(); const k = desk.heard.name + desk.heard.checks + desk.heard.theme; if (desk.memory.size && k !== kept) { kept = k; dirty = true; } tellSong([...pages]); }
  else if (m.forget) { desk.forget(now(), typeof m.forget === 'string' ? m.forget : undefined); dirty = true; out([...pages], { doc: { songs: desk.doc.songs } }); tellSong([...pages]); }
  else if (m.open) { pages.add(m.open); out([m.open], { doc: desk.doc }); out([m.open], { song: heard() }); tellLive(); }
  else if (m.drop) { pages.delete(m.drop); told.delete(m.drop); desk.drop(m.drop); tellLive(); }
  else if (m.from && m.msg && typeof m.msg === 'object') {
    if (typeof m.msg.recall === 'string') { const { bpm, character, theme } = desk.memory.get(m.msg.recall) || {}; out([m.from], { recall: { name: m.msg.recall, bpm, character, theme } }); }
    if (m.msg.live) { desk.setLive(m.from, m.msg.live, now()); tellLive(); }
    if (m.msg.set) { const c = desk.set(m.msg.set); out([m.from], { ack: m.msg.n }); if (Object.keys(c).length) { dirty = true; out([...pages], { doc: c }); desk.song(); tellSong([...pages]); } if ('offset' in c) tellOffset(); if ('output' in c) aimNet(); }
  }
}
require('readline').createInterface({ input: process.stdin }).on('line', l => { try { handle(JSON.parse(l)); } catch (e) { log('Ignored a message: ' + e.message); } }).on('close', () => quit());
process.stdout.on('error', () => {}); // bridge.py is gone, the end of its input follows
let ending = false; const quit = () => { if (ending) return; ending = true; save(); const time = net.to ? 100 : 0; net.target({ on: false }, desk.dark()); setTimeout(() => process.exit(0), time); }; // the lamps go dark first
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, quit);
let last = now(), n = 0, searched = -9;
setInterval(() => { const t = now(), dt = Math.min(.1, t - last); last = t; if (n % 44 === 0) { if (desk.expire(t)) tellLive(); if (n % 88 === 0) save(); }
  let dmx; try { dmx = desk.step(t, dt); } catch (e) { if (n % 440 === 0) log('Light step failed: ' + e.stack); n++; net.dmx(desk.dark()); return; }
  net.dmx(dmx);
  if (n++ % 9 === 0) { const ids = [...desk.clients].filter(([, c]) => c.dmx).map(([id]) => id); if (ids.length) { if (t - searched > 3) { searched = t; net.search(desk.doc.output.host); } out(ids, { dmx: Array.from(dmx), net: net.state() }); } }
}, 1000 / 44);
tellOffset(); aimNet(); log('Light engine ready');
