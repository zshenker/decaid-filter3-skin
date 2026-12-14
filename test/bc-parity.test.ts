/// <reference types="node" />
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseExport } from '../src/domain/beanconqueror';
import { grindText, importBody } from '../src/domain/bcimport';
import { isCleanMatch, matchBrews } from '../src/domain/bcmatch';

const DATA = fileURLToPath(new URL('../analysis/data', import.meta.url));
const EXPORT_DIR = join(DATA, 'bc_export');
const available = ['shot_features.csv', 'matched.csv', 'bc_export/Beanconqueror.json'].every((f) => existsSync(join(DATA, f)));

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows;
  return body.filter((r) => r.length === header.length).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

const truthy = (v: string) => v === 'True' || v === '1' || v === 'true';

describe.skipIf(!available)('parity with the Python matcher on the private history', () => {
  it('pairs the same brews and imports the same readings', () => {
    const shots = parseCsv(readFileSync(join(DATA, 'shot_features.csv'), 'utf8'))
      .map((r) => ({ id: r.id, ts: Number(r.ts), finalWeight: r.final_weight === '' ? null : Number(r.final_weight) }))
      .sort((a, b) => a.ts - b.ts);
    const files = {
      main: readFileSync(join(EXPORT_DIR, 'Beanconqueror.json'), 'utf8'),
      brewFiles: readdirSync(EXPORT_DIR)
        .filter((n: string) => /^Beanconqueror_Brews_\d+\.json$/.test(n))
        .map((name: string) => ({ name, text: readFileSync(join(EXPORT_DIR, name), 'utf8') })),
    };
    const brews = parseExport(files).brews.filter((b) => b.filter3);

    const pairs = matchBrews(shots, brews);
    const ours = new Map(pairs.map((p) => [shots[p.shot].id, { uuid: brews[p.brew].uuid, clean: isCleanMatch(p), brew: brews[p.brew] }]));

    const python = parseCsv(readFileSync(join(DATA, 'matched.csv'), 'utf8')).filter((r) => truthy(r.matched));
    expect(python.length).toBeGreaterThan(1000);
    expect(ours.size).toBe(python.length);
    let checked = 0;
    for (const row of python) {
      const mine = ours.get(row.id);
      expect(mine?.uuid, row.id).toBe(row.bc_bc_uuid);
      const clean = !truthy(row.match_outer) && !truthy(row.match_yield_mismatch);
      expect(mine!.clean, row.id).toBe(clean);
      if (!clean) continue;
      const body = importBody(mine!.brew, 'T');
      const num = (v: string) => (v === '' ? undefined : Number(v));
      expect(body.annotations.actualDoseWeight).toBe(num(row.bc_dose) || undefined);
      expect(body.annotations.actualYield).toBe(num(row.bc_beverage) || undefined);
      expect(body.workflow.context.coffeeName ?? '').toBe(row.bc_bean_name);
      expect(body.workflow.context.grinderModel ?? '').toBe(row.bc_mill);
      expect(body.workflow.context.grinderSetting ?? '').toBe(row.bc_grind === '' ? '' : grindText(Number(row.bc_grind)));
      expect(body.workflow.context.grinderSetting ?? '').toBe(row.bc_grind);
      checked++;
    }
    expect(checked).toBeGreaterThan(900);
  });
});
