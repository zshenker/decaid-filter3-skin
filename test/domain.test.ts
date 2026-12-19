import { describe, expect, it } from 'vitest';
import workflowFixture from './fixtures/tablet-filter3-workflow.json';
import shotFixture from './fixtures/decaid-filter3-shot.json';
import type { ShotMeasurement, Workflow } from '../src/api/types';
import {
  isFilter3,
  phaseAt,
  phasesOf,
  programmedWaterMl,
  stopConditionMismatch,
  timeEndS,
  withStopWeight,
} from '../src/domain/profile';
import {
  classifyStop,
  computeMetrics,
  extractionYield,
  projectStop,
  smooth,
  tdsBand,
  timeToWeightS,
  weightAtS,
  type Sample,
} from '../src/domain/metrics';
import { adviceLabel, foldBean, grindAdvice, modelAdvice, signalAdvice } from '../src/domain/advice';
import { tdsFromFrame } from '../src/state/tds';
import {
  cleanCoffeeName,
  coffeeOptions,
  distinctCoffees,
  restoreAfterBrew,
  sameCoffee,
  startOneOff,
} from '../src/domain/coffee';
import {
  DEFAULT_RINSE,
  filter3StartTempC,
  isRinseWorkflow,
  restorePatch,
  rinseProfile,
  rinseTemperatureC,
  rinseWorkflowPatch,
  stepRinseAmount,
} from '../src/domain/rinse';

const workflow = workflowFixture as unknown as Workflow;
const measurements = shotFixture.measurements as unknown as ShotMeasurement[];

describe('profile', () => {
  it('reads the tablet Filter3 timeline', () => {
    const phases = phasesOf(workflow.profile);
    expect(phases.map((p) => p.name)).toEqual(['Prewet', 'Bloom', 'Wet 1a', 'Wet 1b', 'Wet 2', 'Wet 3', 'Drawdown']);
    expect(phases[5]).toMatchObject({ startS: 165, durationS: 100, temperatureC: 88, flowMlS: 1 });
    expect(timeEndS(workflow.profile)).toBe(275);
  });

  it('caps programmed water by each step volume limit', () => {
    expect(programmedWaterMl(workflow.profile)).toBeCloseTo(69 + 36 + 36 + 72 + 100, 5);
  });

  it('recognises Filter3 titles loosely', () => {
    expect(isFilter3({ title: 'Filter 3', steps: [] })).toBe(true);
    expect(isFilter3({ title: 'Filter 2.1', steps: [] })).toBe(false);
  });

  it('writes the stop weight to both the profile and the workflow context', () => {
    const patch = withStopWeight(workflow, 300);
    expect(patch.profile.target_weight).toBe(300);
    expect(patch.context?.targetYield).toBe(300);
    expect(patch.context?.targetDoseWeight).toBe(18);
  });

  it('flags a profile target weight that the context does not carry', () => {
    const mismatched: Workflow = { ...workflow, context: { targetYield: 36 } };
    expect(stopConditionMismatch(mismatched)).toEqual({ profileTargetWeight: 295, contextTargetYield: 36 });
    expect(stopConditionMismatch(workflow)).toBeNull();
  });

  it('maps a 0-based frame to a phase and clamps past the end', () => {
    const phases = phasesOf(workflow.profile);
    expect(phaseAt(phases, 0)?.name).toBe('Prewet');
    expect(phaseAt(phases, 9)?.name).toBe('Drawdown');
    expect(phaseAt(phases, null)).toBeNull();
  });
});

describe('metrics from the 2026-12-13 Decaid brew', () => {
  const metrics = computeMetrics(measurements, workflow.profile, 295, shotFixture.stopReason);

  it('records that the time end stopped the brew short of the weight', () => {
    expect(metrics.stopReason).toBe('time');
    expect(metrics.finalWeightG).toBeGreaterThan(280);
    expect(metrics.finalWeightG).toBeLessThan(295);
    expect(metrics.brewTimeS).toBeGreaterThan(270);
  });

  it('finds the late first drip', () => {
    expect(metrics.firstDripS).toBeGreaterThan(18);
    expect(metrics.firstDripS).toBeLessThan(25);
  });

  it('records cup weight at the end of each phase', () => {
    expect(Object.keys(metrics.phaseWeights)).toContain('Wet 3');
    expect(metrics.phaseWeights['Wet 3']).toBeGreaterThan(metrics.phaseWeights['Wet 2']);
  });

  it('measures the Wet 3 drain rate against the programmed flow', () => {
    expect(metrics.programmedFlowWet3).toBe(1);
    expect(metrics.drainRateWet3).toBeGreaterThan(1);
    expect(metrics.drainRateWet3).toBeLessThan(2);
  });

  it('keeps peak pressure in the filter range', () => {
    expect(metrics.peakPressureBar).toBeGreaterThan(1);
    expect(metrics.peakPressureBar).toBeLessThan(2.5);
  });
});

