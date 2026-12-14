import type { MachineSnapshot } from '../api/types';

const MIN_TARGET_C = 40;

export interface TemperatureReading {
  label: 'Water' | 'Group';
  now: number;
  target: number | null;
}

export function temperatureReading(snap: MachineSnapshot, brewing: boolean): TemperatureReading {
  const [label, now, target] = brewing
    ? (['Water', snap.mixTemperature, snap.targetMixTemperature] as const)
    : (['Group', snap.groupTemperature, snap.targetGroupTemperature] as const);
  return { label, now, target: target >= MIN_TARGET_C ? target : null };
}

export function isValidGrind(value: string | null | undefined): boolean {
  const n = Number.parseFloat(value ?? '');
  return Number.isFinite(n) && n > 0;
}

export function pickGrind(candidates: (string | null | undefined)[], fallback: number): string {
  return candidates.find(isValidGrind) ?? fallback.toFixed(1);
}

const HEATING_STATES = new Set(['heating', 'preheating', 'booting']);

export function isHeating(snap: MachineSnapshot): boolean {
  if (HEATING_STATES.has(snap.state.state)) return true;
  return snap.state.state === 'idle' && snap.state.substate === 'preparingForShot';
}
