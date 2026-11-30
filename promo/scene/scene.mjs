import { T, FPS, FACT_TIMES } from './timeline.mjs';

const V = innerHeight > innerWidth; // 9:16 cut
const W = innerWidth, H = innerHeight, K = V ? 2 : 1.5; // K: scale at which the app viewport exactly fills the frame
const $ = (s) => document.querySelector(s);
const stage = $('#stage'), frame = $('#app');
stage.classList.toggle('v', V);
const IW = W / K, TALL = 1500;
Object.assign(frame.style, { width: `${IW}px`, height: `${TALL}px` });

// ---------- easing ----------
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const p = (t, a, b) => clamp((t - a) / (b - a));
const out = (x) => 1 - (1 - x) ** 4;
const inOut = (x) => (x < 0.5 ? 8 * x ** 4 : 1 - (-2 * x + 2) ** 4 / 2);
const back = (x) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;
const mix = (a, b, x) => a + (b - a) * x;
const reveal = (el, t, a, z = 1e9) => { // masked slide in / out
  const y = t < z ? 110 * (1 - out(p(t, a, a + 0.75))) : -110 * inOut(p(t, z, z + 0.4));
  el.style.transform = `translateY(${y}%)`;
};

// ---------- real app ----------
const run = await (await fetch('/promo/assets/run.json')).json();
const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
localStorage.setItem('squeeze-theme', 'light');
await new Promise((r) => { frame.onload = r; frame.src = '/'; });
const doc = frame.contentDocument, win = frame.contentWindow;
const a$ = (s) => doc.querySelector(s);
doc.head.insertAdjacentHTML('beforeend', `<style>
  ::-webkit-scrollbar{display:none} html{scrollbar-width:none}
  .compare-stage > video{display:none!important}
  img.compare-video{border:1px solid var(--border);border-radius:var(--radius-md);max-height:320px}
  .compare-player.expanded img.compare-video{border:0}
  .__press{transform:scale(.97)!important}
  .compare-scrubber{pointer-events:none}
</style>`);
while (!a$('.pill-status.ready')) await raf();
const blob = await (await fetch('/promo/assets/mifwar-tour.mov')).blob();
const file = new win.File([blob], 'mifwar-tour.mov', { type: 'video/quicktime' });
const imgO = doc.createElement('img'), imgC = doc.createElement('img');
imgO.className = 'compare-video original'; imgC.className = 'compare-video compressed';
a$('#compare-compressed').after(imgC); imgC.after(imgO);

