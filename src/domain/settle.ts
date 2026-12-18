export const SETTLE_S = 5;
export const SETTLE_TIMEOUT_S = 180;
const SETTLED_FLOW_GS = 0.3;
const SETTLED_RANGE_G = 1;
const LIFT_DROP_G = 20;
const RECENT_COUNT = 3;
const REFERENCE_COUNT = 5;
const KEEP_MS = (SETTLE_S + 1) * 1000;
const STEADY_STEP_G = 2;
const STEADY_DROP_G = 1;
const MAX_DRIP_GS = 2;
const REANCHOR_S = 3;
const TRACE_EVERY_S = 0.5;
const TRACE_MAX = 400;

export type CupStatus = 'settled' | 'lifted' | 'timeout' | 'disconnected' | 'interrupted';

export type CupTracePoint = [afterS: number, weightG: number, flowGS: number];

export interface CupResult {
  status: CupStatus;
  weightG: number | null;
  drainG: number | null;
  afterS: number;
  trace?: CupTracePoint[];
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
  steady: CupReading[];
  pending: CupReading[];
  trace: CupTracePoint[];
  result: CupResult | null;
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;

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
  const afterS = round1((now - watch.startedAt) / 1000);
  return { ...watch, result: { status, weightG: weight, drainG, afterS, trace: watch.trace } };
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

function follows(previous: CupReading | undefined, reading: CupReading): boolean {
  if (!previous) return true;
  const rise = reading.g - previous.g;
  const seconds = (reading.t - previous.t) / 1000;
  return rise >= -STEADY_DROP_G && rise <= STEADY_STEP_G + MAX_DRIP_GS * seconds;
}

function withSteady(watch: CupWatch, reading: CupReading): Pick<CupWatch, 'steady' | 'pending'> {
  const keep = (list: CupReading[]) => list.filter((r) => r.t >= reading.t - KEEP_MS);
  if (follows(watch.steady[watch.steady.length - 1], reading)) {
    return { steady: [...keep(watch.steady), reading], pending: [] };
  }
  const pending = follows(watch.pending[watch.pending.length - 1], reading) ? [...watch.pending, reading] : [reading];
  if (reading.t - pending[0].t >= REANCHOR_S * 1000) return { steady: keep(pending), pending: [] };
  return { steady: watch.steady, pending };
}

function withTrace(watch: CupWatch, reading: CupReading): CupTracePoint[] {
  const afterS = round1((reading.t - watch.startedAt) / 1000);
  const last = watch.trace[watch.trace.length - 1];
  if (watch.trace.length >= TRACE_MAX || (last && afterS - last[0] < TRACE_EVERY_S - 1e-6)) return watch.trace;
  return [...watch.trace, [afterS, round1(reading.g), round2(reading.flow)]];
}

export function startCupWatch(finalWeightG: number | null, now: number): CupWatch {
  return { startedAt: now, finalWeightG, readings: [], steady: [], pending: [], trace: [], result: null };
}

export function addCupReading(watch: CupWatch, now: number, weightG: number, flowGS: number): CupWatch {
  if (watch.result) return watch;
  const reading = { t: now, g: weightG, flow: flowGS };
  const traced = { ...watch, trace: withTrace(watch, reading) };
  const reference = recentMedian(watch.steady, REFERENCE_COUNT) ?? watch.finalWeightG;
  if (reference != null && weightG < reference - LIFT_DROP_G) {
    return finish(traced, 'lifted', recentMedian(watch.steady, RECENT_COUNT), now);
  }
  const readings = [...watch.readings.filter((r) => r.t >= now - KEEP_MS), reading];
  const next = { ...traced, readings, ...withSteady(watch, reading) };
  const settled = settledWeight(readings);
  if (settled != null) return finish(next, 'settled', settled, now);
  if (now - watch.startedAt >= SETTLE_TIMEOUT_S * 1000) {
    return finish(next, 'timeout', recentMedian(next.steady, RECENT_COUNT), now);
  }
  return next;
}

export function endCupWatch(watch: CupWatch, status: 'disconnected' | 'interrupted', now: number): CupWatch {
  if (watch.result) return watch;
  return finish(watch, status, recentMedian(watch.steady, RECENT_COUNT), now);
}

export function currentCupG(watch: CupWatch): number | null {
  if (watch.result) return watch.result.weightG;
  const weight = recentMedian(watch.steady, RECENT_COUNT);
  return weight == null ? null : round1(weight);
}