describe('stop classification and projection', () => {
  it('maps decision reasons', () => {
    expect(classifyStop('targetWeight', 296, 295, 240, 275)).toBe('weight');
    expect(classifyStop('appStop', 100, 295, 90, 275)).toBe('manual');
    expect(classifyStop('machineEnded', 285, 295, 281, 275)).toBe('time');
    expect(classifyStop(null, 296, 295, 240, 275)).toBe('weight');
    expect(classifyStop(null, 200, 295, 150, 275)).toBe('unknown');
  });

  it('counts a de1app stop a few grams early as a weight stop', () => {
    expect(classifyStop(null, 292.4, 295, 241, 275)).toBe('weight');
    expect(classifyStop('machineEnded', 292, 295, 272, 275)).toBe('time');
    expect(classifyStop(null, 290, 295, 241, 275)).toBe('unknown');
  });

  it('separates the causes that Decaid reports as machineEnded', () => {
    expect(classifyStop('machineEnded', 295, 295, 239, 275)).toBe('weight');
    expect(classifyStop('machineEnded', 150, 295, 120, 275)).toBe('manual');
  });

  it('projects when the weight target will trigger', () => {
    expect(projectStop(200, 200, 1.5, 295, 275)).toEqual({ weightEtaS: 263.3, timeEndS: 275, likely: 'weight' });
    expect(projectStop(200, 150, 1.2, 295, 275).likely).toBe('time');
    expect(projectStop(10, 0, 0, 295, 275).likely).toBeNull();
  });

  it('computes EY from TDS', () => {
    expect(extractionYield(1.45, 295, 19)).toBeCloseTo(22.51, 2);
    expect(extractionYield(0, 295, 19)).toBeNull();
  });

  it('smooths over a time window', () => {
    expect(smooth([1, 3, null, 5], [0, 1, 2, 3], 1)).toEqual([1, 2, 3, 5]);
  });
});

describe('brew signals', () => {
  const ramp: Sample[] = Array.from({ length: 101 }, (_, i) => ({
    t: i * 2,
    weight: i * 2 * 1.2,
    weightFlow: 1.2,
    flow: 1,
    targetFlow: 1,
    pressure: 1,
    frame: 3,
    mixTemp: 90,
    targetMixTemp: 90,
    groupTemp: 90,
    targetGroupTemp: 90,
  }));

  it('reads the weight at 100 s', () => {
    expect(weightAtS(ramp, 100)).toBeCloseTo(120, 5);
    expect(weightAtS(ramp, 500)).toBeNull();
  });

  it('finds or extrapolates the time to the stop weight', () => {
    expect(timeToWeightS(ramp, 180)).toBeCloseTo(150, 5);
    expect(timeToWeightS(ramp, 252)).toBeCloseTo(210, 5);
  });

  it('derives the TDS band from the EY band, dose and cup', () => {
    expect(tdsBand(22, 305)).toEqual([1.59, 1.66]);
    expect(tdsBand(0, 305)).toBeNull();
  });

  it('adds the signals to the brew metrics', () => {
    const metrics = computeMetrics(measurements, workflow.profile, 295, shotFixture.stopReason);
    expect(metrics.weightAt100S).toBeGreaterThan(40);
    expect(metrics.timeToStopWeightS).toBeGreaterThan(metrics.brewTimeS);
  });
});

