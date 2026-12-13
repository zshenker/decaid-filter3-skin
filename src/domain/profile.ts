import type { Profile, ProfileStep, Workflow } from '../api/types';

export const FILTER3_TITLE = 'Filter3';

export interface Phase {
  index: number;
  name: string;
  startS: number;
  durationS: number;
  temperatureC: number;
  flowMlS: number | null;
  pump: string;
}

export function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function phasesOf(profile: Profile): Phase[] {
  let start = 0;
  return profile.steps.map((step, index) => {
    const phase: Phase = {
      index,
      name: step.name || `Step ${index + 1}`,
      startS: start,
      durationS: num(step.seconds),
      temperatureC: num(step.temperature),
      flowMlS: step.pump === 'flow' ? num(step.flow) : null,
      pump: step.pump,
    };
    start += phase.durationS;
    return phase;
  });
}

export function timeEndS(profile: Profile): number {
  return profile.steps.reduce((total, step) => total + num(step.seconds), 0);
}

export function programmedWaterMl(profile: Profile): number {
  return profile.steps.reduce((total, step) => {
    if (step.pump !== 'flow') return total;
    const byTime = num(step.flow) * num(step.seconds);
    const limit = num(step.volume);
    return total + (limit > 0 ? Math.min(byTime, limit) : byTime);
  }, 0);
}

export function isFilter3(profile: Profile | undefined | null): boolean {
  return normalizeTitle(profile?.title) === normalizeTitle(FILTER3_TITLE);
}

function normalizeTitle(title: string | undefined | null): string {
  return (title ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function stopWeightOf(workflow: Workflow): number {
  return num(workflow.context?.targetYield);
}

export function withStopWeight(workflow: Workflow, grams: number): Pick<Workflow, 'profile' | 'context'> {
  return {
    profile: { ...workflow.profile, target_weight: grams },
    context: { ...(workflow.context ?? {}), targetYield: grams },
  };
}

export interface StopConditionMismatch {
  profileTargetWeight: number;
  contextTargetYield: number;
}

export function stopConditionMismatch(workflow: Workflow): StopConditionMismatch | null {
  const profileTargetWeight = num(workflow.profile.target_weight);
  const contextTargetYield = num(workflow.context?.targetYield);
  if (profileTargetWeight > 0 && Math.abs(profileTargetWeight - contextTargetYield) > 0.05) {
    return { profileTargetWeight, contextTargetYield };
  }
  return null;
}

export function updateStep(profile: Profile, index: number, patch: Partial<ProfileStep>): Profile {
  return {
    ...profile,
    steps: profile.steps.map((step, i) => (i === index ? { ...step, ...patch } : step)),
  };
}

export function phaseAt(phases: Phase[], frame: number | null | undefined): Phase | null {
  if (frame == null || frame < 0 || phases.length === 0) return null;
  return phases[Math.min(frame, phases.length - 1)];
}
