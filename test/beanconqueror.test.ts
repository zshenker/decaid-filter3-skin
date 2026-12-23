/// <reference types="node" />
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { ShotPage, ShotRecord } from '../src/api/types';
import {
  isFilter3Preparation,
  parseExport,
  parseGrind,
  unzipExport,
  base64ToBytes,
  type BcBrew,
} from '../src/domain/beanconqueror';
import { importBody, planWrite, type ImportBody, type ShotSnapshot } from '../src/domain/bcimport';
import { matchBrews, timeScore, isCleanMatch } from '../src/domain/bcmatch';
import {
  BC_BACKUP_KEY,
  COFFEES_KEY,
  contentHash,
  inboxZip,
  syncExport,
  type SyncApi,
  alreadySynced,
  SYNC_FORMAT,
  withSyncedShot,
} from '../src/domain/bcsync';
import { bcSyncLine, frozenBagLine } from '../src/ui/format';

const DAY = 86400;
const NOW = new Date('2026-12-14T20:00:00Z');
const NOW_S = NOW.getTime() / 1000;

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function exportDoc(brews: object[], beans: object[] = []) {
  return {
    PREPARATION: [
      { config: { uuid: 'p-f3' }, name: 'Filter3', type: 'CUSTOM' },
      { config: { uuid: 'p-v60' }, name: 'V60', type: 'V60' },
      { config: { uuid: 'p-decent' }, name: 'Decent pour over', type: 'DECENT_ESPRESSO', style_type: 'POUR OVER' },
    ],
    MILL: [{ config: { uuid: 'm1' }, name: 'Weber EG-1 ULF' }],
    BEANS: [
      {
        config: { uuid: 'b1', unix_timestamp: NOW_S - 20 * DAY },
        name: ' House  Blend ',
        roaster: 'Sey',
        roastingDate: '2026-11-20T00:00:00.000Z',
      },
      ...beans,
    ],
    BREWS: brews,
  };
}

function bcBrew(uuid: string, ts: number, extra: Record<string, unknown> = {}) {
  return {
    config: { uuid, unix_timestamp: ts },
    method_of_preparation: 'p-f3',
    bean: 'b1',
    mill: 'm1',
    grind_size: '2,0',
    grind_weight: 22,
    brew_beverage_quantity: 300,
    tds: 1.38,
    ...extra,
  };
}

function zipBase64(doc: object, extra: Record<string, unknown> = {}): string {
  const files: Record<string, Uint8Array> = { 'Beanconqueror.json': strToU8(JSON.stringify(doc)) };
  for (const [name, value] of Object.entries(extra)) files[name] = strToU8(JSON.stringify(value));
  return toBase64(zipSync(files));
}

