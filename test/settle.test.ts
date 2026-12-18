import { describe, expect, it } from 'vitest';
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
  it('settles on the median weight once dripping has stopped for 5 s', () => {
    let watch = startCupWatch(293, START);
    watch = feed(watch, draining(0, 30, 293, 1.2));
    expect(watch.result).toBeNull();
    watch = feed(watch, [...steady(30.5, 33, 329), [33.5, 329.4, 0.1], ...steady(34, 36, 329)]);
    expect(watch.result).toMatchObject({ status: 'settled', weightG: 329, drainG: 36, afterS: 35.5 });
  });

  it('ignores a brief press on the cup while it drains', () => {
    let watch = startCupWatch(300, START);
    watch = feed(watch, [...draining(0, 10, 300, 1), [10.5, 340, 30], [11, 310.5, -30], ...steady(11.5, 17, 311)]);
    expect(watch.result?.status).toBe('settled');
    expect(watch.result?.weightG).toBe(311);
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

  it('follows a new level that holds for 5 s, such as a cup set back down', () => {
    let watch = feed(startCupWatch(300, START), draining(0, 4, 300, 1));
    watch = feed(watch, [[4.5, 330, 30], ...steady(5, 10, 330)]);
    expect(watch.result?.status).toBe('settled');
    expect(watch.result?.weightG).toBe(330);
  });

  it('keeps a trace of the readings after the brew, two a second', () => {
    const watch = feed(startCupWatch(300, START), [...draining(0, 4, 300, 1), ...steady(4.5, 10, 304)]);
    expect(watch.result?.status).toBe('settled');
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
    let watch = feed(startCupWatch(300, START), steady(0, 6, 305));
    const settled = watch.result;
    watch = feed(watch, steady(6.5, 20, 400));
    expect(watch.result).toBe(settled);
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
