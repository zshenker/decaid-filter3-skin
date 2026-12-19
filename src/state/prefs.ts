import type { Advice, BeanState } from '../domain/advice';
import type { OneOff } from '../domain/coffee';
import { DEFAULT_RINSE, type RinseSettings } from '../domain/rinse';
import { DEFAULT_FULL_MM } from '../domain/water';

export type ThemePref = 'system' | 'light' | 'dark';

export interface Prefs {
  defaultDoseG: number;
  defaultGrind: number;
  grinderModel: string;
  grindStep: number;
  slurryCheckS: 0 | 30 | 100;
  rinse: RinseSettings;
  theme: ThemePref;
  tankFullMm: number;
  stopWhenLowWater: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  defaultDoseG: 22,
  defaultGrind: 2,
  grinderModel: 'Weber EG-1 ULF',
  grindStep: 0.1,
  slurryCheckS: 0,
  rinse: DEFAULT_RINSE,
  theme: 'system',
  tankFullMm: DEFAULT_FULL_MM,
  stopWhenLowWater: true,
};

export function mergePrefs(stored: Partial<Prefs> | null | undefined): Prefs {
  return {
    ...DEFAULT_PREFS,
    ...(stored ?? {}),
    rinse: { ...DEFAULT_RINSE, ...(stored?.rinse ?? {}) },
  };
}

export interface BrewMemory {
  doseG?: number;
  grindSetting?: string;
  coffeeName?: string;
  coffeeRoaster?: string;
  recentCoffees?: string[];
  nextGrind?: NextGrind;
  oneOff?: OneOff;
}

export interface NextGrind {
  coffeeName: string;
  grind: number | null;
  state: BeanState | null;
  fallback: Advice | null;
}
