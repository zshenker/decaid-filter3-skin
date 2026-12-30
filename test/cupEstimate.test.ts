import { describe, expect, it } from 'vitest';
import type { ShotRecord } from '../src/api/types';
import { pastBrewFromShot, reachCheck, typicalDrain, type PastBrew } from '../src/domain/cupEstimate';

function brew(over: Partial<PastBrew> = {}): PastBrew {
  return {
    at: 0,
    stopReason: 'weight',
    finalWeightG: 294,
    brewTimeS: 250,
    gainRateGs: 1.5,
    cupWeightG: 301,
    cupStatus: 'lifted',
    waterOnly: false,
    ...over,
  };
}

function shot(filter3: Record<string, unknown> | null, timestamp = '2026-12-28T08:46:25.205312-07:00'): ShotRecord {
  return {
    id: 'a',
    timestamp,
    workflow: { profile: { title: 'Filter3', steps: [] } } as unknown as ShotRecord['workflow'],
    annotations: filter3 ? { extras: { filter3 } } : null,
  };
}

describe('pastBrewFromShot', () => {
  it('reads the stop, Wet 3 rate and drained cup from the saved brew', () => {
    const b = pastBrewFromShot(
      shot({
        stopReason: 'weight',
        finalWeightG: 293.9,
        brewTimeS: 232.1,
        drainRateWet3: 2.16,
        waterOnly: false,
        cup: { status: 'lifted', weightG: 301.6, drainG: 7.7, afterS: 91.2 },
      }),
    );
    expect(b).toEqual({
      at: Date.parse('2026-12-28T08:46:25.205312-07:00'),
      stopReason: 'weight',
      finalWeightG: 293.9,
      brewTimeS: 232.1,
      gainRateGs: 2.16,
      cupWeightG: 301.6,
      cupStatus: 'lifted',
      waterOnly: false,
    });
  });

  it('caps the gain rate at the Wet 3 pump flow, since the cup cannot gain faster for long', () => {
    const b = pastBrewFromShot(shot({ stopReason: 'weight', finalWeightG: 294, brewTimeS: 240, drainRateWet3: 2.16, programmedFlowWet3: 1 }));
    expect(b?.gainRateGs).toBe(1);
    const slow = pastBrewFromShot(shot({ stopReason: 'weight', finalWeightG: 294, brewTimeS: 240, drainRateWet3: 0.8, programmedFlowWet3: 1 }));
    expect(slow?.gainRateGs).toBe(0.8);
  });

  it('keeps brews saved before the cup was recorded', () => {
    const b = pastBrewFromShot(shot({ stopReason: 'time', finalWeightG: 285, brewTimeS: 275 }));
    expect(b).toMatchObject({ cupWeightG: null, cupStatus: null, gainRateGs: null, waterOnly: false });
  });

  it('ignores shots the skin did not save', () => {
    expect(pastBrewFromShot(shot(null))).toBeNull();
  });
});

describe('typicalDrain', () => {
  it('is the median cup gain after the stop over the last five drained brews', () => {
    const brews = [6.8, 7.7, 9.9, 6.3, 7.2, 20].map((d, i) => brew({ at: 100 - i, cupWeightG: 294 + d }));
    expect(typicalDrain(brews)).toEqual({ drainG: 7.2, count: 5 });
  });

  it('uses the newest brews whatever order they arrive in', () => {
    const brews = [brew({ at: 1, cupWeightG: 309 }), ...[7, 7, 7, 7, 7].map((d, i) => brew({ at: 10 + i, cupWeightG: 294 + d }))];
    expect(typicalDrain(brews)?.drainG).toBe(7);
  });

  it('needs at least three drained brews', () => {
    expect(typicalDrain([brew(), brew()])).toBeNull();
  });

  it('skips water runs, brews not stopped by weight, unfinished cup watches and implausible readings', () => {
    const skipped = [
      brew({ waterOnly: true }),
      brew({ stopReason: 'time' }),
      brew({ stopReason: 'manual' }),
      brew({ cupStatus: 'settled' }),
      brew({ cupStatus: 'interrupted' }),
      brew({ cupStatus: 'disconnected' }),
      brew({ cupWeightG: null }),
      brew({ cupWeightG: 370.6 }),
      brew({ cupWeightG: 290 }),
    ];
    expect(typicalDrain([...skipped, brew(), brew()])).toBeNull();
    expect(typicalDrain([...skipped, brew(), brew(), brew({ cupStatus: 'timeout' })])).toEqual({ drainG: 7, count: 3 });
  });
});

describe('reachCheck', () => {
  const recent = [232, 247, 252, 257, 261].map((t, i) => brew({ at: 100 - i, brewTimeS: t, finalWeightG: 294, gainRateGs: 1.5 }));

  it('finds no short brews at the stop weight they were brewed at', () => {
    expect(reachCheck(recent, 295, 275)).toEqual({ short: 0, of: 5, warn: false });
  });

  it('projects each brew forward at its Wet 3 rate to the new stop weight', () => {
    expect(reachCheck(recent, 324, 275)).toEqual({ short: 2, of: 5, warn: true });
    expect(reachCheck(recent, 360, 275)).toEqual({ short: 5, of: 5, warn: true });
  });

  it('counts a brew that ended on time short of the stop weight', () => {
    const brews = [brew({ stopReason: 'time', brewTimeS: 275, finalWeightG: 285 }), brew(), brew()];
    expect(reachCheck(brews, 295, 275)).toEqual({ short: 1, of: 3, warn: false });
  });

  it('does not count a brew that passed the stop weight', () => {
    const brews = [brew({ stopReason: 'time', brewTimeS: 275.1, finalWeightG: 300 }), brew(), brew()];
    expect(reachCheck(brews, 295, 275)).toEqual({ short: 0, of: 3, warn: false });
  });

  it('warns only when at least two recent brews would end short', () => {
    const shortBrew = (at: number) => brew({ at, stopReason: 'time', brewTimeS: 275, finalWeightG: 285 });
    expect(reachCheck([shortBrew(5), brew(), brew(), brew(), brew()], 295, 275)).toEqual({ short: 1, of: 5, warn: false });
    expect(reachCheck([shortBrew(5), shortBrew(4), brew(), brew(), brew()], 295, 275)).toEqual({ short: 2, of: 5, warn: true });
  });

  it('needs at least three usable brews', () => {
    const unusable = [brew({ waterOnly: true }), brew({ gainRateGs: null }), brew({ stopReason: 'manual' }), brew({ brewTimeS: null })];
    expect(reachCheck([...unusable, brew(), brew()], 295, 275)).toBeNull();
  });

  it('has nothing to check without a stop weight or a time end', () => {
    expect(reachCheck(recent, 0, 275)).toBeNull();
    expect(reachCheck(recent, 295, 0)).toBeNull();
  });
});