describe('grind model', () => {
  const day = 86_400_000;

  it('moves a new bean towards its first EY reading', () => {
    const state = foldBean([{ at: 0, grind: 6.5, ey: 21 }])!;
    expect(state.g0).toBe(6.5);
    expect(state.m).toBeCloseTo(22 + (1 / 1.81) * (21 - 22), 3);
    expect(state.v).toBeCloseTo(1 * (1 - 1 / 1.81), 3);
  });

  it('suggests half a step finer after a low first reading', () => {
    const advice = modelAdvice(foldBean([{ at: 0, grind: 6.5, ey: 21 }])!, 6.5, 0);
    expect(advice).toMatchObject({ direction: 'finer', steps: 5, confidence: 'medium', source: 'model' });
    expect(adviceLabel(advice)).toBe('Next: 0.5 finer');
  });

  it('keeps the grind inside the band', () => {
    const advice = modelAdvice(foldBean([{ at: 0, grind: 6.5, ey: 22.4 }])!, 6.5, 0);
    expect(advice.direction).toBe('keep');
    expect(adviceLabel(advice)).toBe('Next: same grind');
  });

  it('credits a grind change that was already made', () => {
    const state = foldBean([
      { at: 0, grind: 6.5, ey: 21 },
      { at: day, grind: 6.5, ey: 21.1 },
    ])!;
    expect(modelAdvice(state, 6.5, day).direction).toBe('finer');
    expect(modelAdvice(state, 4.5, day).direction).toBe('keep');
  });

  it('is confident after repeated high readings', () => {
    const points = [0, 1, 2, 3].map((i) => ({ at: i * day, grind: 3, ey: 24.2 }));
    expect(modelAdvice(foldBean(points)!, 3, 3 * day)).toMatchObject({ direction: 'coarser', confidence: 'high' });
  });

  it('falls back to brew signals with low confidence', () => {
    const advice = signalAdvice({ weightAt100S: 55, timeToStopWeightS: 240 });
    expect(advice).toMatchObject({ direction: 'coarser', confidence: 'low', source: 'brew' });
    expect(adviceLabel(advice)).toBe('Next: try coarser');
    expect(signalAdvice({ timeToStopWeightS: 200 }).direction).toBe('finer');
    expect(signalAdvice({ slurry: 'ok', weightAt100S: 80, timeToStopWeightS: 240 }).direction).toBe('keep');
  });

  it('uses the model whenever the bean has an EY', () => {
    expect(grindAdvice({ points: [{ at: 0, grind: 6, ey: 24.5 }], grind: 6, now: 0, signals: { slurry: 'low' } }).source).toBe(
      'model',
    );
    expect(grindAdvice({ points: [], grind: 6, now: 0, signals: { slurry: 'low' } }).direction).toBe('finer');
  });
});

describe('rinse', () => {
  it('builds a cleaning profile that stops at the rinse amount', () => {
    const profile = rinseProfile(DEFAULT_RINSE);
    expect(profile.beverage_type).toBe('cleaning');
    expect(profile.steps).toHaveLength(1);
    expect(profile.steps[0]).toMatchObject({ flow: 4, temperature: 92, volume: 60 });
    expect(Number(profile.steps[0].seconds)).toBeGreaterThanOrEqual(30);
  });

  it('steps the rinse amount in 10 g within 20–200 g', () => {
    expect(stepRinseAmount(50, 1)).toBe(60);
    expect(stepRinseAmount(50, -1)).toBe(40);
    expect(stepRinseAmount(20, -1)).toBe(20);
    expect(stepRinseAmount(200, 1)).toBe(200);
    expect(stepRinseAmount(55, 1)).toBe(65);
  });

  it('changes an armed rinse to a new amount at the same temperature', () => {
    const armed = { ...workflow, ...rinseWorkflowPatch(workflow, DEFAULT_RINSE) };
    const patch = rinseWorkflowPatch(armed, { ...DEFAULT_RINSE, amountG: 70 });
    expect(patch.context).toMatchObject({ targetYield: 70, targetWaterVolume: 70, targetDoseWeight: 18 });
    expect(patch.profile.steps[0]).toMatchObject({ temperature: 94, volume: 84 });
  });

  it("rinses at Filter3's starting temperature unless a temperature is set", () => {
    expect(filter3StartTempC(workflow.profile)).toBe(94);
    expect(rinseWorkflowPatch(workflow, DEFAULT_RINSE).profile.steps[0].temperature).toBe(94);
    const set = { ...DEFAULT_RINSE, matchFilter3Temp: false, temperatureC: 85 };
    expect(rinseWorkflowPatch(workflow, set).profile.steps[0].temperature).toBe(85);
    const cold = { ...workflow.profile, steps: [{ ...workflow.profile.steps[0], temperature: 0 }] };
    expect(rinseTemperatureC(DEFAULT_RINSE, cold)).toBe(92);
    expect(rinseTemperatureC(DEFAULT_RINSE, undefined)).toBe(92);
  });

  it('sets weight and volume targets and restores the saved workflow exactly', () => {
    const patch = rinseWorkflowPatch(workflow, DEFAULT_RINSE);
    expect(patch.context).toMatchObject({ targetYield: 50, targetWaterVolume: 50, targetDoseWeight: 18 });
    expect(isRinseWorkflow({ ...workflow, ...patch })).toBe(true);

    const restored = restorePatch(workflow);
    expect(restored.profile).toBe(workflow.profile);
    expect(restored.context).toMatchObject({ targetYield: 295, targetWaterVolume: null });
  });
});

