export const SAVER_BRIGHTNESS = 10;
export const DEFAULT_BRIGHTNESS = 100;

export type DisplayStep = 'dim' | 'restore' | 'none';

export function isEmbeddedUserAgent(ua: string): boolean {
  return (/Android/.test(ua) && /\bwv\b/.test(ua)) || ua.includes('Decent');
}

export function displayStep(previous: string | null, current: string): DisplayStep {
  if (current === 'offline' || previous === 'offline') return 'none';
  if (current === 'asleep') return previous === 'asleep' ? 'none' : 'dim';
  if (previous === null || previous === 'asleep') return 'restore';
  return 'none';
}

export function brightnessToRemember(requested: number | null | undefined): number | null {
  return requested != null && requested > SAVER_BRIGHTNESS ? requested : null;
}
