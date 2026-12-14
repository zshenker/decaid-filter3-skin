import type { ShotMeasurement } from '../api/types';
import { phasesOf, timeEndS, type Phase } from './profile';
import type { Profile } from '../api/types';

export type StopKind = 'weight' | 'time' | 'manual' | 'unknown';

export interface BrewMetrics {
  brewTimeS: number;
  finalWeightG: number | null;
  firstDripS: number | null;
  phaseWeights: Record<string, number>;
  drainRateWet3: number | null;
  programmedFlowWet3: number | null;
  peakPressureBar: number;
  stopReason: StopKind;
  weightAt100S: number | null;
  timeToStopWeightS: number | null;
  waterOnly: boolean;
}

export interface Sample {
  t: number;
  weight: number | null;
  weightFlow: number | null;
  flow: number;
  targetFlow: number;
  pressure: number;
  frame: number;
  mixTemp: number;
  targetMixTemp: number;
  groupTemp: number;
  targetGroupTemp: number;
}

const FIRST_DRIP_G = 2;
const EARLY_STOP_TOLERANCE_G = 4;
const DRAIN_WINDOW_S = 15;
const MIN_DRAIN_GS = 0.3;
export const SIGNAL_AT_S = 100;
const CUP_BELOW_FINAL_G = 2;
const CUP_ABOVE_FINAL_G = 80;
export const TARGET_EY: [number, number] = [22, 23];

export function samplesFrom(measurements: ShotMeasurement[]): Sample[] {
  if (measurements.length === 0) return [];
  const t0 = Date.parse(measurements[0].machine.timestamp);
  return measurements.map((m) => ({
    t: (Date.parse(m.machine.timestamp) - t0) / 1000,
    weight: m.scale ? m.scale.weight : null,
    weightFlow: m.scale ? m.scale.weightFlow : null,
    flow: m.machine.flow,
    targetFlow: m.machine.targetFlow,
    pressure: m.machine.pressure,
    frame: m.machine.profileFrame,
    mixTemp: m.machine.mixTemperature,
    targetMixTemp: m.machine.targetMixTemperature,
    groupTemp: m.machine.groupTemperature,
    targetGroupTemp: m.machine.targetGroupTemperature,
  }));
}

export function firstDripS(samples: Sample[]): number | null {
  const hit = samples.find((s) => (s.weight ?? 0) >= FIRST_DRIP_G);
  return hit ? round1(hit.t) : null;
}

export function phaseWeights(samples: Sample[], phases: Phase[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const phase of phases) {
    const inPhase = samples.filter((s) => s.frame === phase.index && s.weight != null);
    if (inPhase.length > 0) result[phase.name] = round1(inPhase[inPhase.length - 1].weight!);
  }
  return result;
}

export function meanDrainRate(samples: Sample[], frame: number): number | null {
  const inPhase = samples.filter((s) => s.frame === frame && s.weight != null);
  if (inPhase.length < 2) return null;
  const first = inPhase[0];
  const last = inPhase[inPhase.length - 1];
  const dt = last.t - first.t;
  if (dt < 5) return null;
  return round2((last.weight! - first.weight!) / dt);
}

export function classifyStop(
  decisionReason: string | null | undefined,
  finalWeight: number | null,
  stopWeight: number,
  brewTimeS: number,
  timeEndS: number,
): StopKind {
  const ranFullTime = timeEndS > 0 && brewTimeS >= timeEndS - 5;
  const reachedWeight =
    finalWeight != null &&
    stopWeight > 0 &&
    (finalWeight >= stopWeight - 1 || (finalWeight >= stopWeight - EARLY_STOP_TOLERANCE_G && !ranFullTime));
  switch (decisionReason) {
    case 'targetWeight':
      return 'weight';
    case 'apiStop':
    case 'appStop':
      return 'manual';
    default:
      if (reachedWeight) return 'weight';
      if (ranFullTime) return 'time';
      if (decisionReason === 'machineEnded') return 'manual';
      return 'unknown';
  }
}

export function computeMetrics(
  measurements: ShotMeasurement[],
  profile: Profile,
  stopWeight: number,
  decisionReason?: string | null,
): BrewMetrics {
  const samples = samplesFrom(measurements);
  const phases = phasesOf(profile);
  const wet3 = phases.find((p) => /wet\s*3/i.test(p.name)) ?? null;
  const last = samples[samples.length - 1];
  const finalWeightG = last?.weight != null ? round1(last.weight) : null;
  const brewTimeS = last ? round1(last.t) : 0;
  return {
    brewTimeS,
    finalWeightG,
    firstDripS: firstDripS(samples),
    phaseWeights: phaseWeights(samples, phases),
    drainRateWet3: wet3 ? meanDrainRate(samples, wet3.index) : null,
    programmedFlowWet3: wet3?.flowMlS ?? null,
    peakPressureBar: round2(samples.reduce((max, s) => Math.max(max, s.pressure), 0)),
    stopReason: classifyStop(decisionReason, finalWeightG, stopWeight, brewTimeS, timeEndS(profile)),
    weightAt100S: roundOrNull(weightAtS(samples, SIGNAL_AT_S)),
    timeToStopWeightS: stopWeight > 0 ? roundOrNull(timeToWeightS(samples, stopWeight)) : null,
    waterOnly: isWaterOnly(samples),
  };
}