import { DEFAULT_FULL_MM, levelToMl, waterStatus } from '../src/domain/water';

describe('water level', () => {
  it('converts the tank sensor reading with the de1app table and offset', () => {
    expect(levelToMl(0)).toBe(124);
    expect(levelToMl(31.07)).toBe(985);
    expect(levelToMl(DEFAULT_FULL_MM)).toBe(1986);
    expect(levelToMl(500)).toBe(1986);
  });

  it('reports usable water above the refill threshold in brews', () => {
    const status = waterStatus(31.07, 15, DEFAULT_FULL_MM, 330);
    expect(status.usableMl).toBe(985 - 537);
    expect(status.brewsLeft).toBe(1);
    expect(status.severity).toBe('ok');
    expect(waterStatus(18, 15, DEFAULT_FULL_MM, 330).severity).toBe('low');
    expect(waterStatus(14, 15, DEFAULT_FULL_MM, 330)).toMatchObject({ severity: 'empty', percent: 0 });
  });
});

describe('refractometer frames', () => {
  it('takes TDS only from reading frames', () => {
    expect(tdsFromFrame({ timestamp: 't', tds: 1.452, temperatureC: 24 })).toBe(1.45);
    expect(tdsFromFrame({ timestamp: 't', status: 1, measuring: true })).toBeNull();
    expect(tdsFromFrame({ timestamp: 't', error: 'No sample' })).toBeNull();
    expect(tdsFromFrame({ tds: 0 })).toBeNull();
    expect(tdsFromFrame(null)).toBeNull();
  });
});

describe('coffee names', () => {
  it('ignores case and spacing when comparing', () => {
    expect(cleanCoffeeName('  Hill   Farm (Natural Lot) ')).toBe('Hill Farm (Natural Lot)');
    expect(sameCoffee('hill farm (natural lot)', 'Hill Farm  (Natural Lot)')).toBe(true);
    expect(sameCoffee('Hill Farm', 'Hill Farm (Natural Lot)')).toBe(false);
    expect(sameCoffee('', '')).toBe(true);
  });

  it('offers only the current coffee and the open bags when Beanconqueror lists some', () => {
    const history = ['Old', 'Open', 'Typed elsewhere'];
    expect(coffeeOptions('Old', history, ['New bag', 'open'], ['Typed'], ['Old'])).toEqual(['Old', 'New bag', 'open']);
    expect(coffeeOptions('', history, ['New bag', 'Open'], ['Typed'])).toEqual(['New bag', 'Open']);
  });

  it('offers the current coffee, recent ones, then typed ones without Beanconqueror bags', () => {
    const history = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7'];
    expect(coffeeOptions('Now', history, [], ['Typed'])).toEqual(['Now', 'H1', 'H2', 'H3', 'H4', 'H5', 'Typed', 'H6', 'H7']);
  });

  it('leaves out archived coffees from history, unless one is chosen', () => {
    const history = ['Old', 'Kept', 'Older'];
    expect(coffeeOptions('old', history, [], ['older'], ['OLD', 'Older'])).toEqual(['old', 'Kept']);
    expect(coffeeOptions('', history, [], [], ['Old', 'Older'])).toEqual(['Kept']);
  });

  it('remembers what to go back to after a frozen bean brewed once', () => {
    const regular = { coffeeName: 'Open bag', doseG: 22.5, grindSetting: '1.5' };
    const first = startOneOff(undefined, regular, ' Frozen  lot ');
    expect(first).toEqual({ coffeeName: 'Frozen lot', restore: regular });
    const changed = startOneOff(first, { coffeeName: 'Frozen lot', doseG: 18, grindSetting: '1.2' }, 'Other frozen');
    expect(changed).toEqual({ coffeeName: 'Other frozen', restore: regular });
  });

  it('goes back only after a brew of the frozen bean', () => {
    const pending = { coffeeName: 'Frozen lot', restore: { coffeeName: 'Open bag', doseG: 22.5, grindSetting: '1.5' } };
    expect(restoreAfterBrew(pending, 'frozen LOT')).toEqual(pending.restore);
    expect(restoreAfterBrew(pending, 'Open bag')).toBeNull();
    expect(restoreAfterBrew(undefined, 'Frozen lot')).toBeNull();
  });

  it('lists recent coffees once each, newest first', () => {
    expect(distinctCoffees(['B', 'a', '', null, 'A ', 'c', 'b', 'd'], 3)).toEqual(['B', 'a', 'c']);
  });
});