describe('Beanconqueror export', () => {
  it('reads the leading number of a grind setting', () => {
    expect(parseGrind('2,5')).toBe(2.5);
    expect(parseGrind(' 3.25 B')).toBe(3.25);
    expect(parseGrind('fine')).toBeNull();
    expect(parseGrind(null)).toBeNull();
  });

  it('recognises Filter3 preparations by name or as a Decent pour over', () => {
    expect(isFilter3Preparation({ name: 'My filter 3' })).toBe(true);
    expect(isFilter3Preparation({ name: 'V60' })).toBe(false);
    expect(isFilter3Preparation({ name: 'x', type: 'DECENT_ESPRESSO', style_type: 'POUR OVER' })).toBe(true);
  });

  it('unzips the backup and merges the extra brew files, once per brew', () => {
    const doc = exportDoc([bcBrew('a', NOW_S - 100)]);
    const extra = { 'Beanconqueror_Brews_1.json': [bcBrew('b', NOW_S - 50), bcBrew('a', NOW_S - 100)] };
    const parsed = parseExport(unzipExport(base64ToBytes(zipBase64(doc, extra))));
    expect(parsed.brews.map((b) => b.uuid)).toEqual(['a', 'b']);
    expect(parsed.brews[0]).toMatchObject({
      filter3: true,
      grind: 2,
      grindRaw: '2,0',
      dose: 22,
      beverage: 300,
      tds: 1.38,
      ey: 18.82,
      beanName: ' House  Blend ',
      roaster: 'Sey',
      mill: 'Weber EG-1 ULF',
      roastDate: '2026-11-20',
    });
  });

  it('refuses a zip without the main file', () => {
    const bytes = zipSync({ 'notes.txt': strToU8('x') });
    expect(() => unzipExport(bytes)).toThrow(/Beanconqueror.json/);
  });

  it('lists open bags, newest added first, without finished or frozen bags', () => {
    const beans = [
      { config: { uuid: 'b2', unix_timestamp: NOW_S - 5 * DAY }, name: 'Finished', finished: true },
      { config: { uuid: 'b3', unix_timestamp: NOW_S - 5 * DAY }, name: 'Frozen', frozenDate: '2026-12-01T00:00:00Z' },
      {
        config: { uuid: 'b4', unix_timestamp: NOW_S - 4 * DAY },
        name: 'Thawed',
        frozenDate: '2026-12-01T00:00:00Z',
        unfrozenDate: '2026-12-10T00:00:00Z',
      },
      { config: { uuid: 'b5', unix_timestamp: NOW_S - 3 * DAY }, name: 'house blend' },
    ];
    const doc = exportDoc([bcBrew('a', NOW_S - 100)], beans);
    const parsed = parseExport(unzipExport(base64ToBytes(zipBase64(doc))));
    expect(parsed.bags.map((b) => b.name)).toEqual(['house blend', 'Thawed']);
    expect(parsed.bags[0]).toEqual({ name: 'house blend', roaster: null, roastDate: null });
    expect(parsed.archived).toEqual(['Finished', 'Frozen']);
  });

  it('lists frozen beans, most recently frozen first, without thawed or finished ones', () => {
    const beans = [
      { config: { uuid: 'f1', unix_timestamp: NOW_S }, name: 'Lot B', roaster: 'Sey', frozenDate: '2026-10-01T00:00:00Z', roastingDate: '2026-09-20T00:00:00.000Z' },
      { config: { uuid: 'f2', unix_timestamp: NOW_S }, name: 'Lot A', frozenDate: '2026-10-01T00:00:00Z' },
      { config: { uuid: 'f3', unix_timestamp: NOW_S }, name: 'Newer', frozenDate: '2026-11-01T00:00:00Z' },
      { config: { uuid: 'f4', unix_timestamp: NOW_S }, name: 'lot a', frozenDate: '2026-09-01T00:00:00Z' },
      { config: { uuid: 'f5', unix_timestamp: NOW_S }, name: 'Thawed', frozenDate: '2026-10-01T00:00:00Z', unfrozenDate: '2026-10-05T00:00:00Z' },
      { config: { uuid: 'f6', unix_timestamp: NOW_S }, name: 'Used up', frozenDate: '2026-10-01T00:00:00Z', finished: true },
    ];
    const parsed = parseExport(unzipExport(base64ToBytes(zipBase64(exportDoc([], beans)))));
    expect(parsed.frozen.map((b) => b.name)).toEqual(['Newer', 'Lot A', 'Lot B']);
    expect(parsed.frozen[2]).toEqual({ name: 'Lot B', roaster: 'Sey', roastDate: '2026-09-20', frozenDate: '2026-10-01' });
  });

  it('does not call a coffee archived while another bag of it is open', () => {
    const beans = [
      { config: { uuid: 'r1', unix_timestamp: NOW_S - 9 * DAY }, name: 'Repeat', finished: true },
      { config: { uuid: 'r2', unix_timestamp: NOW_S - 2 * DAY }, name: 'repeat ' },
      { config: { uuid: 'g1', unix_timestamp: NOW_S - 9 * DAY }, name: 'Gone', finished: true },
      { config: { uuid: 'g2', unix_timestamp: NOW_S - 8 * DAY }, name: 'gone', finished: true },
    ];
    const parsed = parseExport(unzipExport(base64ToBytes(zipBase64(exportDoc([], beans)))));
    expect(parsed.bags.map((b) => b.name)).toEqual(['repeat', 'House Blend']);
    expect(parsed.archived).toEqual(['Gone']);
  });
});

