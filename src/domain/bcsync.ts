import type { DecaidClient } from '../api/client';
import type { ShotRecord } from '../api/types';
import { type BcBrew, base64ToBytes, parseExport, unzipExport } from './beanconqueror';
import { importBody, planWrite, snapshotOf, type ShotSnapshot } from './bcimport';
import { isCleanMatch, matchBrews, type MatchShot } from './bcmatch';
import { FILTER3_TITLE } from './profile';

export const BC_INBOX_KEY = 'bc-inbox';
export const BC_STATUS_KEY = 'bc-sync';
export const BC_BACKUP_KEY = 'bc-import-backup';
export const COFFEES_KEY = 'coffees';
export const LOOKBACK_DAYS = 30;
export const SYNC_FORMAT = 4;
const MATCH_MARGIN_S = 3600;
const MAX_BACKUPS = 500;
const SHOT_PAGE = 100;

export interface BcInbox {
  name?: string;
  sentAt?: string;
  zipBase64?: string;
}

export interface BcSyncStatus {
  checkedAt: string;
  syncedAt: string | null;
  name: string | null;
  sentAt: string | null;
  hash: string;
  filled: number;
  alreadyDone: number;
  bags: number;
  error: string | null;
  format?: number;
}

export interface SyncResult {
  filled: string[];
  alreadyDone: number;
  bags: number;
}

export type SyncApi = Pick<DecaidClient, 'shots' | 'shot' | 'updateShot' | 'storeGet' | 'storeSet'>;

export function withSyncedShot<B extends { workflow: ShotRecord['workflow']; annotations: ShotRecord['annotations'] }>(
  brew: B,
  shot: ShotRecord,
): B {
  return { ...brew, workflow: shot.workflow, annotations: shot.annotations ?? null };
}

export function contentHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${h.toString(16).padStart(8, '0')}-${text.length}`;
}

export function alreadySynced(previous: BcSyncStatus | null, hash: string): previous is BcSyncStatus {
  return previous != null && previous.hash === hash && !previous.error && previous.format === SYNC_FORMAT;
}

export function inboxZip(inbox: BcInbox | string | null): string | null {
  if (!inbox) return null;
  const text = typeof inbox === 'string' ? inbox : inbox.zipBase64;
  return text && text.trim() ? text : null;
}

async function recentFilter3Shots(api: SyncApi, sinceS: number): Promise<ShotRecord[]> {
  const shots: ShotRecord[] = [];
  for (let offset = 0; ; offset += SHOT_PAGE) {
    const page = await api.shots({ profileTitle: FILTER3_TITLE, limit: SHOT_PAGE, offset });
    for (const shot of page.items) {
      if (Date.parse(shot.timestamp) / 1000 >= sinceS) shots.push(shot);
    }
    const oldest = page.items[page.items.length - 1];
    if (!oldest || offset + SHOT_PAGE >= page.total || Date.parse(oldest.timestamp) / 1000 < sinceS) return shots;
  }
}

function filter3Extras(shot: ShotRecord): { finalWeightG?: number | null; waterOnly?: boolean } | null {
  return (shot.annotations?.extras?.filter3 as { finalWeightG?: number | null; waterOnly?: boolean }) ?? null;
}

function brewIdOf(shot: ShotRecord): string | null {
  const bc = shot.annotations?.extras?.beanconqueror as { brewId?: string } | undefined;
  return bc?.brewId ?? null;
}

async function finalWeight(api: SyncApi, shot: ShotRecord): Promise<number | null> {
  const recorded = filter3Extras(shot)?.finalWeightG;
  if (recorded != null) return recorded;
  const full = await api.shot(shot.id);
  const weighed = (full.measurements ?? []).filter((m) => m.scale?.weight != null);
  const last = weighed[weighed.length - 1]?.scale?.weight;
  return last != null ? Math.round(last * 10) / 10 : null;
}

async function saveBackups(api: SyncApi, snapshots: ShotSnapshot[]): Promise<void> {
  if (snapshots.length === 0) return;
  const existing = (await api.storeGet<ShotSnapshot[]>(BC_BACKUP_KEY).catch(() => null)) ?? [];
  const known = new Set(existing.map((s) => s.id));
  const merged = [...existing, ...snapshots.filter((s) => !known.has(s.id))].slice(-MAX_BACKUPS);
  await api.storeSet(BC_BACKUP_KEY, merged);
}

export async function syncExport(api: SyncApi, zipBase64: string, now: Date): Promise<SyncResult> {
  const exported = parseExport(unzipExport(base64ToBytes(zipBase64)));
  const sinceS = now.getTime() / 1000 - LOOKBACK_DAYS * 86400;
  const shots = await recentFilter3Shots(api, sinceS);
  const referenced = new Set(shots.map(brewIdOf).filter((id): id is string => id != null));

  const pendingShots = shots
    .filter((s) => !brewIdOf(s) && !filter3Extras(s)?.waterOnly)
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const brews: BcBrew[] = exported.brews.filter(
    (b) => b.filter3 && b.ts >= sinceS - MATCH_MARGIN_S && !referenced.has(b.uuid),
  );

  const matchShots: MatchShot[] = [];
  for (const shot of pendingShots) {
    matchShots.push({ id: shot.id, ts: Date.parse(shot.timestamp) / 1000, finalWeight: await finalWeight(api, shot) });
  }
  const pairs = matchBrews(matchShots, brews).filter(isCleanMatch);

  const importedAt = now.toISOString().replace(/\.\d{3}Z$/, '+00:00');
  const plans = pairs.flatMap((pair) => {
    const shot = pendingShots[pair.shot];
    const current = snapshotOf(shot);
    const body = planWrite(importBody(brews[pair.brew], importedAt), current);
    return body ? [{ shot, current, body }] : [];
  });

  await saveBackups(
    api,
    plans.map((p) => p.current),
  );
  for (const plan of plans) {
    await api.updateShot(plan.shot.id, plan.body as Parameters<SyncApi['updateShot']>[1]);
  }
  await api.storeSet(COFFEES_KEY, {
    updatedAt: importedAt,
    coffees: exported.bags,
    archived: exported.archived,
    frozen: exported.frozen,
  });
  return {
    filled: plans.map((p) => p.shot.id),
    alreadyDone: referenced.size,
    bags: exported.bags.length,
  };
}
