export interface MatchShot {
  id: string;
  ts: number;
  finalWeight: number | null;
}

export interface MatchBrew {
  ts: number;
  beverage: number | null;
}

export interface MatchPair {
  shot: number;
  brew: number;
  delayS: number;
  dripG: number | null;
  outer: boolean;
  yieldMismatch: boolean;
}

const CORE: [number, number] = [-180, 1800];
const OUTER: [number, number] = [-900, 3600];
const DRIP_OK: [number, number] = [-5, 70];

export function timeScore(d: number): number {
  if (CORE[0] <= d && d <= CORE[1]) return 2.0 - Math.abs(d - 300) / 3600;
  if (OUTER[0] <= d && d < CORE[0]) return (1.0 * (d - OUTER[0])) / (CORE[0] - OUTER[0]);
  if (CORE[1] < d && d <= OUTER[1]) return (1.0 * (OUTER[1] - d)) / (OUTER[1] - CORE[1]);
  return 0.0;
}

export function yieldScore(shot: MatchShot, brew: MatchBrew): [number, number | null] {
  if (shot.finalWeight == null || brew.beverage == null) return [0.0, null];
  const drip = brew.beverage - shot.finalWeight;
  return [DRIP_OK[0] <= drip && drip <= DRIP_OK[1] ? 0.5 : -0.75, drip];
}

function lowerBound(keys: number[], value: number): number {
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function candidates(shots: MatchShot[], brews: MatchBrew[]): Map<number, Map<number, number>> {
  const keys = brews.map((b) => b.ts);
  const out = new Map<number, Map<number, number>>();
  shots.forEach((shot, i) => {
    for (let j = lowerBound(keys, shot.ts + OUTER[0]); j < brews.length && keys[j] <= shot.ts + OUTER[1]; j++) {
      const ts = timeScore(keys[j] - shot.ts);
      if (ts <= 0) continue;
      const [ys] = yieldScore(shot, brews[j]);
      if (ts + ys > 0) {
        if (!out.has(i)) out.set(i, new Map());
        out.get(i)!.set(j, ts + ys);
      }
    }
  });
  return out;
}

function align(n: number, m: number, weights: Map<number, Map<number, number>>): [number, number][] {
  let prev = new Float64Array(m + 1);
  const back: Uint8Array[] = [];
  for (let i = 1; i <= n; i++) {
    const cur = new Float64Array(m + 1);
    const choice = new Uint8Array(m + 1);
    const cand = weights.get(i - 1);
    for (let j = 1; j <= m; j++) {
      let best = prev[j];
      let how = 0;
      if (cur[j - 1] > best) {
        best = cur[j - 1];
        how = 1;
      }
      const w = cand?.get(j - 1);
      if (w !== undefined && prev[j - 1] + w > best) {
        best = prev[j - 1] + w;
        how = 2;
      }
      cur[j] = best;
      choice[j] = how;
    }
    back.push(choice);
    prev = cur;
  }
  const pairs: [number, number][] = [];
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const how = back[i - 1][j];
    if (how === 2) {
      pairs.push([i - 1, j - 1]);
      i--;
      j--;
    } else if (how === 1) j--;
    else i--;
  }
  return pairs.reverse();
}

export function matchBrews(shots: MatchShot[], brews: MatchBrew[]): MatchPair[] {
  const pairs = align(shots.length, brews.length, candidates(shots, brews));
  return pairs.map(([i, j]) => {
    const delayS = brews[j].ts - shots[i].ts;
    const [ys, drip] = yieldScore(shots[i], brews[j]);
    return {
      shot: i,
      brew: j,
      delayS,
      dripG: drip,
      outer: !(CORE[0] <= delayS && delayS <= CORE[1]),
      yieldMismatch: ys < 0,
    };
  });
}

export function isCleanMatch(pair: MatchPair): boolean {
  return !pair.outer && !pair.yieldMismatch;
}
