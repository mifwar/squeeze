// bun render.mjs [wide|vertical] [--still 1.5,3,8]   (needs ../dist: run `bun run build` at repo root first)
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { FPS, DURATION } from './scene/timeline.mjs';

const ROOT = new URL('.', import.meta.url).pathname;
const vertical = process.argv.includes('vertical');
const stillArg = process.argv.indexOf('--still');
const stills = stillArg > 0 ? process.argv[stillArg + 1].split(',').map(Number) : null;
const name = vertical ? 'squeeze-promo-vertical' : 'squeeze-promo';
const [W, H] = vertical ? [1080, 1920] : [1920, 1080];
const DPR = stills ? 1 : 2, WORKERS = 4, N = DURATION * FPS;
mkdirSync(join(ROOT, 'out'), { recursive: true });

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    if (path === '/sw.js') return new Response('', { status: 404 }); // no caching while rendering
    const f = Bun.file(path.startsWith('/promo/') ? join(ROOT, path.slice(7)) : join(ROOT, '../dist', path === '/' ? 'index.html' : path));
    return (await f.exists()) ? new Response(f) : new Response('', { status: 404 });
  },
});
const run = (cmd, args) => new Promise((res, rej) => spawn(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'] }).on('exit', (c) => (c ? rej(new Error(`${cmd} exited ${c}`)) : res())));

async function open() {
  const browser = await puppeteer.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
    args: ['--hide-scrollbars', '--font-render-hinting=none', '--force-color-profile=srgb', `--force-device-scale-factor=${DPR}`], protocolTimeout: 120000,
  });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('PAGE', e.message));
  await page.setViewport({ width: W, height: H, deviceScaleFactor: DPR });
  await page.goto(`http://localhost:${server.port}/promo/scene/index.html`);
  await page.waitForFunction('window.ready', { timeout: 60000 });
  return { browser, page };
}
async function chunk(i) {
  const a = Math.floor((N * i) / WORKERS), b = Math.floor((N * (i + 1)) / WORKERS);
  const { browser, page } = await open();
  await page.evaluate(async (n) => { for (let k = 0; k < n; k++) await window.seek(k, false); }, a);
  const part = join(ROOT, `out/${name}.part${i}.mp4`);
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'png', '-r', `${FPS}`, '-i', '-',
    '-vf', 'scale=out_range=tv:out_color_matrix=bt709', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-g', '60', '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', part], { stdio: ['pipe', 'inherit', 'inherit'] });
  const exit = new Promise((r) => ff.on('exit', r));
  const cdp = await page.createCDPSession();
  for (let n = a; n < b; n++) {
    await page.evaluate((k) => window.seek(k, true), n);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
    if (!ff.stdin.write(Buffer.from(data, 'base64'))) await new Promise((r) => ff.stdin.once('drain', r));
    if ((n - a) % 120 === 0) console.log(`worker ${i}: ${n - a}/${b - a}`);
  }
  ff.stdin.end();
  if (await exit) throw new Error(`ffmpeg worker ${i} failed`);
  await browser.close();
  return part;
}

if (stills) {
  const { browser, page } = await open();
  let k = 0;
  for (const s of stills) {
    const n = Math.round(s * FPS);
    await page.evaluate(async (a, b) => { for (let i = a; i < b; i++) await window.seek(i, false); await window.seek(b, true); }, k, n);
    k = n;
    await page.screenshot({ path: join(ROOT, `out/still-${vertical ? 'v-' : ''}${s}.png`) });
  }
  await browser.close();
} else {
  const parts = await Promise.all(Array.from({ length: WORKERS }, (_, i) => chunk(i)));
  const list = join(ROOT, `out/${name}.txt`);
  await Bun.write(list, parts.map((f) => `file '${f}'`).join('\n'));
  const music = join(ROOT, 'assets/music.wav');
  if (!existsSync(music)) throw new Error('run `bun music.mjs` first');
  const audio = ['-i', music, '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '256k', '-shortest', '-movflags', '+faststart'];
  const x264 = ['-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
  const src = ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list];
  await run('ffmpeg', [...src, ...audio, '-vf', `scale=${W}:${H}:flags=lanczos`, ...x264, '-crf', '15', join(ROOT, `out/${name}.mp4`)]);
  if (!vertical) await run('ffmpeg', [...src, ...audio, ...x264, '-crf', '17', join(ROOT, `out/${name}-4k.mp4`)]);
  await run('rm', ['-f', ...parts, list]);
}
server.stop(true);
process.exit(0);
