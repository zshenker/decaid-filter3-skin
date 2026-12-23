import { signal } from '@preact/signals';
import {
  alreadySynced,
  BC_INBOX_KEY,
  BC_STATUS_KEY,
  contentHash,
  inboxZip,
  SYNC_FORMAT,
  syncExport,
  withSyncedShot,
  type BcInbox,
  type BcSyncStatus,
} from '../domain/bcsync';
import { embedded } from './display';
import {
  client,
  lastBrew,
  loadCoffees,
  loadRecentCoffees,
  machineMode,
  report,
  session,
} from './store';

const POLL_MS = 5_000;
const FIRST_CHECK_MS = 5_000;

export const bcSync = signal<BcSyncStatus | null>(null);

let running = false;

function busy(): boolean {
  const mode = machineMode.value;
  return mode === 'offline' || mode === 'brewing' || mode === 'rinsing' || (session.value != null && !session.value.finished);
}

async function afterSync(filled: string[]): Promise<void> {
  const api = client.value;
  await loadCoffees();
  const last = lastBrew.value;
  if (last?.shotId && filled.includes(last.shotId)) {
    const shot = await api.shot(last.shotId).catch(() => null);
    const current = lastBrew.value;
    if (shot && current?.shotId === shot.id) lastBrew.value = withSyncedShot(current, shot);
  }
  await loadRecentCoffees();
}

export async function checkBeanconquerorInbox(now = new Date()): Promise<void> {
  if (running || !embedded || busy()) return;
  running = true;
  const api = client.value;
  try {
    const inbox = await api.storeGet<BcInbox | string>(BC_INBOX_KEY);
    const zip = inboxZip(inbox);
    if (inbox && !zip) await api.storeDelete(BC_INBOX_KEY);
    if (!zip) return;
    await api.storeDelete(BC_INBOX_KEY);
    const meta = typeof inbox === 'object' && inbox ? inbox : {};
    const previous = await api.storeGet<BcSyncStatus>(BC_STATUS_KEY).catch(() => null);
    const hash = contentHash(zip);
    const base: BcSyncStatus = {
      checkedAt: now.toISOString(),
      syncedAt: previous?.syncedAt ?? null,
      name: meta.name ?? null,
      sentAt: meta.sentAt ?? null,
      hash,
      filled: 0,
      alreadyDone: previous?.alreadyDone ?? 0,
      bags: previous?.bags ?? 0,
      error: null,
      format: SYNC_FORMAT,
    };
    let status: BcSyncStatus;
    if (alreadySynced(previous, hash)) {
      status = { ...previous, checkedAt: base.checkedAt, name: base.name, sentAt: base.sentAt };
    } else {
      try {
        const result = await syncExport(api, zip, now);
        status = { ...base, syncedAt: base.checkedAt, filled: result.filled.length, alreadyDone: result.alreadyDone, bags: result.bags };
        await afterSync(result.filled);
      } catch (error) {
        status = { ...base, error: error instanceof Error ? error.message : String(error) };
      }
    }
    await api.storeSet(BC_STATUS_KEY, status);
    bcSync.value = status;
  } catch (error) {
    report(error);
  } finally {
    running = false;
  }
}

async function followSyncElsewhere(): Promise<void> {
  const status = await client.value.storeGet<BcSyncStatus>(BC_STATUS_KEY).catch(() => null);
  if (!status) return;
  const known = bcSync.value;
  bcSync.value = status;
  if (known && known.syncedAt === status.syncedAt) return;
  await loadCoffees();
  await loadRecentCoffees();
}

export function startBcSync(): void {
  void client.value
    .storeGet<BcSyncStatus>(BC_STATUS_KEY)
    .then((status) => (bcSync.value = status))
    .catch(() => undefined);
  if (!embedded) {
    setInterval(() => void followSyncElsewhere(), POLL_MS);
    return;
  }
  setTimeout(() => void checkBeanconquerorInbox(), FIRST_CHECK_MS);
  setInterval(() => void checkBeanconquerorInbox(), POLL_MS);
}
