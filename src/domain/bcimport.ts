import type { ShotRecord } from '../api/types';
import type { BcBrew } from './beanconqueror';

export const CONTEXT_KEYS = ['coffeeName', 'coffeeRoaster', 'grinderModel', 'grinderSetting', 'targetDoseWeight'] as const;
export const ANNOTATION_KEYS = ['actualDoseWeight', 'actualYield', 'drinkTds', 'drinkEy'] as const;
const VALID_TDS: [number, number] = [0.5, 3.0];
const VALID_EY: [number, number] = [15.0, 30.0];

type Fields = Record<string, unknown>;

export interface ImportBody {
  annotations: Fields;
  workflow: { context: Fields };
}

export interface ShotSnapshot {
  id: string;
  annotations: Fields;
  beanconqueror: unknown;
  context: Fields;
  recordedBySkin: boolean;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function grindText(grind: number): string {
  return Number.isInteger(grind) ? grind.toFixed(1) : String(grind);
}

function positive(value: number | null): number | null {
  return value != null && value > 0 ? value : null;
}

export function importBody(brew: BcBrew, importedAt: string): ImportBody {
  const dose = positive(brew.dose);
  const cup = positive(brew.beverage);
  let tds = positive(brew.tds);
  if (tds != null && !(VALID_TDS[0] <= tds && tds <= VALID_TDS[1])) tds = null;
  let ey = positive(brew.ey);
  if (ey == null && tds && cup && dose) ey = round2((tds * cup) / dose);
  if (tds == null || ey == null || !(VALID_EY[0] <= ey && ey <= VALID_EY[1])) ey = null;

  const annotations: Fields = {};
  if (dose) annotations.actualDoseWeight = dose;
  if (cup) annotations.actualYield = cup;
  if (tds) annotations.drinkTds = tds;
  if (ey) annotations.drinkEy = ey;
  annotations.extras = {
    beanconqueror: {
      brewId: brew.uuid,
      importedAt,
      grind: brew.grindRaw || null,
      roastDate: brew.roastDate || null,
    },
  };

  const context: Fields = {};
  if (brew.beanName) context.coffeeName = brew.beanName;
  if (brew.roaster) context.coffeeRoaster = brew.roaster;
  if (brew.mill) context.grinderModel = brew.mill;
  if (brew.grind != null) context.grinderSetting = grindText(brew.grind);
  if (dose) context.targetDoseWeight = dose;
  return { annotations, workflow: { context } };
}

export function snapshotOf(shot: ShotRecord): ShotSnapshot {
  const annotations = (shot.annotations ?? {}) as Fields;
  const context = (shot.workflow?.context ?? {}) as Fields;
  const extras = (annotations.extras ?? {}) as Fields;
  return {
    id: shot.id,
    annotations: Object.fromEntries(ANNOTATION_KEYS.map((k) => [k, annotations[k] ?? null])),
    beanconqueror: extras.beanconqueror ?? null,
    context: Object.fromEntries(CONTEXT_KEYS.map((k) => [k, context[k] ?? null])),
    recordedBySkin: Boolean(extras.filter3),
  };
}

function isEmpty(value: unknown): boolean {
  return value == null || value === '' || value === 0;
}

export function fillMissing(body: ImportBody, current: ShotSnapshot): ImportBody {
  const annotations = Object.fromEntries(
    Object.entries(body.annotations).filter(([k]) => k === 'extras' || isEmpty(current.annotations[k])),
  );
  const context = Object.fromEntries(
    Object.entries(body.workflow.context).filter(([k]) => isEmpty(current.context[k])),
  );
  return { annotations, workflow: { context } };
}

export function planWrite(body: ImportBody, current: ShotSnapshot): ImportBody | null {
  if (current.beanconqueror) return null;
  return current.recordedBySkin ? fillMissing(body, current) : body;
}
