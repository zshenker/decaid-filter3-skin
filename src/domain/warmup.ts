import type { MachineSnapshot } from '../api/types';

export const READY_OFFSET_C = 10;
const RATE_WINDOW_S = 12;
const MIN_SPAN_S = 8;
const MIN_RISE_C = 0.5;
const RESYNC_S = 8;

export interface TempPoint {
  t: number;
  c: number;
}

export const MIX_NEAR_TARGET_C = 3;
export const SLOWDOWN_C = 63;
export const FAST_RATE_C_S = 0.7;
export const SLOW_RATE_C_S = 0.3;
const MEASURED_RATE_FROM_C = SLOWDOWN_C + 3;

function twoSpeedEstimateS(groupC: number, finishC: number): number {
  const fastUntil = Math.min(SLOWDOWN_C, finishC);
  const fastS = Math.max(0, fastUntil - groupC) / FAST_RATE_C_S;
  const slowS = Math.max(0, finishC - Math.max(groupC, fastUntil)) / SLOW_RATE_C_S;
  return Math.round(fastS + slowS);
}

export function warmupEstimateS(points: TempPoint[], targetC: number, mixC?: number): number | null {
  const last = points[points.length - 1];
  if (!last) return null;
  if (mixC != null && mixC >= targetC - MIX_NEAR_TARGET_C) return 0;
  const finish = targetC - READY_OFFSET_C;
  const window = points.filter((p) => p.t >= last.t - RATE_WINDOW_S * 1000);
  const first = window[0];
  const spanS = (last.t - first.t) / 1000;
  if (spanS < MIN_SPAN_S) return null;
  if (last.c >= finish) return 0;
  const rise = last.c - first.c;
  if (rise < MIN_RISE_C) return null;
  if (last.c < MEASURED_RATE_FROM_C) return twoSpeedEstimateS(last.c, finish);
  return Math.round((finish - last.c) / (rise / spanS));
}

export function nextCountdown(endsAt: number | null, estimateS: number | null, now: number): number | null {
  if (estimateS == null) return null;
  const proposed = now + estimateS * 1000;
  if (endsAt != null && Math.abs(endsAt - proposed) <= RESYNC_S * 1000) return endsAt;
  return proposed;
}

const SAMPLE_EVERY_MS = 1000;
const MAX_SAMPLES = 900;
const MIN_RECORD_S = 5;
const SAME_WARMUP_MS = 60_000;

export type WarmupSample = [seconds: number, groupC: number, mixC: number, estimateS: number | null];

export interface WarmupRecord {
  startedAt: string;
  prevState: string | null;
  targetC: number;
  startGroupC: number;
  samples: WarmupSample[];
  readyS?: number;
  readyGroupC?: number;
  readyMixC?: number;
  endState?: string;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

export function startRecord(snap: MachineSnapshot, prevState: string | null, now: number): WarmupRecord {
  return {
    startedAt: new Date(now).toISOString(),
    prevState,
    targetC: snap.targetGroupTemperature,
    startGroupC: round1(snap.groupTemperature),
    samples: [[0, round1(snap.groupTemperature), round1(snap.mixTemperature), null]],
  };
}

export function addSample(record: WarmupRecord, snap: MachineSnapshot, now: number, estimateS: number | null): WarmupRecord {
  const start = Date.parse(record.startedAt);
  const last = record.samples[record.samples.length - 1];
  const seconds = (now - start) / 1000;
  if (record.samples.length >= MAX_SAMPLES || (last && (seconds - last[0]) * 1000 < SAMPLE_EVERY_MS)) return record;
  const sample: WarmupSample = [round1(seconds), round1(snap.groupTemperature), round1(snap.mixTemperature), estimateS];
  return { ...record, samples: [...record.samples, sample] };
}

export function finishRecord(record: WarmupRecord, snap: MachineSnapshot, now: number): WarmupRecord {
  return {
    ...record,
    readyS: round1((now - Date.parse(record.startedAt)) / 1000),
    readyGroupC: round1(snap.groupTemperature),
    readyMixC: round1(snap.mixTemperature),
    endState: `${snap.state.state}/${snap.state.substate}`,
  };
}

export function keepRecord(existing: WarmupRecord[], record: WarmupRecord, max: number): WarmupRecord[] {
  if ((record.readyS ?? 0) < MIN_RECORD_S) return existing;
  const start = Date.parse(record.startedAt);
  if (existing.some((r) => Math.abs(Date.parse(r.startedAt) - start) < SAME_WARMUP_MS)) return existing;
  return [...existing, record].slice(-max);
}
