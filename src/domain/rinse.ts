import type { Profile, Workflow } from '../api/types';

export interface RinseSettings {
  amountG: number;
  temperatureC: number;
  matchFilter3Temp: boolean;
  flowMlS: number;
}

export const DEFAULT_RINSE: RinseSettings = { amountG: 50, temperatureC: 92, matchFilter3Temp: true, flowMlS: 4 };

export function filter3StartTempC(profile: Profile | undefined): number | null {
  const t = Number(profile?.steps?.[0]?.temperature);
  return Number.isFinite(t) && t >= 40 && t <= 105 ? t : null;
}

export function rinseTemperatureC(settings: RinseSettings, filter3: Profile | undefined): number {
  return (settings.matchFilter3Temp ? filter3StartTempC(filter3) : null) ?? settings.temperatureC;
}

export const RINSE_TITLE = 'Filter3 rinse';

export const RINSE_STEP_G = 10;
export const RINSE_MIN_G = 20;
export const RINSE_MAX_G = 200;

export function stepRinseAmount(amountG: number, direction: 1 | -1): number {
  return Math.min(RINSE_MAX_G, Math.max(RINSE_MIN_G, amountG + direction * RINSE_STEP_G));
}

export function rinseProfile(settings: RinseSettings, temperatureC = settings.temperatureC): Profile {
  const volumeLimit = Math.round(settings.amountG * 1.2);
  const backstopS = Math.ceil((settings.amountG / settings.flowMlS) * 2.5);
  return {
    version: '2',
    title: RINSE_TITLE,
    author: 'filter3-skin',
    notes: `Rinses the Filter3 basket with ${settings.amountG} g of water.`,
    beverage_type: 'cleaning',
    type: 'advanced',
    steps: [
      {
        name: 'Rinse',
        pump: 'flow',
        transition: 'fast',
        temperature: temperatureC,
        sensor: 'water',
        seconds: backstopS,
        volume: volumeLimit,
        weight: 0,
        flow: settings.flowMlS,
        pressure: 0,
        limiter: { value: 0, range: 0.6 },
      },
    ],
    target_weight: settings.amountG,
    target_volume: settings.amountG,
    target_volume_count_start: 0,
    tank_temperature: 0,
  };
}

export function rinseWorkflowPatch(current: Workflow, settings: RinseSettings): Pick<Workflow, 'profile' | 'context'> {
  return {
    profile: rinseProfile(settings, rinseTemperatureC(settings, current.profile)),
    context: {
      ...(current.context ?? {}),
      targetYield: settings.amountG,
      targetWaterVolume: settings.amountG,
    },
  };
}

export function restorePatch(saved: Pick<Workflow, 'profile' | 'context'>): Pick<Workflow, 'profile' | 'context'> {
  return {
    profile: saved.profile,
    context: {
      ...(saved.context ?? {}),
      targetYield: saved.context?.targetYield ?? 0,
      targetWaterVolume: saved.context?.targetWaterVolume ?? null,
    },
  };
}

export function isRinseWorkflow(workflow: Workflow | null | undefined): boolean {
  return workflow?.profile?.title === RINSE_TITLE;
}

export type RinseStage = 'idle' | 'loading' | 'armed' | 'running' | 'restoring' | 'error';

export const RINSE_ARM_MS = 5 * 60_000;

export interface RinseRecord {
  profile: Profile;
  context: Workflow['context'];
  armedAt?: number;
}

export type RinseRecovery = 'none' | 'adopt' | 'restore' | 'forget';

export function rinseRecovery(input: {
  brewing: boolean;
  workflowIsRinse: boolean;
  armedAt: number | null;
  now: number;
}): RinseRecovery {
  if (input.brewing) return 'none';
  const fresh = input.armedAt != null && input.now - input.armedAt < RINSE_ARM_MS;
  if (input.workflowIsRinse) return fresh ? 'adopt' : 'restore';
  if (input.armedAt == null || fresh) return 'none';
  return 'forget';
}
