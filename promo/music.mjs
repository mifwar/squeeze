// Original soundtrack, synthesized from scratch and locked to scene/timeline.mjs -> assets/music.wav
import { writeFileSync } from 'node:fs';
import { T, DURATION, CLICKS, FACT_TIMES } from './scene/timeline.mjs';

const SR = 48000, N = SR * DURATION, TAU = Math.PI * 2;
const bus = () => [new Float32Array(N), new Float32Array(N)];
const dry = bus(), duck = bus(), send = bus();
const f = (m) => 440 * 2 ** ((m - 69) / 12);
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const add = (t, len, fn, { g = 1, pan = 0, to = dry, rev = 0 } = {}) => {
  const s = Math.round(t * SR), L = g * Math.cos((pan + 1) * Math.PI / 4), R = g * Math.sin((pan + 1) * Math.PI / 4);
  for (let i = 0, n = len * SR; i < n && s + i < N; i++) {
    if (s + i < 0) continue;
    const v = fn(i / SR, i); to[0][s + i] += v * L; to[1][s + i] += v * R;
    if (rev) { send[0][s + i] += v * L * rev; send[1][s + i] += v * R * rev; }
  }
};
const lp = (hz) => { let y = 0; return (x, h = hz) => (y += (1 - Math.exp(-TAU * h / SR)) * (x - y)); };

// ---- instruments ----
const kicks = [];
const kick = (t, g = 0.66) => { kicks.push(t); let ph = 0; add(t, 0.32, (x) => { ph += TAU * (46 + 110 * Math.exp(-x * 38)) / SR; return Math.sin(ph) * Math.exp(-x * 11) * Math.min(1, x * 900); }, { g }); };
const hat = (t, g = 0.06, d = 60) => { let z = 0; add(t, 0.12, (x) => { const n = rnd(), o = n - z; z = n; return o * Math.exp(-x * d); }, { g, pan: 0.2, rev: 0.1 }); };
const rim = (t, g = 0.16) => { const l = lp(4200); add(t, 0.18, (x) => l(rnd() * Math.exp(-x * 30) + Math.sin(TAU * 420 * x) * Math.exp(-x * 45)), { g, pan: -0.12, rev: 0.45 }); };
const pluck = (t, m, g = 0.12, pan = 0, d = 5, bright = 1) => { const w = TAU * f(m); add(t, 1.4, (x) => Math.sin(w * x + bright * 1.6 * Math.exp(-x * 14) * Math.sin(w * 2 * x)) * Math.exp(-x * d) * Math.min(1, x * 600), { g: g * 1.35, pan, rev: 0.5 }); };
const bass = (t, m, len, g = 0.29) => { const w = f(m), l = lp(320); add(t, len, (x) => l(2 * ((w * x) % 1) - 1, 160 + 420 * Math.exp(-x * 9)) * Math.min(1, x * 200) * Math.min(1, (len - x) * 40), { g, to: duck }); };
const pad = (t, notes, len, g = 0.05, hz = 900, hz2 = hz) => notes.forEach((m, k) => [-6, 5].forEach((c, j) => {
  const w = f(m) * 2 ** (c / 1200), l = lp(hz), l2 = lp(hz), o = k * 0.37 + j * 0.5;
  add(t, len + 0.8, (x) => { const h = hz + (hz2 - hz) * Math.min(1, x / len); return l2(l(2 * ((w * x + o) % 1) - 1, h), h) * Math.min(1, x / 0.25) * Math.min(1, (len + 0.8 - x) / 0.8); }, { g, pan: j ? 0.6 : -0.6, to: duck, rev: 0.25 });
}));
const impact = (t, g = 0.7) => { let ph = 0; const l = lp(700); add(t, 1.8, (x) => { ph += TAU * (34 + 50 * Math.exp(-x * 9)) / SR; return Math.sin(ph) * Math.exp(-x * 2.6) + l(rnd()) * 0.5 * Math.exp(-x * 7); }, { g, rev: 0.4 }); };
const riser = (t, len, g = 0.1) => { let z = 0; const l = lp(400); add(t, len, (x) => { const k = x / len, n = l(rnd(), 300 + 6000 * k * k); const o = n - z; z = n * 0.6; return o * k * k; }, { g, rev: 0.4 }); };
const click = (t, g = 0.7) => { // tactile UI press
  const l = lp(6500); add(t - 0.004, 0.06, (x) => l(rnd()) * Math.exp(-x * 240) + 0.5 * Math.sin(TAU * 1450 * x) * Math.exp(-x * 130), { g, rev: 0.12 });
  add(t + 0.055, 0.04, (x) => Math.sin(TAU * 2100 * x) * Math.exp(-x * 190), { g: g * 0.22, rev: 0.1 }); };