import { pickGrind, temperatureReading } from '../src/domain/machine';
import type { MachineSnapshot } from '../src/api/types';

describe('pickGrind', () => {
  it('uses the first positive setting', () => {
    expect(pickGrind([undefined, '2.4', '1.9'], 2)).toBe('2.4');
  });

  it('skips zero and blank settings and falls back to the default', () => {
    expect(pickGrind(['0.0', '', null, 'abc'], 2)).toBe('2.0');
  });
});

describe('temperatureReading', () => {
  const snap = (state: string, extra: Partial<MachineSnapshot> = {}): MachineSnapshot => ({
    timestamp: '',
    state: { state, substate: '' },
    flow: 0,
    pressure: 0,
    targetFlow: 0,
    targetPressure: 0,
    mixTemperature: 86.9,
    groupTemperature: 93.5,
    targetMixTemperature: 20,
    targetGroupTemperature: 94,
    profileFrame: 0,
    steamTemperature: 0,
    ...extra,
  });

  it('shows the group against its target while idle', () => {
    expect(temperatureReading(snap('idle'))).toEqual({ label: 'Group', now: 93.5, target: 94 });
  });

  it("shows the group against the profile step's temperature while brewing", () => {
    expect(temperatureReading(snap('espresso', { targetGroupTemperature: 92, targetMixTemperature: 84.9 }))).toEqual({
      label: 'Group',
      now: 93.5,
      target: 92,
    });
  });

  it('drops a target below 40 degrees', () => {
    expect(temperatureReading(snap('sleeping', { targetGroupTemperature: 0 }))).toEqual({
      label: 'Group',
      now: 93.5,
      target: null,
    });
  });
});

import { tankLabel } from '../src/domain/water';

describe('tankLabel', () => {
  it('says how many brews are left, or that the tank needs filling', () => {
    expect(tankLabel(waterStatus(31.07, 15, DEFAULT_FULL_MM, 330))).toMatch(/· 1 brew left$/);
    expect(tankLabel(waterStatus(18, 15, DEFAULT_FULL_MM, 330))).toMatch(/· Too low for a brew$/);
    expect(tankLabel(waterStatus(14, 15, DEFAULT_FULL_MM, 330))).toBe('Tank 0% · Refill');
    expect(tankLabel(waterStatus(60, 15, DEFAULT_FULL_MM, 330))).toMatch(/^Tank \d+%$/);
  });
});

import { RINSE_ARM_MS, rinseRecovery } from '../src/domain/rinse';

describe('rinseRecovery', () => {
  const now = 1_000_000_000;

  it('leaves a running shot alone', () => {
    expect(rinseRecovery({ brewing: true, workflowIsRinse: true, armedAt: now, now })).toBe('none');
  });

  it('adopts a rinse another screen armed moments ago', () => {
    expect(rinseRecovery({ brewing: false, workflowIsRinse: true, armedAt: now - 6_000, now })).toBe('adopt');
  });

  it('restores Filter3 when the armed rinse has gone stale or has no record', () => {
    expect(rinseRecovery({ brewing: false, workflowIsRinse: true, armedAt: now - RINSE_ARM_MS - 1, now })).toBe('restore');
    expect(rinseRecovery({ brewing: false, workflowIsRinse: true, armedAt: null, now })).toBe('restore');
  });

  it('forgets a stale record without touching a workflow that is not the rinse', () => {
    expect(rinseRecovery({ brewing: false, workflowIsRinse: false, armedAt: now - RINSE_ARM_MS - 1, now })).toBe('forget');
    expect(rinseRecovery({ brewing: false, workflowIsRinse: false, armedAt: null, now })).toBe('none');
  });

  it('leaves a fresh record alone while another screen is still loading the rinse', () => {
    expect(rinseRecovery({ brewing: false, workflowIsRinse: false, armedAt: now - 100, now })).toBe('none');
  });
});

