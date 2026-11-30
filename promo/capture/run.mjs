// Runs the footage through the live app, OFFLINE, and logs everything the promo claims -> assets/run.json, assets/compressed.mp4
import puppeteer from 'puppeteer-core';
import { writeFileSync } from 'node:fs';

const A = new URL('../assets', import.meta.url).pathname; // no '..' in path, Chrome refuses to read those
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: false, defaultViewport: null,
  args: ['--window-size=1280,1200', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion'],
});
const page = await browser.newPage();
await page.goto('https://squeeze.mifwar.com', { waitUntil: 'networkidle0' });
await page.reload({ waitUntil: 'networkidle0' }); // second visit: service worker now controls and caches assets
const transferred = await page.evaluate(() => performance.getEntries().filter((e) => e.encodedBodySize).map((e) => [e.name, e.encodedBodySize]));
await page.setOfflineMode(true);
const offlineReload = await page.reload({ waitUntil: 'load' }).then((r) => r.status(), (e) => String(e));
await page.waitForSelector('.pill-status.ready');
const requests = [];
page.on('request', (r) => { if (/^https?:/.test(r.url())) requests.push(`${r.method()} ${r.url()}`); });

await (await page.$('#file-input')).uploadFile(`${A}/mifwar-tour.mov`);
await page.waitForFunction(() => !document.querySelector('#btn-compress').disabled);
const runs = [];
for (let i = 0; i < 3; i++) { // first run warms the encoder, keep the last
  runs.push(await page.evaluate(() => new Promise((resolve) => {
    const $ = (s) => document.querySelector(s);
    const log = [], t0 = performance.now();
    const snap = () => log.push({ t: performance.now() - t0, stage: $('#progress-stage').textContent, stats: $('#progress-stats').textContent, fill: $('#progress-fill').style.transform });
    const mo = new MutationObserver(() => {
      snap();
      if ($('#progress-area').classList.contains('hidden')) {
        mo.disconnect();
        const tx = (s) => $(s).textContent;
        resolve({ log, savings: tx('#savings-pill'), summary: tx('#result-summary'), timing: tx('#result-timing'), orig: tx('#bar-orig-val'), comp: tx('#bar-comp-val'), download: tx('#download-label'), spec: tx('#player-spec'), meta: tx('#file-meta'), rec: tx('#rec-desc') });
      }
    });
    mo.observe($('#progress-area'), { subtree: true, childList: true, attributes: true, characterData: true });
    $('#btn-compress').click();
  })));
  if (!runs[i].log.length || runs[i].summary.startsWith('0 MB')) throw new Error(await page.$eval('#error-banner', (e) => e.textContent));
  console.log(i, runs[i].timing, runs[i].summary, runs[i].savings, runs[i].log.length);
}
const b64 = await page.evaluate(async () => {
  const u8 = new Uint8Array(await (await fetch(document.querySelector('#btn-download').href)).arrayBuffer());
  let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768));
  return btoa(s);
});
writeFileSync(`${A}/compressed.mp4`, Buffer.from(b64, 'base64'));
const run = { ...runs.at(-1), timings: runs.map((r) => r.timing), requestsWhileOffline: requests, offlineReload, transferred };
writeFileSync(`${A}/run.json`, JSON.stringify(run, null, 1));
await browser.close();
console.log({ ...run, log: run.log.length });