const press = (t, i) => { // the squeeze: a damped mechanical clamp, pitch rising as it compresses
  const base = [70, 84, 104][i]; let ph = 0; const l = lp(1500 + i * 900);
  add(t, 0.5, (x) => { ph += TAU * (base + 60 * Math.exp(-x * 30)) / SR; return Math.sin(ph) * Math.exp(-x * 9) + l(rnd()) * 0.55 * Math.exp(-x * 34); }, { g: 0.75, rev: 0.35 });
  for (let k = 0; k < 5; k++) add(t + k * 0.034, 0.02, (x) => rnd() * Math.exp(-x * 400), { g: 0.16, rev: 0.2 }); };

// ---- score (Am9 · Fmaj9 · Cmaj9 · G6), one chord per bar ----
const CH = [[57, 60, 64, 67, 71], [53, 57, 60, 64, 67], [48, 55, 59, 62, 64], [55, 59, 62, 64, 69]];
const ROOT = [33, 29, 36, 31];
const ch = (t) => Math.floor(t / 2 + 1e-6) % 4;
const arp = (t0, t1, g, step = 0.25, bright = 1) => { const pat = [0, 2, 4, 1, 3, 2, 4, 3]; let k = 0; for (let t = t0; t < t1 - 1e-6; t += step, k++) pluck(t, CH[ch(t)][pat[k % 8]] + 12, g * (k % 4 ? 0.75 : 1), Math.sin(k * 1.9) * 0.55, 6, bright); };
const groove = (t0, t1, { k = 1, h = 1, r = 1, b = 1 } = {}) => {
  for (let t = t0; t < t1 - 1e-6; t += 0.5) {
    if (k) kick(t); if (h) { hat(t + 0.25, 0.14, 45); hat(t + 0.125, 0.05); hat(t + 0.375, 0.06); }
    if (r && Math.round(t * 2) % 2) rim(t);
    if (b) { bass(t + 0.125, ROOT[ch(t)], 0.11); bass(t + 0.25, ROOT[ch(t)], 0.2); if (Math.round(t * 2) % 4 === 3) bass(t + 0.375, ROOT[ch(t)] + 12, 0.1, 0.22); }
  }
};
const pads = (t0, t1, g, hz, hz2) => { for (let t = t0; t < t1 - 1e-6;) { const e = Math.min(t1, (Math.floor(t / 2 + 1e-6) + 1) * 2); pad(t, CH[ch(t)], e - t, g, hz, hz2); t = e; } };

