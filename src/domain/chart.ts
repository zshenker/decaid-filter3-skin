import { smooth, type Sample } from './metrics';

const MIN_REAL_TARGET_C = 40;
const DRAIN_SMOOTH_S = 2;

export interface ChartSeries {
  t: number[];
  weight: (number | null)[];
  drain: (number | null)[];
  flow: (number | null)[];
  setFlow: (number | null)[];
  pressure: (number | null)[];
  temp: (number | null)[];
  setTemp: (number | null)[];
  water: (number | null)[];
}

export function chartSeries(samples: Sample[]): ChartSeries {
  const t = samples.map((s) => s.t);
  return {
    t,
    weight: samples.map((s) => s.weight),
    drain: smooth(
      samples.map((s) => s.weightFlow),
      t,
      DRAIN_SMOOTH_S,
    ),
    flow: samples.map((s) => s.flow),
    setFlow: samples.map((s) => (s.targetFlow >= 0 ? s.targetFlow : null)),
    pressure: samples.map((s) => s.pressure),
    temp: samples.map((s) => (s.groupTemp >= MIN_REAL_TARGET_C ? s.groupTemp : null)),
    setTemp: samples.map((s) => (s.targetGroupTemp >= MIN_REAL_TARGET_C ? s.targetGroupTemp : null)),
    water: samples.map((s) => (s.mixTemp >= MIN_REAL_TARGET_C ? s.mixTemp : null)),
  };
}

export function axisMax(values: (number | null)[], floor: number, step: number): number {
  const max = values.reduce<number>((m, v) => (v != null && v > m ? v : m), 0);
  return Math.max(floor, Math.ceil(max / step) * step);
}

export function tempRange(...series: (number | null)[][]): [number, number] {
  const values = series.flat().filter((v): v is number => v != null);
  if (values.length === 0) return [85, 95];
  const lo = Math.floor((Math.min(...values) - 1) / 5) * 5;
  const hi = Math.ceil((Math.max(...values) + 1) / 5) * 5;
  return [lo, Math.max(hi, lo + 10)];
}

export function lastValue(values: (number | null)[]): number | null {
  for (let i = values.length - 1; i >= 0; i--) {
    const v = values[i];
    if (v != null) return v;
  }
  return null;
}
