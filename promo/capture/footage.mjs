// Records real footage of mifwar.com in an isolated Chrome window -> assets/mifwar-tour.mov
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';

const dir = import.meta.dirname;
const out = `${dir}/../assets/mifwar-tour.mov`;
mkdirSync(`${dir}/../assets`, { recursive: true });
rmSync(out, { force: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: false,
  defaultViewport: null,
  args: ['--app=https://mifwar.com', '--window-size=1280,752', '--window-position=200,120', '--hide-scrollbars',
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion'],
  ignoreDefaultArgs: ['--enable-automation'],
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [page] = await browser.pages();
await sleep(3500);
const { ih, oh } = await page.evaluate(() => ({ ih: innerHeight, oh: outerHeight }));
// Keep the content area at exactly 1280x720 pt
const cdp = await page.createCDPSession();
const { windowId } = await cdp.send('Browser.getWindowForTarget');
await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: 1280, height: 720 + oh - ih } });
// Preload every route so the tour is smooth
for (const r of ['projects', 'uses', '']) { await page.goto(`https://mifwar.com/${r}`); await sleep(1500); }

await page.goto('https://mifwar.com/projects'); await sleep(1500);
for (let i = 0; i < 9; i++) { await page.keyboard.press('j'); await sleep(900); }
for (let i = 0; i < 9; i++) { await page.keyboard.press('k'); await sleep(60); }
await page.goto('https://mifwar.com/'); await sleep(2500);

const rec = spawn('swift', [`${dir}/record-window.swift`, String(browser.process().pid), '30', String(oh - ih), out]);
rec.stderr.pipe(process.stderr);
const exited = new Promise((r) => rec.on('exit', r));
await new Promise((res, rej) => {
  rec.stdout.on('data', (d) => { process.stdout.write(d); if (`${d}`.includes('RECORDING')) res(); if (`${d}`.includes('FAIL')) rej(new Error(`${d}`)); });
});
const go = async (href) => { await page.evaluate((h) => document.querySelector(`a[href="${h}"]`).click(), href); await sleep(900); };
const scroll = async (dist, ms) => {
  await page.mouse.move(820, 400);
  const n = Math.round(ms / 16);
  const ease = (x) => (1 - Math.cos(Math.PI * x)) / 2;
  let prev = 0;
  for (let i = 1; i <= n; i++) {
    const y = dist * ease(i / n);
    await page.mouse.wheel({ deltaY: y - prev });
    prev = y; await sleep(13);
  }
};
await sleep(5500);
await go('/projects'); await sleep(500);
for (let i = 0; i < 9; i++) { await page.keyboard.press('j'); await sleep(620); }
await sleep(400);
await go('/uses'); await sleep(500);
await scroll(2700, 6000); await sleep(400);
await scroll(-2700, 2500);
await go('/'); 
console.log('tour done');
await exited;
await browser.close();
console.log('wrote', out);
