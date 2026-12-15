/// <reference types="node" />
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { warmupEstimateS, type TempPoint, type WarmupRecord } from '../src/domain/warmup';

const DATA = fileURLToPath(new URL('../analysis/data', import.meta.url));
const files = existsSync(DATA)
  ? readdirSync(DATA)
      .filter((d) => d.startsWith('warmups-'))
      .map((d) => join(DATA, d, 'warmups.json'))
      .filter(existsSync)
  : [];
const records = files
  .flatMap((f) => JSON.parse(readFileSync(f, 'utf8')) as WarmupRecord[])
  .filter((r) => (r.readyS ?? 0) > 60 && r.endState === 'idle/idle');

const WINDOW_MS = 12_000;

function replayErrors(record: WarmupRecord): number[] {
  const errors: number[] = [];
  const points: TempPoint[] = [];
  for (const [seconds, groupC, mixC] of record.samples) {
    points.push({ t: seconds * 1000, c: groupC });
    const recent = points.filter((p) => p.t >= seconds * 1000 - WINDOW_MS - 1000);
    const estimate = warmupEstimateS(recent, record.targetC, mixC);
    if (estimate != null) errors.push(estimate - (record.readyS! - seconds));
  }
  return errors;
}

describe.skipIf(records.length === 0)('warm-up countdown against recorded warm-ups', () => {
  it('stays within 10 s of when the DE1 reported ready', () => {
    for (const record of records) {
      const errors = replayErrors(record);
      expect(errors.length).toBeGreaterThan(record.samples.length / 2);
      expect(Math.max(...errors.map(Math.abs))).toBeLessThanOrEqual(10);
    }
  });
});
