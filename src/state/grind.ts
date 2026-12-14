import { computed } from '@preact/signals';
import type { ShotRecord } from '../api/types';
import {
  foldBean,
  grindAdvice,
  isValidPoint,
  modelAdvice,
  signalAdvice,
  type Advice,
  type BrewPoint,
  type BrewSignals,
} from '../domain/advice';
import { cleanCoffeeName, sameCoffee } from '../domain/coffee';
import { extractionYield } from '../domain/metrics';
import { FILTER3_TITLE } from '../domain/profile';
import { brewInputs, client, memory, saveMemory } from './store';

const HISTORY_LIMIT = 100;

type ShotSummary = Pick<ShotRecord, 'id' | 'timestamp' | 'annotations' | 'workflow'>;

export function pointFromShot(shot: ShotSummary): BrewPoint | null {
  const a = shot.annotations ?? {};
  if ((a.extras?.filter3 as { waterOnly?: boolean } | undefined)?.waterOnly) return null;
  const ctx = shot.workflow.context ?? {};
  const dose = a.actualDoseWeight || ctx.targetDoseWeight || 0;
  const ey = a.drinkEy || (a.drinkTds ? extractionYield(a.drinkTds, a.actualYield ?? 0, dose) : null);
  const point = { at: Date.parse(shot.timestamp), grind: Number.parseFloat(ctx.grinderSetting ?? ''), ey };
  return isValidPoint(point) ? point : null;
}

export async function beanPoints(coffeeName: string, excludeShotId?: string | null): Promise<BrewPoint[]> {
  if (!coffeeName) return [];
  const search = cleanCoffeeName(coffeeName);
  const page = await client.value.shots({ search, profileTitle: FILTER3_TITLE, limit: HISTORY_LIMIT });
  return page.items
    .filter((shot) => shot.id !== excludeShotId && sameCoffee(shot.workflow.context?.coffeeName, coffeeName))
    .map(pointFromShot)
    .filter((p): p is BrewPoint => p != null);
}

export function adviceFor(points: BrewPoint[], grind: number | null, signals: BrewSignals): Advice {
  return grindAdvice({ points, grind, now: Date.now(), signals });
}

export async function rememberNextGrind(
  coffeeName: string,
  grind: number | null,
  points: BrewPoint[],
  signals: BrewSignals,
): Promise<void> {
  const state = grind != null && Number.isFinite(grind) ? foldBean(points) : null;
  await saveMemory({
    ...memory.value,
    nextGrind: { coffeeName, grind, state, fallback: state ? null : signalAdvice(signals) },
  });
}

export async function refreshNextGrind(coffeeName: string): Promise<void> {
  const current = memory.value.nextGrind;
  if (!current || !sameCoffee(current.coffeeName, coffeeName) || !coffeeName) return;
  const points = await beanPoints(coffeeName);
  const state = current.grind != null ? foldBean(points) : null;
  await saveMemory({ ...memory.value, nextGrind: { ...current, state, fallback: state ? null : current.fallback } });
}

export const nextAdvice = computed<Advice | null>(() => {
  const next = memory.value.nextGrind;
  const inputs = brewInputs.value;
  if (!next || !sameCoffee(next.coffeeName, inputs.coffeeName)) return null;
  const grind = Number.parseFloat(inputs.grindSetting);
  if (next.state && Number.isFinite(grind)) return modelAdvice(next.state, grind, Date.now());
  const unchanged = next.grind == null ? !Number.isFinite(grind) : grind === next.grind;
  return next.fallback && unchanged ? next.fallback : null;
});
