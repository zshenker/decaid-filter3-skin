export const READY_OFFSET_C = 10;
const RATE_WINDOW_S = 12;
const MIN_SPAN_S = 8;
const MIN_RISE_C = 0.5;
const RESYNC_S = 8;

export interface TempPoint {
  t: number;
  c: number;
}

export function warmupEstimateS(points: TempPoint[], targetC: number): number | null {
  const last = points[points.length - 1];
  if (!last) return null;
  const finish = targetC - READY_OFFSET_C;
  const window = points.filter((p) => p.t >= last.t - RATE_WINDOW_S * 1000);
  const first = window[0];
  const spanS = (last.t - first.t) / 1000;
  if (spanS < MIN_SPAN_S) return null;
  if (last.c >= finish) return 0;
  const rise = last.c - first.c;
  if (rise < MIN_RISE_C) return null;
  return Math.round((finish - last.c) / (rise / spanS));
}

export function nextCountdown(endsAt: number | null, estimateS: number | null, now: number): number | null {
  if (estimateS == null) return null;
  const proposed = now + estimateS * 1000;
  if (endsAt != null && Math.abs(endsAt - proposed) <= RESYNC_S * 1000) return endsAt;
  return proposed;
}