const WATER_ONLY_MIN_ML = 20;
const WATER_ONLY_CUP_SHARE = 0.5;

export function isWaterOnly(samples: Sample[]): boolean {
  const prewet = samples.filter((s) => s.frame === 0);
  const weighed = prewet.filter((s) => s.weight != null);
  if (weighed.length < 2) return false;
  const pumpedMl = dispensedMl(prewet);
  if (pumpedMl < WATER_ONLY_MIN_ML) return false;
  const cupGain = weighed[weighed.length - 1].weight! - weighed[0].weight!;
  return cupGain / pumpedMl >= WATER_ONLY_CUP_SHARE;
}

export function weightAtS(samples: Sample[], atS: number): number | null {
  let before: Sample | null = null;
  for (const s of samples) {
    if (s.weight == null) continue;
    if (s.t >= atS) {
      if (!before || s.t === atS) return s.weight;
      const f = (atS - before.t) / (s.t - before.t);
      return before.weight! + f * (s.weight - before.weight!);
    }
    before = s;
  }
  return null;
}

export function timeToWeightS(samples: Sample[], targetG: number): number | null {
  const weighed = samples.filter((s) => s.weight != null);
  const last = weighed[weighed.length - 1];
  if (!last) return null;
  let before: Sample | null = null;
  for (const s of weighed) {
    if (s.weight! >= targetG) {
      if (!before) return s.t;
      const f = (targetG - before.weight!) / (s.weight! - before.weight!);
      return before.t + f * (s.t - before.t);
    }
    before = s;
  }
  const windowStart = weightAtS(weighed, last.t - DRAIN_WINDOW_S);
  const drain = windowStart == null ? 0 : (last.weight! - windowStart) / DRAIN_WINDOW_S;
  return last.t + (targetG - last.weight!) / Math.max(drain, MIN_DRAIN_GS);
}

export function cupReading(finalWeightG: number | null, scaleG: number | null): number | null {
  if (finalWeightG == null || scaleG == null) return null;
  if (scaleG < finalWeightG - CUP_BELOW_FINAL_G || scaleG > finalWeightG + CUP_ABOVE_FINAL_G) return null;
  return round1(scaleG);
}

export function tdsBand(doseG: number, cupG: number): [number, number] | null {
  if (!(doseG > 0) || !(cupG > 0)) return null;
  return [round2((TARGET_EY[0] * doseG) / cupG), round2((TARGET_EY[1] * doseG) / cupG)];
}

export interface StopProjection {
  weightEtaS: number | null;
  timeEndS: number;
  likely: 'weight' | 'time' | null;
}

export function projectStop(
  elapsedS: number,
  weightG: number | null,
  weightFlowGs: number | null,
  stopWeightG: number,
  timeEndS: number,
): StopProjection {
  let weightEtaS: number | null = null;
  if (weightG != null && stopWeightG > 0) {
    if (weightG >= stopWeightG) weightEtaS = elapsedS;
    else if (weightFlowGs != null && weightFlowGs > 0.05) {
      weightEtaS = elapsedS + (stopWeightG - weightG) / weightFlowGs;
    }
  }
  const likely =
    weightEtaS == null ? (stopWeightG > 0 && weightG != null ? null : 'time') : weightEtaS < timeEndS ? 'weight' : 'time';
  return { weightEtaS: weightEtaS == null ? null : round1(weightEtaS), timeEndS, likely };
}

export function extractionYield(tdsPercent: number, beverageG: number, doseG: number): number | null {
  if (!(tdsPercent > 0) || !(beverageG > 0) || !(doseG > 0)) return null;
  return round2((tdsPercent * beverageG) / doseG);
}

export function smooth(values: (number | null)[], times: number[], windowS: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let start = 0;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v != null) {
      sum += v;
      count++;
    }
    while (times[i] - times[start] > windowS) {
      const old = values[start];
      if (old != null) {
        sum -= old;
        count--;
      }
      start++;
    }
    out[i] = count > 0 ? sum / count : null;
  }
  return out;
}

function roundOrNull(v: number | null): number | null {
  return v == null ? null : round1(v);
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function dispensedMl(samples: Sample[]): number {
  let total = 0;
  for (let i = 1; i < samples.length; i++) {
    total += samples[i].flow * (samples[i].t - samples[i - 1].t);
  }
  return total;
}
