import { describe, expect, it } from 'vitest';
import type { DeviceInfo } from '../src/domain/devices';
import {
  daysText,
  durationText,
  powerModeChoices,
  primaryScale,
  scheduleLine,
  skinChoices,
  sortSchedules,
  supportsDisplayOff,
  validTime,
  type WakeSchedule,
} from '../src/domain/decaidSettings';
import { pluginRows } from '../src/domain/plugins';

const device = (id: string, name: string, extra: Partial<DeviceInfo> = {}): DeviceInfo => ({
  id,
  name,
  type: 'scale',
  state: 'connected',
  available: true,
  ...extra,
});

describe('scale power mode', () => {
  it('knows which scales can turn their display off', () => {
    expect(supportsDisplayOff('Decent Scale')).toBe(true);
    expect(supportsDisplayOff('Skale II')).toBe(true);
    expect(supportsDisplayOff('ACAIAL-C1EF295')).toBe(false);
    expect(supportsDisplayOff(null)).toBe(false);
  });

  it('picks the main connected scale, not a helper or one out of range', () => {
    expect(
      primaryScale([
        device('h', 'Helper', { connectionRole: 'auxiliary' }),
        device('a', 'Away', { available: false }),
        device('m', 'DE1', { type: 'machine' }),
        device('p', 'Main', { connectionRole: 'primary' }),
      ])?.id,
    ).toBe('p');
    expect(primaryScale([device('d', 'D', { state: 'disconnected' })])).toBeNull();
  });

  it('hides display off for a scale without it and shows a saved display off as disconnect', () => {
    expect(powerModeChoices(device('a', 'ACAIAL-1'), 'displayOff')).toEqual({
      options: ['disabled', 'disconnect'],
      value: 'disconnect',
    });
    expect(powerModeChoices(device('d', 'Decent Scale'), 'displayOff')).toEqual({
      options: ['disabled', 'displayOff', 'disconnect'],
      value: 'displayOff',
    });
  });

  it('offers every mode with no scale connected and treats an unset mode as stay on', () => {
    expect(powerModeChoices(null, null)).toEqual({ options: ['disabled', 'displayOff', 'disconnect'], value: 'disabled' });
  });
});

describe('wake schedules', () => {
  const schedule = (id: string, time: string, extra: Partial<WakeSchedule> = {}): WakeSchedule => ({
    id,
    time,
    daysOfWeek: [],
    enabled: true,
    ...extra,
  });

  it('describes the days', () => {
    expect(daysText([])).toBe('Every day');
    expect(daysText([1, 2, 3, 4, 5, 6, 7])).toBe('Every day');
    expect(daysText([5, 4, 3, 2, 1])).toBe('Weekdays');
    expect(daysText([7, 6])).toBe('Weekends');
    expect(daysText([1, 3, 5, 5])).toBe('Mon, Wed, Fri');
  });

  it('describes how long the machine stays awake', () => {
    expect(durationText(40)).toBe('40 min');
    expect(durationText(60)).toBe('1 h');
    expect(durationText(90)).toBe('1 h 30 min');
    expect(scheduleLine(schedule('a', '07:30', { keepAwakeFor: 40 }))).toBe('Every day · stays awake 40 min');
    expect(scheduleLine(schedule('a', '07:30', { daysOfWeek: [6, 7], keepAwakeFor: null }))).toBe('Weekends');
  });

  it('orders schedules by time of day', () => {
    expect(sortSchedules([schedule('b', '07:30'), schedule('a', '01:00')]).map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('accepts only real times, padded to HH:MM', () => {
    expect(validTime('7:05')).toBe('07:05');
    expect(validTime('07:30:00')).toBe('07:30');
    expect(validTime('24:00')).toBeNull();
    expect(validTime('07:60')).toBeNull();
    expect(validTime('')).toBeNull();
  });
});

describe('plugin rows', () => {
  it('keeps the version and names a plugin by its id when it has no name', () => {
    expect(pluginRows([{ id: 'b', name: '', version: '1.0', loaded: false }])).toEqual([
      { id: 'b', name: 'b', version: '1.0', loaded: false, hasPage: false },
    ]);
  });
});

describe('skin choices', () => {
  it('lists the other installed skins by name', () => {
    expect(
      skinChoices(
        [
          { id: 'streamline.js', name: 'Streamline.js' },
          { id: 'filter3', name: 'Filter3' },
          { id: 'beanie', name: 'Beanie' },
          { id: 'x', name: '' },
        ],
        'filter3',
      ),
    ).toEqual([
      { id: 'beanie', name: 'Beanie' },
      { id: 'streamline.js', name: 'Streamline.js' },
      { id: 'x', name: 'x' },
    ]);
  });
});