describe('matching', () => {
  it('prefers a log about five minutes after the brew', () => {
    expect(timeScore(300)).toBe(2);
    expect(timeScore(-900)).toBe(0);
    expect(timeScore(4000)).toBe(0);
  });

  it('pairs brews in order and flags a cup weight that disagrees', () => {
    const shots = [
      { id: 's1', ts: 1000, finalWeight: 290 },
      { id: 's2', ts: 5000, finalWeight: 290 },
    ];
    const brews = [
      { ts: 1300, beverage: 300 },
      { ts: 5200, beverage: 150 },
    ];
    const pairs = matchBrews(shots, brews);
    expect(pairs.map((p) => [p.shot, p.brew])).toEqual([
      [0, 0],
      [1, 1],
    ]);
    expect(pairs.map(isCleanMatch)).toEqual([true, false]);
  });

  it('leaves a brew with no log nearby unmatched', () => {
    expect(matchBrews([{ id: 's', ts: 0, finalWeight: 290 }], [{ ts: 7200, beverage: 300 }])).toEqual([]);
  });
});

describe('import rules', () => {
  const brew: BcBrew = {
    uuid: 'b',
    ts: 0,
    filter3: true,
    grindRaw: '2.5',
    grind: 2.5,
    dose: 22,
    beverage: 300,
    tds: 1.5,
    ey: 20.45,
    beanName: 'Bean',
    roaster: '',
    mill: 'Weber EG-1 ULF',
    roastDate: null,
  };

  it('carries the readings and the source brew', () => {
    const body = importBody(brew, 'T');
    expect(body.annotations).toMatchObject({ actualDoseWeight: 22, actualYield: 300, drinkTds: 1.5, drinkEy: 20.45 });
    expect(body.annotations.extras).toEqual({ beanconqueror: { brewId: 'b', importedAt: 'T', grind: '2.5', roastDate: null } });
    expect(body.workflow.context).toEqual({
      coffeeName: 'Bean',
      grinderModel: 'Weber EG-1 ULF',
      grinderSetting: '2.5',
      targetDoseWeight: 22,
    });
  });

  it('drops a TDS outside 0.5–3 and the EY with it, and writes whole grinds as 2.0', () => {
    const body = importBody({ ...brew, tds: 9, ey: 122.7, grind: 2 }, 'T');
    expect(body.annotations.drinkTds).toBeUndefined();
    expect(body.annotations.drinkEy).toBeUndefined();
    expect(body.workflow.context.grinderSetting).toBe('2.0');
  });

  const BODY: ImportBody = {
    annotations: { actualDoseWeight: 22.0, drinkTds: 1.5, extras: { beanconqueror: { brewId: 'b' } } },
    workflow: { context: { coffeeName: 'Bean', grinderSetting: '2.5' } },
  };
  const current = (recordedBySkin: boolean, extra: Partial<ShotSnapshot> = {}): ShotSnapshot => ({
    id: 's',
    annotations: { actualDoseWeight: null, drinkTds: null },
    beanconqueror: null,
    context: { coffeeName: null, grinderSetting: null },
    recordedBySkin,
    ...extra,
  });

  it('skips a brew that was already imported', () => {
    expect(planWrite(BODY, current(false, { beanconqueror: { brewId: 'a' } }))).toBeNull();
  });

  it('writes everything on an older brew', () => {
    expect(planWrite(BODY, current(false, { annotations: { actualDoseWeight: 18 } }))).toEqual(BODY);
  });

  it('only fills empty fields on a brew recorded in the skin', () => {
    const body = planWrite(
      BODY,
      current(true, {
        annotations: { actualDoseWeight: 22.5, drinkTds: 1.42 },
        context: { coffeeName: 'Skin bean', grinderSetting: null },
      }),
    );
    expect(body!.annotations).toEqual({ extras: { beanconqueror: { brewId: 'b' } } });
    expect(body!.workflow.context).toEqual({ grinderSetting: '2.5' });
  });
});

function shotRecord(id: string, ts: number, extra: Partial<ShotRecord> = {}): ShotRecord {
  return {
    id,
    timestamp: new Date(ts * 1000).toISOString(),
    workflow: { profile: { title: 'Filter3', steps: [] }, context: {} } as unknown as ShotRecord['workflow'],
    annotations: null,
    ...extra,
  };
}

