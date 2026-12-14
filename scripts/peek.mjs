import { chromium } from 'playwright-core';
const [url, out] = process.argv.slice(2);
const context = await chromium.launchPersistentContext(process.env.CHROME_PROFILE, {
  executablePath: process.env.CHROME_BIN, headless: true, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
});
try {
  const page = context.pages()[0] ?? (await context.newPage());
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto(url);
  await page.waitForTimeout(4000);
  await page.screenshot({ path: out });
  console.log((await page.locator('body').innerText()).slice(0, 1500));
} finally { await context.close(); }