async function dropFile() {
  const dt = new win.DataTransfer(); dt.items.add(file);
  win.dispatchEvent(new win.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  while (a$('#btn-compress').disabled || a$('#file-bar').classList.contains('hidden')) await raf();
}
function startCompress() { // replay of the measured run, 1:1 in time
  a$('#btn-compress').disabled = true; a$('#btn-cancel').classList.remove('hidden'); a$('#progress-area').classList.remove('hidden');
}
async function showResult() {
  a$('#btn-compress').disabled = false; a$('#btn-cancel').classList.add('hidden'); a$('#progress-area').classList.add('hidden');
  const set = (s, v) => { a$(s).textContent = v; };
  set('#savings-pill', run.savings); set('#result-summary', run.summary); set('#result-timing', run.timing);
  set('#bar-orig-val', run.orig); set('#bar-comp-val', run.comp); set('#download-label', run.download); set('#player-spec', run.spec);
  a$('#btn-mute').classList.add('muted'); a$('#btn-mute').disabled = true;
  const fill = a$('#bar-comp-fill'); fill.style.width = '100%';
  a$('#result-card').classList.remove('hidden');
  win.dispatchEvent(new win.Event('resize'));
  void fill.offsetWidth; await raf();
  fill.style.width = `${(100 - parseFloat(run.savings.slice(1))).toFixed(1)}%`;
}
const click = (s) => a$(s).click();
let yOff = 0; // document y hidden above the iframe viewport (used while expanded)
async function expand(on) {
  if (on) { yOff = Math.round(cam.fy - cam.sy / cam.s); frame.style.height = `${H / K}px`; win.scrollTo(0, yOff); }
  click('#btn-expand');
  if (!on) { yOff = 0; frame.style.height = `${TALL}px`; win.scrollTo(0, 0); }
  await raf();
}
const press = [];
const clickAt = (t, s, fn) => { press.push([t, s]); return [t, fn ?? (() => click(s))]; };
const seg = (n, v) => `[data-segmented="${n}"] [data-value="${v}"]`;
const events = [
  [T.drop - 0.45, () => win.dispatchEvent(new win.DragEvent('dragenter', { cancelable: true, dataTransfer: new win.DataTransfer() }))],
  [T.drop, dropFile],
  clickAt(T.compress, '#btn-compress', startCompress),
  [T.result, showResult],
  clickAt(T.play, '#btn-play', () => a$('#btn-play').classList.add('playing')),
  clickAt(T.expand, '#btn-expand', () => expand(true)),
  clickAt(T.pause, '#btn-play', () => a$('#btn-play').classList.remove('playing')),
  clickAt(T.collapse, '#btn-expand', () => expand(false)),
  clickAt(T.theme, '#theme-toggle'),
  clickAt(T.custom, seg('mode', 'custom')),
  clickAt(T.quality, seg('quality', 'medium')),
  clickAt(T.res, seg('res', '1080')),
  clickAt(T.hevc, seg('codec', 'hevc')),
  clickAt(T.av1, seg('codec', 'av1')),
  clickAt(T.mute, seg('audio', 'mute')),
].sort((x, y) => x[0] - y[0]);

// CSS transitions/animations inside the app run on the promo clock, not wall time.
const born = new WeakMap();
function tickAnimations(t) {
  for (const an of doc.getAnimations()) {
    if (!born.has(an)) { born.set(an, t - (Math.abs(t - T.expand) < 0.02 ? 0.1 : 0)); an.pause(); } // head start on expand: its first frame is fully transparent
    const ms = (t - born.get(an)) * 1000;
    const end = an.effect.getComputedTiming().endTime;
    if (ms >= end) an.finish(); else an.currentTime = ms;
  }
}

// ---------- camera: document point (fx, fy) sits at screen point (sx, sy) at scale s ----------
const AX = V ? 540 : 1310, AY = V ? 1190 : 540;
const S = (w, v) => (V ? v : w);
const mid = (sel) => { const r = a$(sel).getBoundingClientRect(); return r.top + r.height / 2 + yOff; };
let cam = { fx: IW / 2, fy: 330, sx: AX, sy: AY, s: S(1.5, 1.85) };
const moves = [
  // the shot drifts in on the workspace while it encodes, then falls to the result
  { a: T.compress + 0.2, b: T.compress + 3, to: () => ({ fy: mid('#progress-area') - S(70, 200), s: S(1.75, 1.95) }) },
  { a: T.result, b: T.result + 1.1, to: () => ({ fy: mid('.size-compare') + S(60, 90), s: S(1.62, 1.95) }) },
  { a: T.play - 1.1, b: T.play - 0.2, to: () => ({ fy: mid('#compare-player'), s: S(1.4, 1.95) }) },
  { a: T.expand - 1.1, b: T.expand - 0.1, to: () => ({ sx: W / 2, sy: H / 2, s: K, fy: mid('#compare-player') }) },
  { a: T.pause + 0.3, b: T.pause + 1.5, to: () => ({ fx: S(700, 290), fy: yOff + S(375, 455), s: S(2.75, 4.4) }) },
  { a: T.collapse - 1, b: T.collapse - 0.15, to: () => ({ fx: IW / 2, fy: yOff + H / K / 2, s: K }) },
  { a: T.collapse + 0.02, b: T.theme - 0.1, to: () => ({ fx: IW / 2, fy: S(330, 300), sx: AX, sy: AY, s: S(1.45, 1.85) }) },
  { a: T.custom, b: T.custom + 0.9, to: () => ({ fy: S(400, 470), s: S(1.5, 1.8) }) },
];
let active = null;
function updateCam(t) {
  const m = moves.find((m) => t >= m.a && !m.done);
  if (m && active !== m) { active = m; m.from = { ...cam }; m.dest = m.to(); }
  if (active) {
    const x = inOut(p(t, active.a, active.b));
    for (const k in active.dest) cam[k] = mix(active.from[k], active.dest[k], x);
    if (x >= 1) active.done = true;
  }
}
const toScreen = (x, y) => [cam.sx + (x - cam.fx) * cam.s, cam.sy + (y - cam.fy) * cam.s];
const at = (sel) => {
  if (Array.isArray(sel)) return sel;
  const r = a$(sel).getBoundingClientRect();
  return toScreen(r.left + r.width * 0.55, r.top + yOff + r.height * 0.6);
};

// ---------- cursor: [arrive time, target, travel seconds] ----------
const path = [
  [0, [S(420, 200), S(1250, 2050)], 0.1],
  [T.drop - 0.1, '#drop-target', 1.25],
  [T.compress - 0.15, '#btn-compress', 0.9],
  [T.compress + 1.4, S([700, 1010], [960, 1750]), 1],
  [T.play - 0.15, '#btn-play', 0.8],
  [T.play + 0.9, '.compare-handle', 0.6],
  [T.expand - 0.15, '#btn-expand', 0.6],
  [T.expand + 0.9, '.compare-handle', 0.6],
  [T.pause - 0.15, '#btn-play', 0.5],
  [T.pause + 1, '.compare-handle', 0.6],
  [T.collapse - 0.12, '#btn-expand', 0.7],
  [T.theme - 0.12, '#theme-toggle', 0.75],
  [T.custom - 0.06, seg('mode', 'custom'), 0.4],
  [T.quality - 0.06, seg('quality', 'medium'), 0.4],
  [T.res - 0.06, seg('res', '1080'), 0.4],
  [T.hevc - 0.06, seg('codec', 'hevc'), 0.4],
  [T.av1 - 0.06, seg('codec', 'av1'), 0.36],
  [T.mute - 0.06, seg('audio', 'mute'), 0.4],
];
function cursorAt(t) {
  let i = 0;
  while (i + 1 < path.length && t >= path[i + 1][0] - path[i + 1][2]) i++;
  const tgt = (e) => e[1] === '#drop-target' ? at(a$('#dropzone').classList.contains('hidden') ? '#file-bar' : '#dropzone') : at(e[1]);
  const b = tgt(path[i]);
  const x = inOut(p(t, path[i][0] - path[i][2], path[i][0]));
  if (x >= 1 || i === 0) return b;
  const c = tgt(path[i - 1]);
  const arc = Math.sin(x * Math.PI) * -0.06 * Math.hypot(b[0] - c[0], b[1] - c[1]);
  return [mix(c[0], b[0], x), mix(c[1], b[1], x) + arc];
}

// ---------- split divider ----------
const splitKeys = [[T.play + 0.95, 50], [T.play + 1.9, 22], [T.play + 2.35, 64], [T.expand + 0.95, 64], [T.expand + 1.9, 24], [T.pause - 0.6, 72], [T.pause + 1.1, 72], [T.pause + 2.4, 38], [T.pause + 3.3, 56]];
function splitAt(t) {
  if (t <= splitKeys[0][0]) return 50;
  for (let i = 1; i < splitKeys.length; i++) if (t < splitKeys[i][0])
    return mix(splitKeys[i - 1][1], splitKeys[i][1], (1 - Math.cos(Math.PI * p(t, splitKeys[i - 1][0], splitKeys[i][0]))) / 2);
  return splitKeys.at(-1)[1];
}

// ---------- captions ----------
const caps = [
  { a: T.app + 0.2, z: T.compress - 0.35, l: ['Drop a', 'video.'], s: ['MP4 · MOV · WebM · MKV'] },
  { a: T.compress + 0.3, z: T.compress + 2.9, l: ['Actual', 'speed.'], s: ['This clip is not sped up.', 'Encoded by WebCodecs.'] },
  { a: T.compress + 3.1, z: T.result - 0.4, l: ['Never', 'uploaded.'], s: ['Compressed on your device.'] },
  { a: T.result + 0.15, z: T.play - 1, l: ['<span class="good">86.7%</span>', 'smaller.'], s: ['Same 2560 × 1440.', '23.96 MB → 3.19 MB'] },
  { a: T.play - 0.6, z: T.expand - 1.2, l: ['Drag to', 'compare.'], s: ['Both videos play in sync.'] },
  { a: T.collapse + 0.4, z: T.custom, l: ['Light', 'or dark.'], s: ['Follows your system.'] },
  { a: T.custom + 0.3, z: T.facts - 0.45, l: ['Custom', 'settings.'], s: ['H.264 · HEVC · VP9 · AV1', 'Codecs vary by browser.'] },
];
for (const c of caps) {
  c.el = document.createElement('div'); c.el.className = 'cap';
  c.el.innerHTML = `<h2>${c.l.map((x) => `<span class="ln"><i>${x}</i></span>`).join('')}</h2><p>${c.s.map((x) => `<span class="ln"><i>${x}</i></span>`).join('')}</p>`;
  $('#caps').append(c.el); c.lines = [...c.el.querySelectorAll('i')];
}
$('#facts').innerHTML = [
  ['Runs on your device', 'your video is never uploaded'],
  ['Works offline', 'after the first visit'],
  ['Android share sheet', 'once the app is installed'],
  ['Open source', 'MIT, on GitHub'],
  ['Free', 'no account, no watermark'],
].map(([k, v]) => `<div class="fact"><div class="k"><span class="ln"><i>${k}</i></span></div><div class="v"><span class="ln"><i>${v}</i></span></div></div>`).join('');
const facts = [...document.querySelectorAll('.fact')];

// ---------- hook + logo ----------
const BW = V ? 940 : 1180, BX = (W - BW) / 2, BY = V ? 1140 : 898, BH = V ? 110 : 84;
const ORIG = 23.96, COMP = 3.19, MS = V ? 210 : 190; // MS: logo size
const setHook = (t) => {
  const live = t < T.app + 1;
  for (const s of ['#hook', '#block', '#chev-l', '#chev-r', '#mark', '#word', '#tag']) $(s).style.visibility = live ? '' : 'hidden';
  if (!live) return;
  // ratio after each beat: three presses
  const steps = [1, 0.6, 0.32, COMP / ORIG];
  let ratio = 1;
  T.squeeze.forEach((s, i) => { if (t >= s) ratio = mix(steps[i], steps[i + 1], back(p(t, s, s + 0.32))); });
  ratio = Math.max(ratio, 0.1);
  const shown = Math.max(COMP, ORIG * ratio);
  $('#h-size').textContent = `${(t >= T.squeeze[2] + 0.2 ? COMP : shown).toFixed(2)} MB`;
  const pct = (1 - shown / ORIG) * 100;
  $('#h-pct').textContent = t < T.squeeze[0] ? '' : `−${t >= T.squeeze[2] + 0.2 ? '86.7' : pct.toFixed(1)}%`;

  const outT = inOut(p(t, T.logo - 0.35, T.logo + 0.35));
  const hook = $('#hook');
  hook.style.opacity = 1 - p(t, T.logo - 0.35, T.logo + 0.1);
  hook.style.transform = `translateY(${-40 * outT}px) scale(${mix(1 + 0.012 * p(t, 0, 4), 0.96, outT)})`;

  // the size bar becomes the logo
  const m = inOut(p(t, T.logo - 0.3, T.logo + 0.45));
  const cx = W / 2, cy = mix(BY + BH / 2, V ? H / 2 - 200 : H / 2 - 110, m);
  const w = mix(BW * ratio, MS, m), h = mix(BH, MS, m);
  const block = $('#block');
  Object.assign(block.style, { left: `${cx - w / 2}px`, top: `${cy - h / 2}px`, width: `${w}px`, height: `${h}px`, borderRadius: `${mix(14, MS * 112 / 512, m)}px` });
  // chevrons press from outside, then land inside the mark
  const inX = out(p(t, 1.2, 1.8));
  const gap = mix(190, 40, inX) - (T.squeeze.some((s) => t >= s && t < s + 0.16) ? 22 : 0);
  const cw = 40, chH = cw * 84 / 44;
  const land = inOut(p(t, T.logo, T.logo + 0.5));
  for (const [el, dir] of [[$('#chev-l'), -1], [$('#chev-r'), 1]]) {
    const ox = cx + dir * (w / 2 + gap) - cw / 2;
    const ix = cx + dir * MS * 46 / 512 * 1.02 - cw / 2;
    const sc = mix(1, MS / 512 * 44 / cw, land);
    el.style.left = `${mix(ox, ix, land)}px`; el.style.top = `${cy - chH / 2}px`; el.style.transform = `scale(${sc})`;
    el.style.opacity = inX * (1 - p(t, T.logo + 0.12, T.logo + 0.3));
  }
  // mark lines
  const mk = $('#mark'), on = t >= T.logo + 0.45;
  block.style.opacity = on ? 0 : 1;
  const r = $('#mark-rect'), L = 2 * (304 + 216);
  r.style.strokeDasharray = L; r.style.strokeDashoffset = L * (1 - inOut(p(t, T.logo + 0.15, T.logo + 0.75)));
  const ch = p(t, T.logo + 0.12, T.logo + 0.3), slide = 46 * (1 - out(p(t, T.logo + 0.1, T.logo + 0.6)));
  $('#mark-l').style.opacity = $('#mark-r').style.opacity = ch;
  $('#mark-l').setAttribute('transform', `translate(${-slide} 0)`); $('#mark-r').setAttribute('transform', `translate(${slide} 0)`);
  mk.querySelector('.bg').style.opacity = on ? 1 : 0;

  // lockup, then match-move into the app's own brand mark
  const g = inOut(p(t, T.app - 0.35, T.app + 0.55));
  const side = inOut(p(t, T.word - 0.1, T.word + 0.4));
  const wordEl = $('#word'); const fs = V ? 160 : 170; wordEl.style.fontSize = `${fs}px`;
  const ww = wordEl.offsetWidth - fs * 0.12, gapW = 44;
  const lx = mix(cx - MS / 2, cx - (MS + gapW + ww) / 2, side);
  const ly = cy - MS / 2;
  const br = a$('.brand-mark').getBoundingClientRect();
  const [bx, by] = toScreen(br.left, br.top);
  // The header mark is drawn differently from the favicon (smaller glyph, rounder box): morph so the hand-off is identical.
  const u = 512 / 28, o = 6 * u, M = (fav, app) => mix(fav, o + app * u, g), D = (fav, app) => mix(fav, app * u, g);
  const set = (el, at) => { for (const k in at) el.setAttribute(k, at[k]); };
  set(mk.querySelector('.bg'), { rx: D(112, 8) });
  set(r, { x: M(104, 2), y: M(148, 3.5), width: D(304, 12), height: D(216, 9), rx: D(44, 2.2), 'stroke-width': D(32, 1.5) });
  const chev = (x0, x1, a0, a1) => ({ d: `M${M(x0, a0)} ${M(214, 6.5)}L${M(x1, a1)} ${M(256, 8)}L${M(x0, a0)} ${M(298, 9.5)}`, 'stroke-width': D(30, 1.4) });
  set($('#mark-l'), chev(188, 232, 5.5, 7.25)); set($('#mark-r'), chev(324, 280, 10.5, 8.75));
  a$('.brand-mark').style.visibility = t < T.app + 0.6 ? 'hidden' : '';
  const size = mix(MS, br.width * cam.s, g);
  mk.style.transform = `translate(${mix(lx, bx, g)}px,${mix(ly, by, g)}px) scale(${size / 100})`;
  mk.style.visibility = t < T.logo + 0.1 || t >= T.app + 0.6 ? 'hidden' : '';
  wordEl.style.left = `${cx - (MS + gapW + ww) / 2 + MS + gapW}px`; wordEl.style.top = `${cy - fs * 0.57}px`;
  reveal(wordEl.querySelector('i'), t, T.word + 0.28, T.app - 0.45);
  const tag = $('#tag'); tag.style.fontSize = V ? '66px' : '56px';
  Object.assign(tag.style, { left: 0, width: `${W}px`, textAlign: 'center', top: `${cy + MS / 2 + (V ? 90 : 64)}px` });
  [...tag.querySelectorAll('i')].forEach((el, i) => reveal(el, t, T.tag + i * 0.09, T.app - 0.5));
  frame.style.opacity = p(t, T.app - 0.1, T.app + 0.55);
};

// ---------- per-frame ----------
let evI = 0, done = [];
const img = async (el, src) => { if (el.dataset.s === src) return; el.dataset.s = src; el.src = src; await el.decode().catch(() => {}); };
const pad = (n) => String(n).padStart(4, '0');
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

window.seek = async (n, paint) => {
  const t = n / FPS;
  let fired = false;
  while (evI < events.length && t >= events[evI][0] - 1e-6) { await events[evI++][1](); fired = true; }
  if (fired) await raf();
  tickAnimations(t);
  updateCam(t);

  for (const [pt, s] of press) a$(s).classList.toggle('__press', t >= pt - 0.05 && t < pt + 0.1);
  // measured progress log, 1:1
  if (t >= T.compress && t < T.result) {
    const ms = (t - T.compress) * 1000; let e = run.log[0];
    for (const x of run.log) { if (x.t > ms) break; e = x; }
    a$('#progress-stage').textContent = e.stage; a$('#progress-stats').textContent = e.stats; a$('#progress-fill').style.transform = e.fill;
  }
  // compare player
  if (t >= T.result && t < T.theme) {
    const clip = clamp(t - T.play, 0, T.pause - T.play), dur = 30.74, cur = 14 + clip;
    const k = pad(Math.min(369, Math.floor(clip * FPS + 1e-6) + 1));
    if (paint) await Promise.all([img(imgO, `/promo/assets/frames/o/${k}.jpg`), img(imgC, `/promo/assets/frames/c/${k}.jpg`)]);
    const sc = a$('#compare-scrubber'); sc.value = cur / dur * 100; sc.style.setProperty('--pct', `${cur / dur * 100}%`);
    a$('#compare-time').textContent = `${mmss(cur)} / ${mmss(dur)}`;
    const sp = splitAt(t); a$('#compare-stage').style.setProperty('--split', `${sp}%`);
  }
  // stage follows the app's live theme colour
  const dark = t >= T.theme && t < T.end;
  stage.classList.toggle('dark', dark);
  stage.style.background = win.getComputedStyle(doc.body).backgroundColor;

  frame.style.transform = `translate(${cam.sx - cam.fx * cam.s}px,${cam.sy - (cam.fy - yOff) * cam.s}px) scale(${cam.s})`;
  if (paint && t < T.logo + 0.2) await img($('#h-img'), `/promo/assets/frames/h/${pad(Math.min(360, n + 1))}.jpg`);
  setHook(t);
  if (t >= T.app + 1) frame.style.opacity = 1 - p(t, T.facts - 0.45, T.facts - 0.05);

  for (const c of caps) {
    c.el.style.visibility = t >= c.a && t < c.z + 0.6 ? '' : 'hidden';
    c.lines.forEach((el, i) => reveal(el, t, c.a + i * 0.07, c.z + i * 0.03));
  }
  facts.forEach((f, i) => {
    const a = FACT_TIMES[i], z = T.end - 0.5 + i * 0.04;
    f.style.setProperty('--l', out(p(t, a - 0.1, a + 0.7)) * (1 - inOut(p(t, z, z + 0.4))));
    f.querySelectorAll('i').forEach((el, j) => reveal(el, t, a + j * 0.1, z));
  });
  $('#facts').style.visibility = t > T.facts - 0.2 && t < T.end + 0.2 ? '' : 'hidden';

  const end = $('#end'); end.style.visibility = t >= T.end ? '' : 'hidden';
  end.style.clipPath = `inset(${50 * (1 - inOut(p(t, T.end, T.end + 0.5)))}% 0)`;
  const e0 = T.end + 0.25;
  end.querySelector('svg').style.transform = `scale(${t < e0 ? 0 : back(p(t, e0, e0 + 0.5))})`;
  [...end.querySelectorAll('i')].forEach((el, i) => reveal(el, t, e0 + 0.2 + i * 0.25));

  if (V) { // vertical: captions sit on a plate so the app can scroll underneath
    const plate = $('#plate');
    plate.style.setProperty('--bg', stage.style.background);
    plate.style.opacity = t < T.app + 0.6 || t >= T.facts - 0.1 ? 0 : 1 - p(t, T.expand - 1.1, T.expand - 0.7) * (1 - p(t, T.collapse + 0.05, T.collapse + 0.45));
  }

  // comparison labels ride the divider
  const [dx] = toScreen(a$('#compare-divider').getBoundingClientRect().left, 0);
  const lo = p(t, T.pause + 1, T.pause + 1.4) * (1 - p(t, T.collapse - 1.1, T.collapse - 0.8));
  $('#lab-o').style.cssText = `right:${W - dx + 26}px;opacity:${lo}`;
  $('#lab-c').style.cssText = `left:${dx + 26}px;opacity:${lo}`;

  const [x, y] = cursorAt(t);
  const pr = press.some(([pt]) => t >= pt - 0.07 && t < pt + 0.09);
  const cur = $('#cursor');
  cur.style.transform = `translate(${x}px,${y}px) scale(${pr ? 0.84 : 1})`;
  cur.style.opacity = p(t, T.app + 0.15, T.app + 0.4) * (1 - p(t, T.mute + 0.3, T.mute + 0.5))
    * (1 - p(t, T.compress + 1, T.compress + 1.3) * (1 - p(t, T.play - 1, T.play - 0.8)));
  const chip = $('#chip'), dz = p(t, T.drop - 0.04, T.drop + 0.18);
  chip.style.transform = `translate(${x + 26}px,${y + 22}px) scale(${mix(1, 0.6, dz)})`;
  chip.style.opacity = p(t, T.app + 0.15, T.app + 0.4) * (1 - dz);
  if (paint) await raf();
};
window.ready = true;