describe('rinseProfile', () => {
  it('is a cleaning profile so Decaid does not save or upload it', () => {
    expect(rinseProfile(DEFAULT_RINSE).beverage_type).toBe('cleaning');
  });
});

import { axisMax, chartSeries, lastValue, tempRange } from '../src/domain/chart';

describe('chart series', () => {
  const sample = (t: number, extra: Partial<Sample> = {}): Sample => ({
    t,
    weight: t,
    weightFlow: 1,
    flow: 4.6,
    targetFlow: 4.7,
    pressure: 1.5,
    frame: 0,
    mixTemp: 92,
    targetMixTemp: 94,
    groupTemp: 93,
    targetGroupTemp: 94,
    ...extra,
  });

  it('drops placeholder temperature targets and negative set flows', () => {
    const s = chartSeries([sample(0, { targetGroupTemp: 29.4, targetFlow: -1 }), sample(1)]);
    expect(s.setTemp).toEqual([null, 94]);
    expect(s.setFlow).toEqual([null, 4.7]);
  });

  it('plots the group against the profile temperature, with the water alongside', () => {
    const s = chartSeries([sample(0, { groupTemp: 92.6, targetGroupTemp: 92, mixTemp: 93.4, targetMixTemp: 84.9 })]);
    expect(s.temp).toEqual([92.6]);
    expect(s.setTemp).toEqual([92]);
    expect(s.water).toEqual([93.4]);
  });

  it('keeps the whole set flow on the axis', () => {
    expect(axisMax([4.6, 4.7, null], 3, 1)).toBe(5);
    expect(axisMax([0.4], 3, 1)).toBe(3);
  });

  it('frames the temperature around the data in 5 degree steps', () => {
    expect(tempRange([94, 88, null], [94, 88])).toEqual([85, 95]);
    expect(tempRange([], [])).toEqual([85, 95]);
  });

  it('reads the latest value', () => {
    expect(lastValue([1, 2, null])).toBe(2);
    expect(lastValue([])).toBeNull();
  });
});

import { waterNeed } from '../src/domain/water';

describe('waterNeed', () => {
  it('blocks a brew the tank cannot finish, and says by how much', () => {
    const status = waterStatus(22.6, 15, DEFAULT_FULL_MM, 313);
    expect(status.usableMl).toBe(195);
    expect(waterNeed(status, 313, 50)).toEqual({ canBrew: false, canRinse: true, shortMl: 118 });
    expect(tankLabel(status)).toBe('Tank 15% · Too low for a brew');
  });

  it('allows a brew when the usable water covers it', () => {
    expect(waterNeed(waterStatus(40, 15, DEFAULT_FULL_MM, 313), 313, 50)).toMatchObject({ canBrew: true, shortMl: 0 });
  });

  it('allows everything when the level is unknown', () => {
    expect(waterNeed(null, 313, 50)).toEqual({ canBrew: true, canRinse: true, shortMl: 0 });
  });
});

import { isHeating } from '../src/domain/machine';
import { nextCountdown, warmupEstimateS } from '../src/domain/warmup';

describe('isHeating', () => {
  const snap = (state: string, substate: string) =>
    ({
      timestamp: '',
      state: { state, substate },
      flow: 0,
      pressure: 0,
      targetFlow: 0,
      targetPressure: 0,
      mixTemperature: 80,
      groupTemperature: 70,
      targetMixTemperature: 20,
      targetGroupTemperature: 94,
      profileFrame: 0,
      steamTemperature: 0,
    }) as MachineSnapshot;

  it('follows the DE1, which reports warm-up as idle while preparing', () => {
    expect(isHeating(snap('idle', 'preparingForShot'))).toBe(true);
    expect(isHeating(snap('heating', 'idle'))).toBe(true);
  });

  it('trusts the machine once it says idle, even with the group below target', () => {
    expect(isHeating(snap('idle', 'idle'))).toBe(false);
  });
});