// 0-4 hook: near silence, then three presses
[0, 0.5, 1, 1.5].forEach((t, i) => pluck(t, [69, 76, 71, 72][i], 0.13, i % 2 ? 0.3 : -0.3, 3.2, 0.5));
pad(0, [57, 64], 2, 0.022, 420);
T.squeeze.forEach(press); riser(3.1, 0.9, 0.16);
// 4-6.5 logo
impact(T.logo); pads(4, 6.5, 0.045, 1100, 700); [0, 0.5, 0.75, 1, 1.5, 2].forEach((d, i) => pluck(T.logo + d, [72, 76, 79, 83, 79, 76][i], 0.12, i % 2 ? 0.4 : -0.4, 3));
// 6.5-10 drop the file
pads(6.5, 10, 0.035, 700, 1000); arp(6.5, 10, 0.075, 0.5, 0.6); for (let t = 8; t < 10; t += 0.5) { kick(t, 0.6); hat(t + 0.25, 0.05); }
add(T.drop, 0.4, (x) => Math.sin(TAU * (190 + 160 * Math.exp(-x * 30)) * x) * Math.exp(-x * 16), { g: 0.5, rev: 0.3 });
// 10-16 encode: opens up as the bar fills
pads(10, 16, 0.035, 500, 1500); arp(10, 13, 0.08, 0.25, 0.7); arp(13, 16, 0.1, 0.125, 1.1); groove(10, 15, { r: 0, b: 0 }); for (let t = 12; t < 15.5; t += 0.5) bass(t, ROOT[ch(t)], 0.4, 0.22); riser(13.5, 2.5, 0.22);
for (let t = 15; t < 16; t += 0.125) rim(t, 0.05 + 0.1 * (t - 15));
// 16-25.5 result + compare
impact(T.result, 0.75); groove(16, 25.5); pads(16, 25.5, 0.045, 1300); arp(16, 25.5, 0.085);
// 25.5-29.5 zoom: drums out, air in
impact(T.pause, 0.4); pads(25.5, 29.5, 0.05, 500, 1600); arp(26, 29.5, 0.09, 0.5, 0.4); riser(28, 1.5, 0.16);
// 29.5-35 theme + controls
kick(T.collapse); impact(T.theme, 0.6); groove(30.5, 35); pads(29.5, 35, 0.04, 1000); arp(30.5, 35, 0.07, 0.25, 0.8);
// 35-40 facts, one hit per line
groove(35, 39.5); pads(35, 40, 0.05, 1400); arp(35, 39.5, 0.09, 0.25, 1.1);
FACT_TIMES.forEach((t, i) => { pluck(t, [69, 72, 76, 79, 83][i], 0.2, 0, 3); pluck(t, [81, 84, 88, 91, 95][i], 0.07, 0.3, 4); });
riser(38.5, 1.5, 0.2);
// 40-44 end card
impact(T.end, 0.8); pad(40, [45, 57, 60, 64, 67, 71], 2.6, 0.045, 1200, 300); [0, 0.5, 0.75, 1, 1.5].forEach((d, i) => pluck(T.end + d, [69, 76, 79, 83, 88][i], 0.14, i % 2 ? 0.35 : -0.35, 2.2));
CLICKS.forEach((t) => click(t));

// ---- mix: sidechain, reverb, soft clip ----
const sc = new Float32Array(N).fill(1);
for (const k of kicks) for (let i = 0; i < 0.26 * SR; i++) { const j = Math.round(k * SR) + i; if (j < N) sc[j] = Math.min(sc[j], 0.35 + 0.65 * (i / (0.26 * SR)) ** 1.3); }
const reverb = (x, off) => {
  const out = new Float32Array(N);
  for (const [d, g] of [[1557, 0.82], [1617, 0.815], [1491, 0.825], [1422, 0.83], [1277, 0.835], [1356, 0.83]]) {
    const n = d + off, buf = new Float32Array(n); let i = 0, l = 0;
    for (let k = 0; k < N; k++) { const y = buf[i]; l += 0.45 * (y - l); buf[i] = x[k] + l * g; i = (i + 1) % n; out[k] += y / 6; }
  }
  for (const d of [225, 556, 441]) { const n = d + off, buf = new Float32Array(n); let i = 0; for (let k = 0; k < N; k++) { const b = buf[i], y = b - out[k]; buf[i] = out[k] + b * 0.5; out[k] = y; i = (i + 1) % n; } }
  return out;
};
const pcm = Buffer.alloc(44 + N * 4);
const ch2 = [0, 1].map((c) => { const r = reverb(send[c], c * 23); let hp = 0; return Float32Array.from(r, (v, i) => { const x = dry[c][i] + duck[c][i] * sc[i] + v * 0.55; hp += 0.003 * (x - hp); return Math.tanh((x - hp) * 1.15); }); });
let peak = 0; for (const c of ch2) for (const v of c) peak = Math.max(peak, Math.abs(v));
pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + N * 4, 4); pcm.write('WAVEfmt ', 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22); pcm.writeUInt32LE(SR, 24); pcm.writeUInt32LE(SR * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) { const fade = Math.min(1, (N - i) / (SR * 0.9)); for (const c of [0, 1]) pcm.writeInt16LE(Math.round(ch2[c][i] / peak * 0.89 * fade * 32767), 44 + i * 4 + c * 2); }
writeFileSync(new URL('./assets/music.wav', import.meta.url).pathname, pcm);
