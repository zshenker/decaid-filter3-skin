export function clock(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '–:––';
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function grams(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return '–';
  return value.toFixed(digits);
}

export function fixed(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return '–';
  return value.toFixed(digits);
}

export function dateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function shortDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function frozenBagLine(bag: {
  roaster: string | null;
  roastDate: string | null;
  frozenDate: string | null;
}): string {
  return [
    bag.roaster,
    bag.roastDate ? `Roasted ${shortDate(bag.roastDate)}` : null,
    bag.frozenDate ? `Frozen ${shortDate(bag.frozenDate)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function ratio(yieldG: number | null | undefined, doseG: number | null | undefined): string {
  if (!yieldG || !doseG) return '–';
  return `1:${(yieldG / doseG).toFixed(1)}`;
}

export function readyText(seconds: number): string {
  return seconds <= 5 ? 'almost ready' : `ready in ~${clock(seconds)}`;
}

export interface SyncLine {
  title: string;
  detail: string;
  bad: boolean;
}

export function bcSyncLine(
  status: { checkedAt: string; syncedAt: string | null; filled: number; bags: number; error: string | null } | null,
  when: (iso: string) => string = dateTime,
): SyncLine {
  if (!status) return { title: 'Not synced yet', detail: 'Waiting for a backup from the iPhone Shortcut.', bad: false };
  if (status.error) return { title: `Backup from ${when(status.checkedAt)} not read`, detail: status.error, bad: true };
  const brews = status.filled === 1 ? '1 brew' : `${status.filled} brews`;
  const bags = status.bags === 1 ? '1 open bag' : `${status.bags} open bags`;
  const synced = status.syncedAt ? when(status.syncedAt) : when(status.checkedAt);
  const checked = status.syncedAt && status.syncedAt !== status.checkedAt ? ` · no changes since, checked ${when(status.checkedAt)}` : '';
  return { title: `Synced ${synced}`, detail: `Filled ${brews} · ${bags}${checked}`, bad: false };
}