describe('warmupEstimateS', () => {
  const at = (s: number, c: number) => ({ t: s * 1000, c });

  it('waits for a clear rise before estimating', () => {
    expect(warmupEstimateS([at(0, 19.3), at(5, 20)], 94)).toBeNull();
    expect(warmupEstimateS([at(0, 50), at(12, 50.2)], 94)).toBeNull();
  });

  it('aims at the DE1 ready point, 10 degrees below the group target (issue 1396 recording)', () => {
    const points = [at(110, 73.4), at(116, 75.2), at(122, 77.0)];
    expect(warmupEstimateS(points, 94)).toBe(23);
  });

  it('says ready is imminent once past the ready point', () => {
    expect(warmupEstimateS([at(0, 83), at(12, 84.5)], 94)).toBe(0);
  });

  it('allows for the group heating more slowly above 63 degrees', () => {
    expect(warmupEstimateS([at(0, 40), at(12, 48)], 94)).toBe(91);
    expect(warmupEstimateS([at(0, 62), at(12, 64)], 94)).toBe(67);
  });

  it('gives a sensible first number as soon as the group starts warming', () => {
    expect(warmupEstimateS([at(0, 42.2), at(10.4, 42.8)], 94)).toBe(99);
  });
});

describe('nextCountdown', () => {
  it('keeps counting down while new estimates roughly agree', () => {
    expect(nextCountdown(60_000, 52, 10_000)).toBe(60_000);
  });

  it('jumps when an estimate disagrees by more than 8 s', () => {
    expect(nextCountdown(60_000, 20, 10_000)).toBe(30_000);
  });

  it('starts and clears with the estimate', () => {
    expect(nextCountdown(null, 30, 1_000)).toBe(31_000);
    expect(nextCountdown(60_000, null, 1_000)).toBeNull();
  });
});

import { isValidGrind } from '../src/domain/machine';
import { addSample, finishRecord, keepRecord, MIX_NEAR_TARGET_C, startRecord } from '../src/domain/warmup';

describe('isValidGrind', () => {
  it('accepts positive settings only', () => {
    expect(isValidGrind('2.0')).toBe(true);
    expect(isValidGrind('0.0')).toBe(false);
    expect(isValidGrind(null)).toBe(false);
    expect(isValidGrind('')).toBe(false);
  });
});

describe('almost ready cue', () => {
  it('reports ready as imminent once the mix water nears the group target', () => {
    const points = [
      { t: 0, c: 77 },
      { t: 12_000, c: 80.6 },
    ];
    expect(warmupEstimateS(points, 94)).toBe(11);
    expect(warmupEstimateS(points, 94, 94 - MIX_NEAR_TARGET_C)).toBe(0);
    expect(warmupEstimateS(points, 94, 80)).toBe(11);
  });
});

describe('warm-up recording', () => {
  const snap = (group: number, mix: number, substate = 'preparingForShot') =>
    ({
      timestamp: '',
      state: { state: 'idle', substate },
      flow: 0,
      pressure: 0,
      targetFlow: 0,
      targetPressure: 0,
      mixTemperature: mix,
      groupTemperature: group,
      targetMixTemperature: 30,
      targetGroupTemperature: 94,
      profileFrame: 0,
      steamTemperature: 0,
    }) as MachineSnapshot;

  it('samples about once a second with the estimate shown at the time', () => {
    let r = startRecord(snap(19.3, 19), 'sleeping', 1_000);
    r = addSample(r, snap(19.5, 19.1), 1_400, null);
    r = addSample(r, snap(20.1, 19.4), 2_100, 120);
    expect(r.prevState).toBe('sleeping');
    expect(r.targetC).toBe(94);
    expect(r.samples).toEqual([
      [0, 19.3, 19, null],
      [1.1, 20.1, 19.4, 120],
    ]);
  });

  it('records where the machine reported ready', () => {
    const r = finishRecord(startRecord(snap(80, 79), 'idle', 0), snap(83.7, 92.5, 'idle'), 144_000);
    expect(r).toMatchObject({ readyS: 144, readyGroupC: 83.7, readyMixC: 92.5 });
  });

  it('keeps the newest records, skips duplicates from a second screen and very short warm-ups', () => {
    const base = finishRecord(startRecord(snap(80, 79), 'idle', 0), snap(84, 92, 'idle'), 60_000);
    const other = { ...base, startedAt: new Date(30_000).toISOString() };
    expect(keepRecord([base], other, 20)).toEqual([base]);
    const later = { ...base, startedAt: new Date(600_000).toISOString() };
    expect(keepRecord([base], later, 1)).toEqual([later]);
    const blip = finishRecord(startRecord(snap(80, 79), 'idle', 0), snap(84, 92, 'idle'), 3_000);
    expect(keepRecord([], blip, 20)).toEqual([]);
  });
});

