import { describe, expect, it } from 'vitest';
import { connectProblem, machineRow, scaleRows, type DeviceInfo } from '../src/domain/devices';
import {
  calibrationChip,
  CALIBRATION_PLUGIN,
  frameMessage,
  pluginPageUrl,
  pluginRows,
  type PluginInfo,
} from '../src/domain/plugins';

const scale = (id: string, name: string, state: string, extra: Partial<DeviceInfo> = {}): DeviceInfo => ({
  id,
  name,
  type: 'scale',
  state,
  available: true,
  ...extra,
});

describe('scale list', () => {
  it('lists connected, then preferred, then nearby, then remembered scales', () => {
    const rows = scaleRows(
      [
        scale('r', 'Remembered', 'disconnected', { available: false }),
        scale('b', 'Beta', 'discovered'),
        scale('m', 'DE1', 'connected', { type: 'machine' }),
        scale('a', 'Alpha', 'discovered'),
        scale('p', 'Preferred', 'discovered'),
        scale('c', 'Connected', 'connected', { connectionRole: 'primary' }),
      ],
      'p',
    );
    expect(rows.map((r) => [r.id, r.status, r.preferred])).toEqual([
      ['c', 'connected', false],
      ['p', 'nearby', true],
      ['a', 'nearby', false],
      ['b', 'nearby', false],
      ['r', 'remembered', false],
    ]);
  });

  it('offers the actions each state allows', () => {
    const [connected, connecting, nearby, away] = scaleRows(
      [
        scale('c', 'C', 'connected'),
        scale('g', 'G', 'connecting'),
        scale('n', 'N', 'disconnected'),
        scale('a', 'A', 'disconnected', { available: false }),
      ],
      null,
    );
    expect(connected).toMatchObject({ status: 'connected', canConnect: false, canDisconnect: true, canForget: false });
    expect(connecting).toMatchObject({ status: 'connecting', canConnect: false, canDisconnect: false, canForget: false });
    expect(nearby).toMatchObject({ status: 'nearby', canConnect: true, canDisconnect: false, canForget: true });
    expect(away).toMatchObject({ status: 'remembered', canConnect: false, canDisconnect: false, canForget: true });
  });

  it('marks a helper scale connected alongside the main one', () => {
    const [row] = scaleRows([scale('x', 'X', 'connected', { connectionRole: 'auxiliary' })], null);
    expect(row.auxiliary).toBe(true);
  });

  it('explains a connection that did not happen', () => {
    expect(connectProblem({ outcome: 'connected' })).toBeNull();
    expect(connectProblem({ outcome: 'alreadyConnected' })).toBeNull();
    expect(connectProblem({ outcome: 'timedOut' })).toMatch(/timed out/i);
    expect(connectProblem({ outcome: 'conflict' })).toMatch(/already/i);
    expect(connectProblem({ outcome: 'failed', connectionError: { message: 'Bluetooth is off' } })).toBe('Bluetooth is off');
    expect(connectProblem({ outcome: 'failed' })).toMatch(/couldn't connect/i);
  });

  it('describes the machine connection', () => {
    expect(machineRow([scale('m', 'DE1', 'connected', { type: 'machine' })])).toEqual({ name: 'DE1', status: 'connected' });
    expect(machineRow([scale('m', 'DE1', 'disconnected', { type: 'machine', available: false })])).toEqual({
      name: 'DE1',
      status: 'remembered',
    });
    expect(machineRow([])).toBeNull();
  });
});

const plugin = (id: string, name: string, endpoints: string[], loaded = true): PluginInfo => ({
  id,
  name,
  loaded,
  api: endpoints.map((e) => ({ id: e, type: 'http' })),
});

describe('plugin pages', () => {
  it('lists every plugin, flow calibration first, and which can open a page', () => {
    const rows = pluginRows([
      plugin('z.reaplugin', 'Zeta', ['ui']),
      plugin('x.reaplugin', 'No page', ['status']),
      plugin('off.reaplugin', 'Stopped', ['ui'], false),
      plugin('a.reaplugin', 'alpha', ['ui']),
      plugin(CALIBRATION_PLUGIN, 'Auto Flow Calibration', ['status', 'ui']),
    ]);
    expect(rows.map((r) => [r.name, r.loaded, r.hasPage])).toEqual([
      ['Auto Flow Calibration', true, true],
      ['alpha', true, true],
      ['No page', true, false],
      ['Stopped', false, true],
      ['Zeta', true, true],
    ]);
  });

  it('opens a plugin page embedded, in the skin theme', () => {
    expect(pluginPageUrl('http://192.168.1.20:8080', 'auto-flow-cal.reaplugin', 'dark', 'calibration')).toBe(
      'http://192.168.1.20:8080/api/v1/plugins/auto-flow-cal.reaplugin/ui?embed=1&theme=dark&view=calibration',
    );
    expect(pluginPageUrl('http://h:8080', 'a b', 'light')).toBe('http://h:8080/api/v1/plugins/a%20b/ui?embed=1&theme=light');
  });

  it('reads the calibration status line', () => {
    const doc = {
      version: 1,
      surfaces: [
        {
          id: 'flow-calibration',
          kind: 'tile-line',
          text: 'M×0.920',
          title: 'Flow calibration. Tap for details.',
          active: false,
          action: { type: 'open', view: 'calibration', presentation: 'overlay', fit: true, closeOnShot: true },
        },
      ],
    };
    expect(calibrationChip(doc)).toEqual({
      text: 'M×0.920',
      title: 'Flow calibration. Tap for details.',
      view: 'calibration',
      closeOnShot: true,
      fit: true,
    });
    expect(calibrationChip({ version: 2, surfaces: doc.surfaces })).toBeNull();
    expect(calibrationChip({ version: 1, surfaces: [{ kind: 'tile-line', text: 42 }] })).toBeNull();
    expect(calibrationChip(null)).toBeNull();
  });

  it('understands the messages a plugin page sends', () => {
    expect(frameMessage({ type: 'streamline:ready' })).toEqual({ type: 'ready' });
    expect(frameMessage({ type: 'streamline:close' })).toEqual({ type: 'close' });
    expect(frameMessage({ type: 'streamline:size', width: 400.2, height: 512.4 })).toEqual({ type: 'size', width: 401, height: 513 });
    expect(frameMessage({ type: 'streamline:size', height: 300 })).toEqual({ type: 'size', width: null, height: 300 });
    expect(frameMessage({ type: 'streamline:size', height: -1 })).toBeNull();
    expect(frameMessage('streamline:close')).toBeNull();
    expect(frameMessage({ type: 'other' })).toBeNull();
  });
});