function fakeApi(shots: ShotRecord[], full: Record<string, ShotRecord> = {}) {
  const store = new Map<string, unknown>();
  const updates: { id: string; patch: unknown }[] = [];
  const api: SyncApi = {
    shots: async ({ offset = 0, limit = 100 }) =>
      ({ items: shots.slice(offset, offset + limit), total: shots.length, limit, offset }) as ShotPage,
    shot: async (id: string) => full[id] ?? shots.find((s) => s.id === id)!,
    updateShot: async (id, patch) => {
      updates.push({ id, patch });
      return shots[0];
    },
    storeGet: async <T,>(key: string) => (store.get(key) as T) ?? null,
    storeSet: async (key: string, value: unknown) => store.set(key, value),
  };
  return { api, store, updates };
}

describe('syncing a backup sent to the tablet', () => {
  const skinBrew = shotRecord('skin', NOW_S - 2 * DAY, {
    annotations: { actualDoseWeight: 22, drinkTds: 1.4, extras: { filter3: { finalWeightG: 291 } } },
    workflow: {
      profile: { title: 'Filter3', steps: [] },
      context: { coffeeName: 'House Blend', grinderModel: 'Weber EG-1 ULF', grinderSetting: '2.0' },
    } as unknown as ShotRecord['workflow'],
  });
  const done = shotRecord('done', NOW_S - 3 * DAY, {
    annotations: { extras: { beanconqueror: { brewId: 'old' } } },
  });
  const water = shotRecord('water', NOW_S - DAY, {
    annotations: { extras: { filter3: { finalWeightG: 293, waterOnly: true } } },
  });
  const old = shotRecord('old-unmatched', NOW_S - 60 * DAY);
  const shots = [water, skinBrew, done, old];
  const doc = exportDoc([
    bcBrew('old', NOW_S - 3 * DAY + 300),
    bcBrew('new', NOW_S - 2 * DAY + 400, { brew_beverage_quantity: 305, tds: 1.41 }),
    bcBrew('water-log', NOW_S - DAY + 200, { method_of_preparation: 'p-v60' }),
  ]);

  it('fills only the empty fields of the matching brew, keeps a backup and lists the open bags', async () => {
    const { api, store, updates } = fakeApi(shots);
    const result = await syncExport(api, zipBase64(doc), NOW);
    expect(result).toEqual({ filled: ['skin'], alreadyDone: 1, bags: 1 });
    expect(updates).toHaveLength(1);
    expect(updates[0].id).toBe('skin');
    expect(updates[0].patch).toEqual({
      annotations: {
        actualYield: 305,
        drinkEy: 19.55,
        extras: {
          beanconqueror: { brewId: 'new', importedAt: '2026-12-14T20:00:00+00:00', grind: '2,0', roastDate: '2026-11-20' },
        },
      },
      workflow: { context: { coffeeRoaster: 'Sey', targetDoseWeight: 22 } },
    });
    expect((store.get(BC_BACKUP_KEY) as ShotSnapshot[]).map((s) => s.id)).toEqual(['skin']);
    expect(store.get(COFFEES_KEY)).toMatchObject({ coffees: [{ name: 'House Blend', roaster: 'Sey' }], archived: [], frozen: [] });
  });

  it('weighs a brew from its record when the skin did not record it', async () => {
    const plain = shotRecord('plain', NOW_S - 2 * DAY);
    const fullRecord = {
      ...plain,
      measurements: [
        { machine: {}, scale: { weight: 100 } },
        { machine: {}, scale: { weight: 290.04 } },
        { machine: {}, scale: null },
      ],
    } as unknown as ShotRecord;
    const { api, updates } = fakeApi([plain], { plain: fullRecord });
    await syncExport(api, zipBase64(doc), NOW);
    expect(updates.map((u) => u.id)).toEqual(['plain']);
    expect((updates[0].patch as ImportBody).annotations).toMatchObject({ actualYield: 305, drinkTds: 1.41 });
  });

  it('reads an inbox entry, and hashes the same backup the same way', () => {
    expect(inboxZip({ zipBase64: 'abc' })).toBe('abc');
    expect(inboxZip('abc')).toBe('abc');
    expect(inboxZip({ name: 'x' })).toBeNull();
    expect(inboxZip(null)).toBeNull();
    expect(contentHash('abc')).toBe(contentHash('abc'));
    expect(contentHash('abc')).not.toBe(contentHash('abd'));
  });
});

