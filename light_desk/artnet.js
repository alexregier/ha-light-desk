/* Sends the light to a DMX box in the network and finds such boxes. Art-Net: small UDP packets, any Art-Net box understands them. */
const dgram = require('dgram'), { networkInterfaces } = require('os'), PORT = 6454, DMX = 0x5000, POLL = 0x2000, REPLY = 0x2100, GONE = 12000; // ms without an answer
const packet = (kind, ...rest) => Buffer.concat([Buffer.from('Art-Net\0'), Buffer.from([kind & 255, kind >> 8, 0, 14]), ...rest]); // 14 = version of the protocol
const dmxPacket = (dmx, universe, n) => packet(DMX, Buffer.from([n, 0, universe & 255, universe >> 8, dmx.length >> 8, dmx.length & 255]), Buffer.from(dmx));
const pollPacket = () => packet(POLL, Buffer.from([0, 0]));
/* The DMX outputs of a box, up to four in one answer */
const readReply = b => b.length < 194 || b.toString('latin1', 0, 8) !== 'Art-Net\0' || b.readUInt16LE(8) !== REPLY ? [] : [0, 1, 2, 3].filter(i => i < b[173] && b[174 + i] & 128)
  .map(i => ({ name: b.toString('latin1', 26, 44).split('\0')[0].replace(/[^\x20-\x7e]/g, '') || 'DMX box', universe: (b[18] & 127) << 8 | (b[19] & 15) << 4 | b[190 + i] & 15 }));
const broadcasts = () => Object.values(networkInterfaces()).flat().filter(a => a.family === 'IPv4' && !a.internal).map(a => { const m = a.netmask.split('.'); return a.address.split('.').map((x, i) => x | ~m[i] & 255).join('.'); });

class ArtNet {
  constructor(log, port = PORT) { this.log = log; this.port = port; this.to = null; this.n = 0; this.problem = ''; this.found = new Map(); }
  /* The port is only taken when it is needed. Boxes answer to this port, so without it sending works but finding does not. */
  open(port = this.port) {
    if (this.socket) return; const s = this.socket = dgram.createSocket('udp4'); let bound = false;
    s.on('error', e => { this.log('Art-Net: ' + e.message); s.close(); this.socket = null; if (!bound && port) { this.deaf = true; this.open(0); } });
    s.on('message', (b, from) => { for (const r of readReply(b)) { const k = from.address + '/' + r.universe; if (this.found.size < 20 || this.found.has(k)) this.found.set(k, { ...r, host: from.address, at: performance.now() }); } });
    s.bind(port, () => { bound = true; s.setBroadcast(true); });
  }
  write(b, host) { this.open(); this.socket?.send(b, PORT, host, e => { const p = e ? 'This address cannot be reached: ' + (e.code || e.message) : ''; if (host !== this.to?.host || p === this.problem) return; this.problem = p; if (p) this.log(`DMX box ${host}: ${p}`); }); }
  dmx(values, to = this.to) { if (to) this.write(dmxPacket(values, to.universe, this.n = this.n % 255 + 1), to.host); }
  /* Where to send. A box keeps showing the last values it got, so the old one gets dark ones, a few times because packets may get lost. */
  target({ on, host, universe }, dark) { const old = this.to; if (old ? on && host === old.host && universe === old.universe : !on || !host) return;
    this.to = on && host ? { host, universe } : null; this.problem = ''; if (old && dark) for (const ms of [0, 30, 60]) setTimeout(() => this.dmx(dark, old), ms); }
  search(host) { const t = performance.now(), b = pollPacket(); if (!(t - this.asked < GONE)) this.since = t; this.asked = t; for (const h of new Set([...broadcasts(), ...(host ? [host] : [])])) this.write(b, h); }
  state() { const t = performance.now(); for (const [k, b] of this.found) if (t - b.at > GONE) this.found.delete(k); return { boxes: [...this.found.values()].map(({ name, host, universe }) => ({ name, host, universe })), problem: this.problem, deaf: !!this.deaf, early: t - this.since < 1500 }; }
}
module.exports = { ArtNet, PORT, dmxPacket, pollPacket, readReply };
