import { describe, expect, it } from 'vitest';
import brew1221 from './fixtures/cup-2026-12-21.json';
import brew1223 from './fixtures/cup-2026-12-23.json';
import {
  addCupReading,
  currentCupG,
  endCupWatch,
  startCupWatch,
  SETTLE_TIMEOUT_S,
  type CupWatch,
} from '../src/domain/settle';

const START = 1_000_000;

function feed(watch: CupWatch, readings: [seconds: number, weight: number, flow: number][]): CupWatch {
  return readings.reduce((w, [s, weight, flow]) => addCupReading(w, START + s * 1000, weight, flow), watch);
}

function draining(fromS: number, toS: number, fromG: number, rateGS: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let s = fromS; s <= toS + 1e-9; s += 0.5) out.push([s, fromG + (s - fromS) * rateGS, rateGS]);
  return out;
}

function steady(fromS: number, toS: number, weight: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let s = fromS; s <= toS + 1e-9; s += 0.5) out.push([s, weight, 0]);
  return out;
}

describe('cup watch after the brew', () => {
  it('keeps watching while the drip pauses, because the bed can start draining again', () => {
    let watch = startCupWatch(293, START);
    watch = feed(watch, [...draining(0, 30, 293, 1.2), ...steady(30.5, 60, 329)]);
    expect(watch.result).toBeNull();
    expect(currentCupG(watch)).toBe(329);
  });

  it('ignores a brief press on the cup while it drains', () => {
    let watch = startCupWatch(300, START);
    watch = feed(watch, [...draining(0, 10, 300, 1), [10.5, 340, 30], [11, 310.5, -30], ...steady(11.5, 17, 311)]);
    watch = feed(watch, [[17.5, 0.4, -200]]);
    expect(watch.result).toMatchObject({ status: 'lifted', weightG: 311 });
  });

  it('records the weight before the cup was lifted, and says it was lifted', () => {
    let watch = startCupWatch(293, START);
    watch = feed(watch, [...draining(0, 20, 293, 1), [20.5, 120, -150], [21, 0.4, -120]]);
    expect(watch.result).toMatchObject({ status: 'lifted', weightG: 312.5, drainG: 19.5, afterS: 20.5 });
  });

  it('ignores the press of grabbing the carafe before lifting it', () => {
    let watch = startCupWatch(293, START);
    watch = feed(watch, [...draining(0, 20, 293, 1), [20.5, 340, 40], [21, 352, 20], [21.5, 120, -300], [22, 0.3, -200]]);
    expect(watch.result?.status).toBe('lifted');
    expect(watch.result?.weightG).toBe(312.5);
  });

  it('keeps showing the draining weight while the carafe is pressed', () => {
    let watch = feed(startCupWatch(300, START), draining(0, 6, 300, 1));
    watch = feed(watch, [[6.5, 335, 50], [7, 338, 10], [7.5, 337, 0]]);
    expect(currentCupG(watch)).toBe(305.5);
  });

  it('follows a new level that holds for 3 s, such as a cup set back down', () => {
    let watch = feed(startCupWatch(300, START), draining(0, 4, 300, 1));
    watch = feed(watch, [[4.5, 330, 30], ...steady(5, 10, 330)]);
    expect(currentCupG(watch)).toBe(330);
    watch = feed(watch, [[10.5, 0.4, -200]]);
    expect(watch.result).toMatchObject({ status: 'lifted', weightG: 330 });
  });

  it('keeps a trace of the readings after the brew, two a second', () => {
    const watch = feed(startCupWatch(300, START), [...draining(0, 4, 300, 1), ...steady(4.5, 10, 304), [10.5, 0.4, -200]]);
    expect(watch.result?.status).toBe('lifted');
    expect(watch.result?.trace?.slice(0, 3)).toEqual([
      [0, 300, 1],
      [0.5, 300.5, 1],
      [1, 301, 1],
    ]);
  });

  it('says the cup was lifted if it is already off the scale when watching starts', () => {
    const watch = feed(startCupWatch(293, START), [[0.5, 0.2, 0]]);
    expect(watch.result).toMatchObject({ status: 'lifted', weightG: null, drainG: null, afterS: 0.5 });
  });

  it('gives up after 3 minutes of dripping and keeps the last weight', () => {
    let watch = startCupWatch(280, START);
    watch = feed(watch, draining(0, SETTLE_TIMEOUT_S + 1, 280, 0.4));
    expect(watch.result?.status).toBe('timeout');
    expect(watch.result?.afterS).toBe(SETTLE_TIMEOUT_S);
    expect(watch.result?.weightG).toBeCloseTo(280 + SETTLE_TIMEOUT_S * 0.4, 0);
  });

  it('stops changing once it has a result', () => {
    let watch = feed(startCupWatch(300, START), [...steady(0, 6, 305), [6.5, 0.4, -200]]);
    const lifted = watch.result;
    expect(lifted?.status).toBe('lifted');
    watch = feed(watch, steady(7, 20, 400));
    expect(watch.result).toBe(lifted);
  });

  it('can be ended early, for example when the scale disconnects', () => {
    const watch = endCupWatch(feed(startCupWatch(300, START), draining(0, 8, 300, 1)), 'disconnected', START + 9000);
    expect(watch.result).toMatchObject({ status: 'disconnected', weightG: 307.5, drainG: 7.5, afterS: 9 });
    expect(endCupWatch(startCupWatch(300, START), 'interrupted', START + 1000).result).toMatchObject({
      status: 'interrupted',
      weightG: null,
      drainG: null,
      afterS: 1,
    });
  });

  it('shows the current cup weight while draining, then the result', () => {
    let watch = feed(startCupWatch(300, START), draining(0, 4, 300, 1));
    expect(currentCupG(watch)).toBe(303.5);
    watch = feed(watch, [[4.5, 380, 40]]);
    expect(currentCupG(watch)).toBe(303.5);
    watch = feed(watch, steady(5, 11, 305));
    expect(currentCupG(watch)).toBe(305);
  });
});

