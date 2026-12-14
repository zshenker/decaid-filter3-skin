import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const url = process.argv[2];
const out = process.argv[3];
const shots = Number(process.argv[4] ?? 1);
mkdirSync(out, { recursive: true });

const context = await chromium.launchPersistentContext(process.env.CHROME_PROFILE, {
  executablePath: process.env.CHROME_BIN,
  headless: true,
  viewport: { width: 1280, height: 800 },
});
const blocked = [];
try {
  await context.route('**/*', (route) => {
    const req = route.request();
    if (req.method() === 'GET' || req.method() === 'HEAD') return route.continue();
    blocked.push(`${req.method()} ${req.url()}`);
    return route.abort();
  });
  const page = await context.newPage();
  page.on('websocket', (ws) => ws.on('framesent', (f) => blocked.push(`WS SENT ${ws.url()} ${String(f.payload).slice(0, 120)}`)));
  await page.goto(url);
  await page.waitForTimeout(4000);
  for (let i = 0; i < shots; i++) {
    const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
    await page.screenshot({ path: `${out}/webui-${stamp}.png` });
    console.log('saved', `${out}/webui-${stamp}.png`);
    if (i < shots - 1) await page.waitForTimeout(15000);
  }
} finally {
  console.log('blocked writes:', blocked.length ? blocked.join('\n  ') : 'none');
  await context.close();
}
