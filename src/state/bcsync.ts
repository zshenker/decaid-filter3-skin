import { signal } from '@preact/signals';
import {
  BC_INBOX_KEY,
  BC_STATUS_KEY,
  COFFEES_KEY,
  contentHash,
  inboxZip,
  syncExport,
  type BcInbox,
  type BcSyncStatus,
} from '../domain/bcsync';
import { embedded } from './display';
import {
  client,
  lastBrew,
  lastBrewFromShot,
  loadRecentCoffees,
  machineMode,
  openBags,
  report,
  session,
} from './store';

const POLL_MS = 60_000;
const FIRST_CHECK_MS = 5_000;

export const bcSync = signal<BcSyncStatus | null>(null);

let running = false;

function busy(): boolean {
  const mode = machineMode.value;
  return mode === 'offline' || mode === 'brewing' || mode === 'rinsing' || (session.value != null && !session.value.finished);
}

async function afterSync(filled: string[]): Promise<void> {
  const api = client.value;
  const bags = await api.storeGet<{ coffees?: typeof openBags.value }>(COFFEES_KEY).catch(() => null);
  openBags.value = bags?.coffees ?? [];
  const last = lastBrew.value;
  if (last?.shotId && filled.includes(last.shotId)) {
    const shot = await api.shot(last.shotId).catch(() => null);
    if (shot) lastBrew.value = lastBrewFromShot(shot);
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
    };
    let status: BcSyncStatus;
    if (previous && previous.hash === hash && !previous.error) {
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

export function startBcSync(): void {
  void client.value
    .storeGet<BcSyncStatus>(BC_STATUS_KEY)
    .then((status) => (bcSync.value = status))
    .catch(() => undefined);
  if (!embedded) return;
  setTimeout(() => void checkBeanconquerorInbox(), FIRST_CHECK_MS);
  setInterval(() => void checkBeanconquerorInbox(), POLL_MS);
}