type Trace = { finalWeightG: number; readings: [ms: number, weight: number, flow: number][] };

function replay(trace: Trace, untilMs = Infinity): CupWatch {
  return trace.readings
    .filter(([ms]) => ms <= untilMs)
    .reduce((w, [ms, weight, flow]) => addCupReading(w, START + ms, weight, flow), startCupWatch(trace.finalWeightG, START));
}

function lift(watch: CupWatch, ms: number): CupWatch {
  return addCupReading(watch, START + ms, 0.4, -150);
}

describe('cup watch replaying real brews', () => {
  it('2026-12-21: does not stop at the 296 g pause, and saves 301.6 g when the carafe is lifted', () => {
    const watch = replay(brew1221 as Trace);
    expect(watch.result).toBeNull();
    expect(lift(watch, 54_600).result).toMatchObject({ status: 'lifted', weightG: 301.6, drainG: 7.2, afterS: 54.6 });
  });

  it('2026-12-23: follows the drain past the 296.8 g stall to about 301 g', () => {
    const trace = brew1223 as Trace;
    const stalled = replay(trace, 8_000);
    expect(stalled.result).toBeNull();
    expect(currentCupG(stalled)).toBeCloseTo(296.8, 0);
    const later = replay(trace);
    expect(later.result).toBeNull();
    expect(currentCupG(later)).toBeGreaterThanOrEqual(301);
    expect(lift(later, 117_000).result).toMatchObject({ status: 'lifted', drainG: 7.8 });
  });

  it('2026-12-23: keeps the drained weight if the carafe is still on the scale at 3 minutes', () => {
    const trace = brew1223 as Trace;
    const [lastMs, lastG] = trace.readings[trace.readings.length - 1];
    let watch = replay(trace);
    for (let ms = lastMs + 250; ms < SETTLE_TIMEOUT_S * 1000; ms += 250) {
      watch = addCupReading(watch, START + ms, lastG, 0);
    }
    expect(watch.result).toBeNull();
    watch = addCupReading(watch, START + SETTLE_TIMEOUT_S * 1000, lastG, 0);
    expect(watch.result).toMatchObject({ status: 'timeout', weightG: lastG, afterS: SETTLE_TIMEOUT_S });
  });
});
