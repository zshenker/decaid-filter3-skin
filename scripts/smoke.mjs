import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { request } from 'node:http';
import { strToU8, zipSync } from 'fflate';

function fetch(url, init = {}) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: init.method ?? 'GET', headers: init.headers ?? {} }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, ok: res.statusCode < 400, text: async () => body, json: async () => JSON.parse(body) });
      });
    });
    req.on('error', reject);
    if (init.body != null) req.write(init.body);
    req.end();
  });
}

const url = process.argv[2] ?? 'http://localhost:4173/?gateway=localhost:8080';
const out = process.argv[3] ?? 'smoke-output';
const mode = process.argv[4] ?? 'static';
mkdirSync(out, { recursive: true });

const viewports = [
  { name: 'teclast', width: 1280, height: 800 },
  { name: 'teclast-bars', width: 1280, height: 720 },
  { name: 'ipad-mini', width: 1133, height: 744 },
  { name: 'phone', width: 390, height: 844 },
  { name: 'laptop', width: 1440, height: 900 },
  { name: 'desktop', width: 1920, height: 1080 },
];

const context = await chromium.launchPersistentContext(process.env.CHROME_PROFILE, {
  executablePath: process.env.CHROME_BIN,
  headless: true,
  viewport: viewports[0],
  deviceScaleFactor: 1,
  userAgent:
    mode === 'saver' || mode === 'bc-sync'
      ? 'Mozilla/5.0 (Linux; Android 12; T50 Build/SP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0 Mobile Safari/537.36'
      : undefined,
});
const errors = [];
try {
  const page = context.pages()[0] ?? (await context.newPage());
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });

  await page.goto(url);
  await page.waitForTimeout(2500);

  if (mode === 'static') {
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const vp of viewports) {
        await page.setViewportSize(vp);
        await page.waitForTimeout(400);
        await shot(`brew-${vp.name}-${scheme}`);
      }
    }
    await page.setViewportSize(viewports[0]);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.getByRole('button', { name: 'History' }).click();
    await page.waitForTimeout(1500);
    await shot('history-teclast-light');
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.waitForTimeout(800);
    await shot('settings-teclast-light');
    await page.setViewportSize(viewports[2]);
    await page.waitForTimeout(400);
    await shot('settings-phone-light');
    for (const vp of viewports.slice(3)) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(400);
      await shot(`settings-${vp.name}-light`);
      await page.getByRole('button', { name: 'History' }).click();
      await page.waitForTimeout(800);
      await shot(`history-${vp.name}-light`);
      await page.getByRole('button', { name: 'Settings' }).click();
    }
  }

  if (mode === 'brew') {
    const coffee = page.getByLabel('Coffee', { exact: true }).first();
    if ((await coffee.evaluate((el) => el.tagName)) === 'SELECT') {
      await coffee.selectOption({ label: 'New…' });
    }
    await page.getByPlaceholder('Coffee name').fill('Smoke bean');
    await page.getByPlaceholder('Coffee name').press('Enter');
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'More grind' }).first().click();
    await page.waitForTimeout(1000);
    await shot('ready-inputs');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    for (const at of [20, 60, 112, 200]) {
      await page.waitForTimeout(at * 1000 - (page.__elapsed ?? 0));
      page.__elapsed = at * 1000;
      await shot(`live-${at}s`);
      if (at === 112) {
        const ok = page.getByRole('radio', { name: 'Halfway' });
        if (await ok.count()) await ok.first().click();
      }
    }
    await page.getByRole('dialog', { name: 'How was it?' }).waitFor({ timeout: 180000 });
    const yieldLabel = () => page.locator('.stat', { hasText: 'Yield' }).first().innerText();
    console.log('yield at review:', JSON.stringify(await yieldLabel()));
    if (!process.env.SMOKE_FAST_DONE) {
      await page.waitForTimeout(3000);
      await shot('review');
      await page.waitForTimeout(6000);
      console.log('yield after 9 s:', JSON.stringify(await yieldLabel()));
    }
    await page.getByRole('radio', { name: '4 stars' }).click();
    await page.getByRole('button', { name: 'Sweet' }).click();
    await page.locator('input[placeholder="%"]').fill(process.env.SMOKE_TDS ?? '1.30');
    await page.waitForTimeout(300);
    await shot('review-filled');
    await page.getByRole('button', { name: 'Done' }).click();
    await page.waitForTimeout(process.env.SMOKE_FAST_DONE ? 12000 : 2000);
    await shot('after-save');
    const gateway = new URL(url).searchParams.get('gateway') ?? 'localhost:8080';
    const latest = await (await fetch(`http://${gateway}/api/v1/shots?profileTitle=Filter3&limit=1`)).json();
    const full = await (await fetch(`http://${gateway}/api/v1/shots/${latest.items[0].id}`)).json();
    const saved = full.annotations;
    console.log('saved cup:', JSON.stringify(saved?.extras?.filter3?.cup), 'actualYield:', saved?.actualYield, 'final:', saved?.extras?.filter3?.finalWeightG);
    await page.locator('.last-brew').click();
    await page.waitForTimeout(2500);
    await shot('history-detail');
  }

  if (mode === 'r2') {
    await page.route('**/api/v1/sensors', (route) =>
      route.fulfill({
        json: [
          {
            name: 'DiFluid R2',
            info: {
              id: 'R2-TEST',
              name: 'DiFluid R2',
              dataChannels: [{ key: 'tds', type: 'number' }],
              commands: [{ id: 'measure' }],
            },
          },
        ],
      }),
    );
    let sensorSocket = null;
    await page.routeWebSocket(/\/ws\/v1\/sensors\/.+\/snapshot/, (ws) => {
      sensorSocket = ws;
    });
    await page.getByRole('button', { name: 'History' }).click();
    await page.locator('.history-row').first().click();
    await page.waitForFunction(() => document.querySelector('input[aria-label="TDS"]'), null, { timeout: 15000 });
    await page.waitForTimeout(2000);
    if (!sensorSocket) throw new Error('The skin did not open the R2 stream');
    sensorSocket.send(JSON.stringify({ timestamp: 'now', status: 1, measuring: true }));
    sensorSocket.send(JSON.stringify({ timestamp: 'now', tds: 1.473, temperatureC: 25 }));
    await page.waitForTimeout(500);
    console.log('TDS field after R2 reading:', await page.getByLabel('TDS').inputValue());
    await shot('r2-filled');
  }

  if (mode === 'warmup') {
    let machineSocket = null;
    await page.routeWebSocket(/\/ws\/v1\/machine\/snapshot/, (ws) => {
      machineSocket = ws;
    });
    await page.reload();
    await page.waitForTimeout(1500);
    const frame = (group, substate, mix = group) =>
      JSON.stringify({
        timestamp: new Date().toISOString(),
        state: { state: 'idle', substate },
        flow: 0, pressure: 0, targetFlow: 0, targetPressure: 0,
        mixTemperature: mix, groupTemperature: group,
        targetMixTemperature: 30, targetGroupTemperature: 94,
        profileFrame: 0, steamTemperature: 0,
      });
    let group = 70;
    for (let i = 0; i < 90; i++) {
      machineSocket.send(frame(group, 'preparingForShot', i >= 80 ? 92.4 : group));
      group += 0.3 / 4;
      await page.waitForTimeout(250);
      if (i === 30 || i === 60 || i === 85) {
        console.log(`${(i / 4).toFixed(0)} s, group ${group.toFixed(1)}:`, (await page.locator('.statusbar .chip').first().innerText()).replace(/\n/g, ' '), '|', (await page.locator('.start-prompt').innerText()).replace(/\n/g, ' | '));
      }
    }
    await shot('warmup-heating');
    machineSocket.send(frame(group, 'idle'));
    await page.waitForTimeout(800);
    await page.waitForTimeout(1500);
    const api = new URL(url).searchParams.get('gateway') ?? 'localhost:8080';
    const records = await fetch(`http://${api}/api/v1/store/filter3-skin/warmups`).then((r) => r.json());
    const last = records?.[records.length - 1];
    console.log('recorded warm-ups:', records?.length, '| last:', JSON.stringify({ ...last, samples: last?.samples.length }));
    console.log('after ready: heating chip', await page.locator('.statusbar').getByText('Heating').count(), '| Start button', await page.getByRole('button', { name: 'Start', exact: true }).count());
  }

  if (mode === 'saver') {
    const api = new URL(url).searchParams.get('gateway') ?? 'localhost:8080';
    const get = (path) => fetch(`http://${api}${path}`).then((r) => r.json());
    const status = async (label) => {
      const [display, machineState] = await Promise.all([get('/api/v1/display'), get('/api/v1/machine/state')]);
      console.log(label, '| machine:', machineState.state.state, '| brightness:', display.requestedBrightness, '| cover:', await page.locator('.screensaver').count());
    };
    await page.waitForTimeout(2000);
    await status('loaded');
    if (await page.locator('.screensaver').count()) {
      await page.locator('.screensaver').click();
      await page.waitForTimeout(3500);
      await status('after tapping the cover');
    }
    await page.getByRole('button', { name: 'Sleep' }).click();
    await page.waitForTimeout(3000);
    await status('after Sleep');
    await shot('saver');
    await page.locator('.screensaver').click();
    await page.waitForTimeout(3500);
    await status('after tapping the cover');
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(500);
    console.log('brew screen scrollTop after a wheel scroll:', await page.locator('main').evaluate((el) => el.scrollTop));
  }

  if (mode === 'grind-default') {
    const api = new URL(url).searchParams.get('gateway') ?? 'localhost:8080';
    const wf = await fetch(`http://${api}/api/v1/workflow`).then((r) => r.json());
    await fetch(`http://${api}/api/v1/workflow`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ context: { ...wf.context, grinderSetting: '0.0' } }),
    });
    await page.reload();
    await page.waitForTimeout(3000);
    const after = await fetch(`http://${api}/api/v1/workflow`).then((r) => r.json());
    console.log('grind shown:', await page.getByRole('spinbutton', { name: 'grind' }).innerText(), '| saved in workflow:', after.context.grinderSetting);
  }

  if (mode === 'low-water') {
    const api = new URL(url).searchParams.get('gateway') ?? 'localhost:8080';
    await page.routeWebSocket(/\/ws\/v1\/machine\/waterLevels/, (ws) => {
      ws.send(JSON.stringify({ currentLevel: 22.6, refillLevel: 15 }));
    });
    await page.reload();
    await page.waitForTimeout(3000);
    console.log('tank chip:', await page.locator('.statusbar').innerText());
    console.log('start prompt:', await page.locator('.start-prompt').innerText());
    console.log('Start button shown:', await page.getByRole('button', { name: 'Start', exact: true }).count());
    await shot('low-water-ready');
    await fetch(`http://${api}/api/v1/machine/state/espresso`, { method: 'PUT' });
    await page.waitForTimeout(6000);
    const state = await fetch(`http://${api}/api/v1/machine/state`).then((r) => r.json());
    console.log('machine after COFFEE-style start:', state.state.state, state.state.substate);
    console.log('banner:', await page.locator('.error-banner').innerText().catch(() => 'none'));
    console.log('review open:', await page.getByRole('dialog').count());
    await shot('low-water-stopped');
  }

  if (mode === 'rinse-adopt') {
    const api = new URL(url).searchParams.get('gateway') ?? 'localhost:8080';
    const call = (method, path, body) =>
      fetch(`http://${api}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      }).then((r) => r.json());
    const before = await call('GET', '/api/v1/workflow');
    await call('POST', '/api/v1/store/filter3-skin/rinse-restore', {
      profile: before.profile,
      context: before.context,
      armedAt: Date.now(),
    });
    await call('PUT', '/api/v1/workflow', {
      profile: { ...before.profile, title: 'Filter3 rinse', beverage_type: 'cleaning' },
    });
    await page.reload();
    await page.waitForTimeout(3000);
    const during = await call('GET', '/api/v1/workflow');
    console.log('after a new screen opened:', during.profile.title, '| rinse card shown:', await page.locator('.rinse-card').isVisible());
    await shot('rinse-adopted');
    const more = page.locator('.rinse-card').getByRole('button', { name: 'More rinse water' });
    await more.click();
    await more.click();
    await page.locator('.rinse-card').getByRole('button', { name: 'Less rinse water' }).click();
    await page.waitForTimeout(1500);
    const adjusted = await call('GET', '/api/v1/workflow');
    console.log(
      'after + + −:',
      (await page.locator('.rinse-card .stat').innerText()).replace(/\s+/g, ' '),
      '| workflow targetYield',
      adjusted.context.targetYield,
      '| volume limit',
      adjusted.profile.steps[0].volume,
    );
    await shot('rinse-adjusted');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.waitForTimeout(2000);
    const after = await call('GET', '/api/v1/workflow');
    console.log('after Cancel:', after.profile.title);
  }

  if (mode === 'bc-sync') {
    const api = new URL(url).searchParams.get('gateway') ?? 'localhost:8080';
    const call = (method, path, body) =>
      fetch(`http://${api}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      }).then(async (r) => (r.status === 404 ? null : r.json()));
    await call('PUT', '/api/v1/machine/state/idle');
    const page1 = await call('GET', '/api/v1/shots?profileTitle=Filter3&limit=20');
    const target = page1.items.find((s) => !s.annotations?.extras?.beanconqueror && s.annotations?.extras?.filter3?.finalWeightG);
    if (!target) throw new Error('No simulated Filter3 brew without an import: run the brew smoke first.');
    const ts = Date.parse(target.timestamp) / 1000;
    const finalWeight = target.annotations.extras.filter3.finalWeightG;
    const doc = {
      PREPARATION: [{ config: { uuid: 'p' }, name: 'Filter3' }],
      MILL: [{ config: { uuid: 'm' }, name: 'Weber EG-1 ULF' }],
      BEANS: [{ config: { uuid: 'b', unix_timestamp: ts - 86400 }, name: 'Smoke BC bean', roaster: 'Smoke roaster' }],
      BREWS: [
        {
          config: { uuid: `smoke-brew-${Date.now()}`, unix_timestamp: ts + 300 },
          method_of_preparation: 'p',
          bean: 'b',
          mill: 'm',
          grind_size: '1.8',
          grind_weight: 18,
          brew_beverage_quantity: Math.round(finalWeight + 12),
          tds: 1.39,
        },
      ],
    };
    const zipBase64 = Buffer.from(zipSync({ 'Beanconqueror.json': strToU8(JSON.stringify(doc)) })).toString('base64');
    const before = target.annotations;
    console.log('target', target.id, target.timestamp, 'tds before', before.drinkTds ?? null, 'yield before', before.actualYield ?? null);
    let sentAfter = '';
    const waitForStatus = async (since) => {
      const started = Date.now();
      while (Date.now() - started < 90000) {
        const status = await call('GET', '/api/v1/store/filter3-skin/bc-sync');
        if (status && status.checkedAt > since) return status;
        await page.waitForTimeout(1000);
      }
      throw new Error('The skin did not process the inbox within 90 s');
    };
    const send = () => ((sentAfter = new Date().toISOString()), call('POST', '/api/v1/store/filter3-skin/bc-inbox', { name: 'Beanconqueror_automatic_export_smoke.zip', sentAt: new Date().toISOString(), zipBase64 }));
    await send();
    await page.reload();
    await waitForStatus(sentAfter);
    const status1 = await call('GET', '/api/v1/store/filter3-skin/bc-sync');
    const after = await call('GET', `/api/v1/shots/${encodeURIComponent(target.id)}`);
    const coffees = await call('GET', '/api/v1/store/filter3-skin/coffees');
    console.log('status', JSON.stringify(status1));
    console.log('shot after', JSON.stringify({ ...after.annotations, extras: { beanconqueror: after.annotations.extras.beanconqueror, filter3: !!after.annotations.extras.filter3 } }), JSON.stringify(after.workflow.context));
    console.log('coffees', JSON.stringify(coffees.coffees));
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByText('Beanconqueror', { exact: true }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await shot('bc-synced');
    await send();
    await page.reload();
    await waitForStatus(sentAfter);
    const status2 = await call('GET', '/api/v1/store/filter3-skin/bc-sync');
    console.log('resent same backup:', JSON.stringify({ syncedAt: status2.syncedAt, checkedAt: status2.checkedAt, filled: status2.filled }));
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByText('Beanconqueror', { exact: true }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await shot('bc-unchanged');
  }

  if (mode === 'rinse') {
    await page.getByRole('button', { name: 'More rinse water' }).click();
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: /Rinse \d+ g/ }).click();
    await page.locator('.rinse-card .stat').first().waitFor();
    console.log('rinse card at start:', (await page.locator('.rinse-card').innerText()).replace(/\s+/g, ' '));
    const api = new URL(url).searchParams.get('gateway') ?? 'localhost:8080';
    const rinseWf = await fetch(`http://${api}/api/v1/workflow`).then((r) => r.json());
    console.log('rinse profile temperature:', rinseWf.profile.steps[0].temperature);
    await shot('rinse-start');
    await page.waitForTimeout(3000);
    await shot('rinse-running');
    await page.waitForFunction(() => !document.querySelector('.rinse-card'), null, { timeout: 120000 });
    await page.waitForTimeout(4000);
    await shot('rinse-done');
  }
} finally {
  await context.close();
  console.log(errors.length ? errors.join('\n') : 'no page errors');
}
