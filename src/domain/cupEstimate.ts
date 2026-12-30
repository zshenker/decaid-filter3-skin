import type { ShotRecord } from '../api/types';

const RECENT_BREWS = 5;
const MIN_BREWS = 3;
const WARN_AT_SHORT = 2;
const MAX_DRAIN_G = 25;
const MIN_GAIN_GS = 0.2;
const DRAINED: ReadonlySet<string> = new Set(['lifted', 'timeout']);

export interface PastBrew {
  at: number;
  stopReason: string | null;
  finalWeightG: number | null;
  brewTimeS: number | null;
  gainRateGs: number | null;
  cupWeightG: number | null;
  cupStatus: string | null;
  waterOnly: boolean;
}

export interface DrainEstimate {
  drainG: number;
  count: number;
}

export interface ReachCheck {
  short: number;
  of: number;
  warn: boolean;
}

interface SavedFilter3 {
  stopReason?: string | null;
  finalWeightG?: number | null;
  brewTimeS?: number | null;
  drainRateWet3?: number | null;
  programmedFlowWet3?: number | null;
  waterOnly?: boolean;
  cup?: { status?: string | null; weightG?: number | null } | null;
}

const numberOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function sustainedGain(measuredGs: number | null, pumpMlS: number | null): number | null {
  if (measuredGs == null) return null;
  return pumpMlS != null && pumpMlS > 0 ? Math.min(measuredGs, pumpMlS) : measuredGs;
}

export function pastBrewFromShot(shot: Pick<ShotRecord, 'timestamp' | 'annotations'>): PastBrew | null {
  const saved = shot.annotations?.extras?.filter3 as SavedFilter3 | undefined;
  if (!saved || typeof saved !== 'object') return null;
  return {
    at: Date.parse(shot.timestamp),
    stopReason: saved.stopReason ?? null,
    finalWeightG: numberOrNull(saved.finalWeightG),
    brewTimeS: numberOrNull(saved.brewTimeS),
    gainRateGs: sustainedGain(numberOrNull(saved.drainRateWet3), numberOrNull(saved.programmedFlowWet3)),
    cupWeightG: numberOrNull(saved.cup?.weightG),
    cupStatus: saved.cup?.status ?? null,
    waterOnly: saved.waterOnly === true,
  };
}

function newestFirst(brews: PastBrew[]): PastBrew[] {
  return [...brews].sort((a, b) => b.at - a.at);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function drainOf(brew: PastBrew): number | null {
  if (brew.waterOnly || brew.stopReason !== 'weight' || !DRAINED.has(brew.cupStatus ?? '')) return null;
  if (brew.cupWeightG == null || brew.finalWeightG == null) return null;
  const drain = brew.cupWeightG - brew.finalWeightG;
  return drain >= 0 && drain <= MAX_DRAIN_G ? drain : null;
}

export function typicalDrain(brews: PastBrew[]): DrainEstimate | null {
  const drains = newestFirst(brews)
    .map(drainOf)
    .filter((d): d is number => d != null)
    .slice(0, RECENT_BREWS);
  if (drains.length < MIN_BREWS) return null;
  return { drainG: Math.round(median(drains) * 10) / 10, count: drains.length };
}

function usableForReach(brew: PastBrew): boolean {
  return (
    !brew.waterOnly &&
    (brew.stopReason === 'weight' || brew.stopReason === 'time') &&
    brew.finalWeightG != null &&
    brew.brewTimeS != null &&
    brew.gainRateGs != null &&
    brew.gainRateGs >= MIN_GAIN_GS
  );
}

function endsShort(brew: PastBrew, stopWeightG: number, timeEndS: number): boolean {
  const missingG = stopWeightG - brew.finalWeightG!;
  if (missingG <= 0) return false;
  return brew.brewTimeS! + missingG / brew.gainRateGs! > timeEndS;
}

export function reachCheck(brews: PastBrew[], stopWeightG: number, timeEndS: number): ReachCheck | null {
  if (!(stopWeightG > 0) || !(timeEndS > 0)) return null;
  const usable = newestFirst(brews).filter(usableForReach).slice(0, RECENT_BREWS);
  if (usable.length < MIN_BREWS) return null;
  const short = usable.filter((b) => endsShort(b, stopWeightG, timeEndS)).length;
  return { short, of: usable.length, warn: short >= WARN_AT_SHORT };
}
