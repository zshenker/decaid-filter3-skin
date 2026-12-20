import { effect, signal, untracked } from '@preact/signals';
import { openSocket, type SocketHandle } from '../api/socket';
import {
  CALIBRATION_PLUGIN,
  calibrationChip,
  pluginPageUrl,
  pluginRows,
  type CalibrationChip,
  type PluginRow,
} from '../domain/plugins';
import { apiOnline, client, machineMode } from './store';

export interface OpenPlugin {
  title: string;
  url: string;
  origin: string;
  closeOnShot: boolean;
  fit: boolean;
}

export const pluginRowList = signal<PluginRow[]>([]);
export const pluginBusy = signal<string | null>(null);
export const pluginNote = signal<string | null>(null);
export const calibration = signal<CalibrationChip | null>(null);
export const openPlugin = signal<OpenPlugin | null>(null);

let calibrationFeed: SocketHandle | null = null;

async function loadCalibration(): Promise<void> {
  const doc = await client.value.pluginSkin(CALIBRATION_PLUGIN).catch(() => null);
  calibration.value = calibrationChip(doc);
}

export async function loadPlugins(): Promise<void> {
  const api = client.value;
  const plugins = await api.plugins().catch(() => null);
  if (!plugins) return;
  pluginRowList.value = pluginRows(plugins);
  if (!plugins.some((p) => p.id === CALIBRATION_PLUGIN && p.loaded)) {
    calibration.value = null;
    return;
  }
  await loadCalibration();
  calibrationFeed ??= openSocket({
    url: `${api.gateway.ws}/ws/v1/plugins/${CALIBRATION_PLUGIN}/changed`,
    onMessage: () => void loadCalibration(),
  });
}

export async function setPluginLoaded(id: string, loaded: boolean): Promise<void> {
  if (pluginBusy.value) return;
  pluginBusy.value = id;
  pluginNote.value = null;
  try {
    await client.value.setPluginLoaded(id, loaded);
  } catch (error) {
    pluginNote.value = `Couldn't turn that plugin ${loaded ? 'on' : 'off'}: ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    await loadPlugins();
    pluginBusy.value = null;
  }
}

function skinTheme(): 'light' | 'dark' {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

export function showPlugin(
  id: string,
  title: string,
  options: { view?: string | null; closeOnShot?: boolean; fit?: boolean } = {},
): void {
  const http = client.value.gateway.http;
  openPlugin.value = {
    title,
    url: pluginPageUrl(http, id, skinTheme(), options.view),
    origin: new URL(http).origin,
    closeOnShot: options.closeOnShot ?? false,
    fit: options.fit ?? false,
  };
}

export function showCalibration(): void {
  const chip = calibration.value;
  showPlugin(CALIBRATION_PLUGIN, 'Flow calibration', {
    view: chip?.view ?? null,
    closeOnShot: chip?.closeOnShot ?? true,
    fit: chip?.fit ?? true,
  });
}

export function closePlugin(): void {
  openPlugin.value = null;
  void loadCalibration();
}

export function startPlugins(): void {
  effect(() => {
    if (apiOnline.value) untracked(() => void loadPlugins());
  });
  effect(() => {
    const mode = machineMode.value;
    const open = openPlugin.value;
    if (open?.closeOnShot && (mode === 'brewing' || mode === 'rinsing')) untracked(closePlugin);
  });
}