import { brightnessToRemember, displayStep, isEmbeddedUserAgent, SAVER_BRIGHTNESS } from '../src/domain/display';

describe('display', () => {
  it('detects the Android WebView Decaid runs skins in', () => {
    expect(isEmbeddedUserAgent('Mozilla/5.0 (Linux; Android 12; T50 Build/SP1A; wv) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36')).toBe(true);
    expect(isEmbeddedUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36')).toBe(false);
    expect(isEmbeddedUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15')).toBe(false);
  });

  it('dims when the machine is confirmed asleep and restores when it wakes', () => {
    expect(displayStep(null, 'asleep')).toBe('dim');
    expect(displayStep('ready', 'asleep')).toBe('dim');
    expect(displayStep('asleep', 'heating')).toBe('restore');
    expect(displayStep(null, 'ready')).toBe('restore');
    expect(displayStep('ready', 'brewing')).toBe('none');
    expect(displayStep('asleep', 'asleep')).toBe('none');
  });

  it('ignores connection drops either way', () => {
    expect(displayStep('asleep', 'offline')).toBe('none');
    expect(displayStep('offline', 'ready')).toBe('none');
  });

  it('remembers only a real brightness, never the saver level', () => {
    expect(brightnessToRemember(75)).toBe(75);
    expect(brightnessToRemember(SAVER_BRIGHTNESS)).toBeNull();
    expect(brightnessToRemember(undefined)).toBeNull();
  });
});

import { smoothLevel } from '../src/domain/water';

describe('smoothLevel', () => {
  it('takes the median of the last 30 s so sensor noise does not move the tank reading', () => {
    const readings = [40.5, 45.2, 42.4, 41.2, 44.0, 42.8, 43.1].map((mm, i) => ({ t: 100_000 + i * 1000, mm }));
    expect(smoothLevel(readings, 106_000)).toBe(42.8);
  });

  it('drops readings older than the window, so a refill shows within half a minute', () => {
    const readings = [
      ...[20, 20.4, 19.8].map((mm, i) => ({ t: i * 1000, mm })),
      ...[42, 43, 42.5].map((mm, i) => ({ t: 40_000 + i * 1000, mm })),
    ];
    expect(smoothLevel(readings, 42_000)).toBe(42.5);
  });

  it('has no level without readings', () => {
    expect(smoothLevel([], 0)).toBeNull();
  });
});

import { dispensedMl, isWaterOnly } from '../src/domain/metrics';

describe('dispensedMl', () => {
  it('adds up machine flow over time', () => {
    const at = (t: number, flow: number): Sample => ({
      t,
      flow,
      weight: null,
      weightFlow: null,
      targetFlow: 4,
      pressure: 0,
      frame: 0,
      mixTemp: 92,
      targetMixTemp: 92,
      groupTemp: 92,
      targetGroupTemp: 92,
    });
    expect(dispensedMl([at(0, 0), at(1, 4), at(2, 4), at(3, 4)])).toBeCloseTo(12, 5);
    expect(dispensedMl([])).toBe(0);
  });
});

describe('water-only runs', () => {
  const prewet = (cupShare: number, flow = 4.6, seconds = 15): Sample[] =>
    Array.from({ length: seconds * 2 + 1 }, (_, i) => {
      const t = i / 2;
      return {
        t,
        weight: flow * t * cupShare,
        weightFlow: flow * cupShare,
        flow,
        targetFlow: flow,
        pressure: 0.5,
        frame: 0,
        mixTemp: 94,
        targetMixTemp: 94,
        groupTemp: 94,
        targetGroupTemp: 94,
      };
    });

  it('recognises a run whose cup catches the prewet water straight away', () => {
    expect(isWaterOnly(prewet(1.04))).toBe(true);
  });

  it('treats a brew whose bed holds the prewet water as coffee', () => {
    expect(isWaterOnly(prewet(0.11))).toBe(false);
    expect(isWaterOnly(prewet(0.01))).toBe(false);
  });

  it('needs a weighed prewet of real volume to decide', () => {
    expect(isWaterOnly(prewet(1, 0.5, 15))).toBe(false);
    expect(isWaterOnly(prewet(1).map((x) => ({ ...x, weight: null })))).toBe(false);
    expect(isWaterOnly([])).toBe(false);
  });

  it('marks the recorded tablet brew as coffee', () => {
    expect(computeMetrics(measurements, workflow.profile, 295, shotFixture.stopReason).waterOnly).toBe(false);
  });
});
