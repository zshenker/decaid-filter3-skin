const MM_TO_ML = [
  0, 16, 43, 70, 97, 124, 151, 179, 206, 233, 261, 288, 316, 343, 371, 398, 426, 453, 481, 509, 537, 564, 592, 620,
  648, 676, 704, 732, 760, 788, 816, 844, 872, 900, 929, 957, 985, 1013, 1042, 1070, 1104, 1138, 1172, 1207, 1242,
  1277, 1312, 1347, 1382, 1417, 1453, 1488, 1523, 1559, 1594, 1630, 1665, 1701, 1736, 1772, 1808, 1843, 1879, 1915,
  1951, 1986,
];

const SENSOR_OFFSET_MM = 5;

export const DEFAULT_FULL_MM = MM_TO_ML.length - 1 - SENSOR_OFFSET_MM;

export function levelToMl(levelMm: number): number {
  const index = Math.min(Math.max(0, Math.floor(levelMm + SENSOR_OFFSET_MM)), MM_TO_ML.length - 1);
  return MM_TO_ML[index];
}

export type WaterSeverity = 'ok' | 'low' | 'empty';

export interface WaterStatus {
  ml: number;
  usableMl: number;
  percent: number;
  brewsLeft: number;
  severity: WaterSeverity;
}

export function waterStatus(
  currentMm: number,
  refillMm: number,
  fullMm: number,
  mlPerBrew: number,
): WaterStatus {
  const ml = levelToMl(currentMm);
  const refillMl = levelToMl(refillMm);
  const fullMl = Math.max(levelToMl(fullMm), refillMl + 1);
  const usableMl = Math.max(0, ml - refillMl);
  const percent = Math.round(Math.min(1, Math.max(0, usableMl / (fullMl - refillMl))) * 100);
  const brewsLeft = mlPerBrew > 0 ? Math.floor(usableMl / mlPerBrew) : 0;
  const severity: WaterSeverity = usableMl <= 0 ? 'empty' : brewsLeft < 1 ? 'low' : 'ok';
  return { ml, usableMl, percent, brewsLeft, severity };
}

export function tankLabel(status: WaterStatus): string {
  const base = `Tank ${Math.round(status.percent / 5) * 5}%`;
  if (status.severity === 'empty') return `${base} · Refill`;
  if (status.severity === 'low') return `${base} · Too low for a brew`;
  return status.brewsLeft === 1 ? `${base} · 1 brew left` : base;
}

export interface WaterNeed {
  canBrew: boolean;
  canRinse: boolean;
  shortMl: number;
}

export function waterNeed(status: WaterStatus | null, brewMl: number, rinseMl: number): WaterNeed {
  if (!status) return { canBrew: true, canRinse: true, shortMl: 0 };
  const shortMl = Math.max(0, Math.round(brewMl - status.usableMl));
  return { canBrew: shortMl === 0, canRinse: status.usableMl >= rinseMl, shortMl };
}

export const LEVEL_WINDOW_MS = 30_000;

export interface LevelReading {
  t: number;
  mm: number;
}

export function smoothLevel(readings: LevelReading[], now: number, windowMs = LEVEL_WINDOW_MS): number | null {
  const recent = readings
    .filter((r) => r.t >= now - windowMs)
    .map((r) => r.mm)
    .sort((a, b) => a - b);
  if (recent.length === 0) return null;
  const mid = Math.floor(recent.length / 2);
  return recent.length % 2 ? recent[mid] : (recent[mid - 1] + recent[mid]) / 2;
}
