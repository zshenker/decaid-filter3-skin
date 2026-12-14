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

export function ratio(yieldG: number | null | undefined, doseG: number | null | undefined): string {
  if (!yieldG || !doseG) return '–';
  return `1:${(yieldG / doseG).toFixed(1)}`;
}

export function readyText(seconds: number): string {
  return seconds <= 5 ? 'almost ready' : `ready in ~${clock(seconds)}`;
}
