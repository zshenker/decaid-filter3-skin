export const SETTLE_S = 5;
export const SETTLE_TIMEOUT_S = 180;
const SETTLED_FLOW_GS = 0.3;
const SETTLED_RANGE_G = 1;
const LIFT_DROP_G = 20;
const RECENT_COUNT = 3;
const REFERENCE_COUNT = 5;
const KEEP_MS = (SETTLE_S + 1) * 1000;

export type CupStatus = 'settled' | 'lifted' | 'timeout' | 'disconnected' | 'interrupted';

export interface CupResult {
  status: CupStatus;
  weightG: number | null;
  drainG: number | null;
  afterS: number;
}

interface CupReading {
  t: number;
  g: number;
  flow: number;
}

export interface CupWatch {
  startedAt: number;
  finalWeightG: number | null;
  readings: CupReading[];
  result: CupResult | null;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function recentMedian(readings: CupReading[], count: number): number | null {
  return median(readings.slice(-count).map((r) => r.g));
}

function finish(watch: CupWatch, status: CupStatus, weightG: number | null, now: number): CupWatch {
  const weight = weightG == null ? null : round1(weightG);
  const drainG = weight == null || watch.finalWeightG == null ? null : round1(weight - watch.finalWeightG);
  return { ...watch, result: { status, weightG: weight, drainG, afterS: round1((now - watch.startedAt) / 1000) } };
}

function settledWeight(readings: CupReading[]): number | null {
  const last = readings[readings.length - 1];
  const window = readings.filter((r) => r.t >= last.t - SETTLE_S * 1000);
  if (window.length < RECENT_COUNT || last.t - window[0].t < SETTLE_S * 1000) return null;
  if (window.some((r) => Math.abs(r.flow) > SETTLED_FLOW_GS)) return null;
  const weights = window.map((r) => r.g);
  if (Math.max(...weights) - Math.min(...weights) > SETTLED_RANGE_G) return null;
  return median(weights);
}

export function startCupWatch(finalWeightG: number | null, now: number): CupWatch {
  return { startedAt: now, finalWeightG, readings: [], result: null };
}

export function addCupReading(watch: CupWatch, now: number, weightG: number, flowGS: number): CupWatch {
  if (watch.result) return watch;
  const reference = recentMedian(watch.readings, REFERENCE_COUNT) ?? watch.finalWeightG;
  if (reference != null && weightG < reference - LIFT_DROP_G) {
    return finish(watch, 'lifted', recentMedian(watch.readings, RECENT_COUNT), now);
  }
  const readings = [...watch.readings.filter((r) => r.t >= now - KEEP_MS), { t: now, g: weightG, flow: flowGS }];
  const next = { ...watch, readings };
  const settled = settledWeight(readings);
  if (settled != null) return finish(next, 'settled', settled, now);
  if (now - watch.startedAt >= SETTLE_TIMEOUT_S * 1000) {
    return finish(next, 'timeout', recentMedian(readings, RECENT_COUNT), now);
  }
  return next;
}

export function endCupWatch(watch: CupWatch, status: 'disconnected' | 'interrupted', now: number): CupWatch {
  if (watch.result) return watch;
  return finish(watch, status, recentMedian(watch.readings, RECENT_COUNT), now);
}

export function currentCupG(watch: CupWatch): number | null {
  if (watch.result) return watch.result.weightG;
  const weight = recentMedian(watch.readings, RECENT_COUNT);
  return weight == null ? null : round1(weight);
}
