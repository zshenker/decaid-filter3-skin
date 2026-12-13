import { TARGET_EY, type StopKind } from './metrics';

export type SlurryCheck = 'low' | 'ok' | 'high';

export type TasteTag = 'sour' | 'bitter' | 'weak' | 'strong' | 'sweet' | 'clean' | 'muddy' | 'astringent';

export const TASTE_TAGS: TasteTag[] = ['sweet', 'clean', 'sour', 'bitter', 'weak', 'strong', 'muddy', 'astringent'];

export { TARGET_EY };

export const GRIND_MODEL = {
  eyPerGrindUnit: -0.5,
  stepSize: 0.1,
  prior: { mean: 22, variance: 1 },
  noiseVariance: 0.81,
  driftVariancePerDay: 0.02,
  deadbandEy: 0.5,
  confidenceZ: { medium: 1, high: 2 },
  maxSteps: 5,
  slowStartG: 60,
  fastStopS: 210,
  validEy: [15, 30] as [number, number],
};

const TARGET_MID = (TARGET_EY[0] + TARGET_EY[1]) / 2;
const DAY_MS = 86_400_000;

export type Direction = 'finer' | 'coarser' | 'keep';
export type Confidence = 'high' | 'medium' | 'low';

export interface Advice {
  direction: Direction;
  steps: number;
  confidence: Confidence;
  predictedEy: number | null;
  source: 'model' | 'brew';
  reasons: string[];
}

export interface BrewPoint {
  at: number;
  grind: number;
  ey: number;
}

export interface BeanState {
  m: number;
  v: number;
  g0: number;
  at: number;
  n: number;
}

export interface BrewSignals {
  weightAt100S?: number | null;
  timeToStopWeightS?: number | null;
  stopReason?: StopKind | null;
  slurry?: SlurryCheck | null;
  taste?: TasteTag[] | null;
}

export function isValidPoint(p: { grind: number; ey: number | null }): p is BrewPoint {
  return Number.isFinite(p.grind) && p.ey != null && p.ey >= GRIND_MODEL.validEy[0] && p.ey <= GRIND_MODEL.validEy[1];
}

function withDrift(state: BeanState, at: number): number {
  const days = Math.max(0, (at - state.at) / DAY_MS);
  return state.v + GRIND_MODEL.driftVariancePerDay * days;
}

export function foldBean(points: BrewPoint[]): BeanState | null {
  let state: BeanState | null = null;
  for (const p of [...points].sort((a, b) => a.at - b.at)) {
    if (!isValidPoint(p)) continue;
    if (!state) state = { m: GRIND_MODEL.prior.mean, v: GRIND_MODEL.prior.variance, g0: p.grind, at: p.at, n: 0 };
    const v: number = withDrift(state, p.at);
    const z: number = p.ey - GRIND_MODEL.eyPerGrindUnit * (p.grind - state.g0);
    const k: number = v / (v + GRIND_MODEL.noiseVariance);
    state = { m: state.m + k * (z - state.m), v: v * (1 - k), g0: state.g0, at: p.at, n: state.n + 1 };
  }
  return state;
}

export function modelAdvice(state: BeanState, grind: number, now: number): Advice {
  const predicted = state.m + GRIND_MODEL.eyPerGrindUnit * (grind - state.g0);
  const error = predicted - TARGET_MID;
  const z = Math.abs(error) / Math.sqrt(withDrift(state, now));
  const confidence: Confidence = z >= GRIND_MODEL.confidenceZ.high ? 'high' : 'medium';
  const base = {
    predictedEy: round1(predicted),
    source: 'model' as const,
    reasons: [`Expected EY ${predicted.toFixed(1)} %`],
    confidence,
  };
  if (Math.abs(error) <= GRIND_MODEL.deadbandEy || z < GRIND_MODEL.confidenceZ.medium) {
    return { ...base, direction: 'keep', steps: 0 };
  }
  const raw = Math.round(error / (-GRIND_MODEL.eyPerGrindUnit * GRIND_MODEL.stepSize));
  return {
    ...base,
    direction: error > 0 ? 'coarser' : 'finer',
    steps: Math.min(GRIND_MODEL.maxSteps, Math.abs(raw)),
  };
}

export function signalAdvice(signals: BrewSignals): Advice {
  let score = 0;
  const reasons: string[] = [];
  if (signals.weightAt100S != null && signals.weightAt100S < GRIND_MODEL.slowStartG) {
    score += 1;
    reasons.push(`${Math.round(signals.weightAt100S)} g at 1:40`);
  }
  if (signals.timeToStopWeightS != null && signals.timeToStopWeightS < GRIND_MODEL.fastStopS) {
    score -= 1;
    reasons.push('Reached the stop weight early');
  }
  if (signals.stopReason === 'time') {
    score += 1;
    reasons.push('Ended on time');
  }
  if (signals.slurry === 'high') {
    score += 1;
    reasons.push('Slurry high');
  } else if (signals.slurry === 'low') {
    score -= 1;
    reasons.push('Slurry low');
  }
  const taste = new Set(signals.taste ?? []);
  if (taste.has('sour') || taste.has('weak')) {
    score -= 1;
    reasons.push('Sour or weak');
  }
  if (taste.has('bitter') || taste.has('astringent') || taste.has('muddy')) {
    score += 1;
    reasons.push('Bitter or harsh');
  }
  return {
    direction: score > 0 ? 'coarser' : score < 0 ? 'finer' : 'keep',
    steps: 0,
    confidence: 'low',
    predictedEy: null,
    source: 'brew',
    reasons,
  };
}

export function grindAdvice(input: { points: BrewPoint[]; grind: number | null; now: number; signals: BrewSignals }): Advice {
  const state = input.grind != null && Number.isFinite(input.grind) ? foldBean(input.points) : null;
  return state ? modelAdvice(state, input.grind!, input.now) : signalAdvice(input.signals);
}

export function adviceLabel(advice: Pick<Advice, 'direction' | 'steps' | 'confidence'>): string {
  if (advice.direction === 'keep') return 'Next: same grind';
  if (advice.confidence === 'low' || !advice.steps) return `Next: try ${advice.direction}`;
  return `Next: ${(advice.steps * GRIND_MODEL.stepSize).toFixed(1)} ${advice.direction}`;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}
