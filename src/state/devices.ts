import { batch, signal } from '@preact/signals';
import type { DecaidClient } from '../api/client';
import { connectProblem, type DeviceInfo, type DevicesState } from '../domain/devices';
import type { DecaidSettings } from '../domain/decaidSettings';

export const deviceList = signal<DeviceInfo[]>([]);
export const scanning = signal(false);
export const preferredScaleId = signal<string | null>(null);
export const decaidSettings = signal<DecaidSettings | null>(null);
export const deviceBusy = signal<string | null>(null);
export const deviceNote = signal<string | null>(null);

export function onDevicesState(state: DevicesState): void {
  batch(() => {
    if (Array.isArray(state.devices)) deviceList.value = state.devices;
    scanning.value = state.scanning === true;
  });
}

export async function loadDevices(api: DecaidClient): Promise<void> {
  const [devices, settings] = await Promise.all([
    api.devices().catch(() => null),
    api.settings().catch(() => null),
  ]);
  batch(() => {
    if (devices) deviceList.value = devices;
    if (settings) {
      decaidSettings.value = settings;
      preferredScaleId.value = settings.preferredScaleId ?? null;
    }
  });
}

async function act(id: string, work: () => Promise<string | null>): Promise<void> {
  if (deviceBusy.value) return;
  batch(() => {
    deviceBusy.value = id;
    deviceNote.value = null;
  });
  try {
    deviceNote.value = await work();
  } catch (error) {
    deviceNote.value = error instanceof Error ? error.message : String(error);
  } finally {
    deviceBusy.value = null;
  }
}

export function scanForScales(api: DecaidClient): Promise<void> {
  scanning.value = true;
  return act('scan', async () => {
    await api.scanDevices(false);
    return null;
  });
}

export function reconnectMachine(api: DecaidClient): Promise<void> {
  return act('machine', async () => {
    await api.scanDevices(true);
    return null;
  });
}

export function connectScale(api: DecaidClient, id: string): Promise<void> {
  return act(id, async () => {
    const result = await api.connectDevice(id);
    const problem = connectProblem(result);
    if (problem) return problem;
    if (result.connectionRole !== 'auxiliary') {
      await api.updateSettings({ preferredScaleId: id }).catch(() => undefined);
      await loadDevices(api);
    }
    return null;
  });
}

export function disconnectScale(api: DecaidClient, id: string): Promise<void> {
  return act(id, async () => {
    await api.disconnectDevice(id);
    return null;
  });
}

export function forgetScale(api: DecaidClient, id: string): Promise<void> {
  return act(id, async () => {
    await api.forgetDevice(id);
    if (preferredScaleId.value === id) {
      await api.updateSettings({ preferredScaleId: null }).catch(() => undefined);
    }
    await loadDevices(api);
    return null;
  });
}