describe('sync status line', () => {
  const when = (iso: string) => iso.slice(11, 16);
  it('says when it last synced and what changed', () => {
    const status = { checkedAt: '2026-12-14T20:05:00Z', syncedAt: '2026-12-14T20:05:00Z', filled: 1, bags: 4, error: null };
    expect(bcSyncLine(status, when)).toEqual({ title: 'Synced 20:05', detail: 'Filled 1 brew · 4 open bags', bad: false });
    expect(bcSyncLine({ ...status, checkedAt: '2026-12-14T21:00:00Z' }, when).detail).toBe(
      'Filled 1 brew · 4 open bags · no changes since, checked 21:00',
    );
  });

  it('shows a backup it could not read', () => {
    const status = { checkedAt: '2026-12-14T20:05:00Z', syncedAt: null, filled: 0, bags: 0, error: 'bad zip' };
    expect(bcSyncLine(status, when)).toEqual({ title: 'Backup from 20:05 not read', detail: 'bad zip', bad: true });
    expect(bcSyncLine(null).title).toBe('Not synced yet');
  });
});

describe('repeat sends', () => {
  const status = {
    checkedAt: '2026-12-19T15:00:00Z',
    syncedAt: '2026-12-19T15:00:00Z',
    name: null,
    sentAt: null,
    hash: 'abc-1',
    filled: 0,
    alreadyDone: 0,
    bags: 2,
    error: null,
  };

  it('skips a backup it has already read', () => {
    expect(alreadySynced({ ...status, format: SYNC_FORMAT }, 'abc-1')).toBe(true);
    expect(alreadySynced({ ...status, format: SYNC_FORMAT }, 'abc-2')).toBe(false);
    expect(alreadySynced({ ...status, format: SYNC_FORMAT, error: 'bad zip' }, 'abc-1')).toBe(false);
    expect(alreadySynced(null, 'abc-1')).toBe(false);
  });

  it('reads the same backup again when it was read before archived coffees were saved', () => {
    expect(alreadySynced(status, 'abc-1')).toBe(false);
  });
});

describe('frozen bean list', () => {
  it('describes a frozen bean by roaster, roast date and freezing date', () => {
    const line = frozenBagLine({ roaster: 'Sey', roastDate: '2026-09-20', frozenDate: '2026-10-01' });
    const parts = line.split(' · ');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe('Sey');
    expect(parts[1]).toMatch(/^Roasted .*20/);
    expect(parts[2]).toMatch(/^Frozen .*1/);
    expect(frozenBagLine({ roaster: null, roastDate: null, frozenDate: null })).toBe('');
  });
});

describe('refreshing the last brew after a sync', () => {
  it('keeps the live brew identity so the cup watch still matches it', () => {
    const live = {
      shotId: 'shot-1',
      timestamp: '2026-12-23T15:16:11.540Z',
      samples: [{ t: 1 }],
      metrics: { finalWeightG: 293.4 },
      workflow: { profile: { title: 'Filter3' } } as unknown as ShotRecord['workflow'],
      annotations: null,
    };
    const saved: ShotRecord = {
      id: 'shot-1',
      timestamp: '2026-12-23T08:16:11.546838-07:00',
      workflow: { profile: { title: 'Filter3' }, context: { coffeeName: 'Synced' } } as unknown as ShotRecord['workflow'],
      annotations: { drinkTds: 1.53 },
    };
    const next = withSyncedShot(live, saved);
    expect(next.timestamp).toBe(live.timestamp);
    expect(next.samples).toBe(live.samples);
    expect(next.metrics).toBe(live.metrics);
    expect(next.annotations).toEqual({ drinkTds: 1.53 });
    expect(next.workflow).toBe(saved.workflow);
  });
});
