export const CALIBRATION_PLUGIN = 'auto-flow-cal.reaplugin';

export interface PluginInfo {
  id: string;
  name: string;
  version?: string;
  loaded?: boolean;
  api?: { id: string; type: string }[];
}

export interface PluginRow {
  id: string;
  name: string;
  version: string | null;
  loaded: boolean;
  hasPage: boolean;
}

export interface CalibrationChip {
  text: string;
  title: string;
  view: string | null;
  closeOnShot: boolean;
  fit: boolean;
}

export type FrameMessage =
  | { type: 'ready' }
  | { type: 'close' }
  | { type: 'size'; width: number | null; height: number };

type Json = Record<string, unknown>;

const hasUiPage = (p: PluginInfo) => (p.api ?? []).some((e) => e.type === 'http' && e.id === 'ui');

const byCalibrationThenName = (a: { id: string; name: string }, b: { id: string; name: string }) =>
  Number(b.id === CALIBRATION_PLUGIN) - Number(a.id === CALIBRATION_PLUGIN) ||
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

export function pluginRows(plugins: PluginInfo[]): PluginRow[] {
  return plugins
    .map((p) => ({
      id: p.id,
      name: p.name || p.id,
      version: p.version || null,
      loaded: p.loaded === true,
      hasPage: hasUiPage(p),
    }))
    .sort(byCalibrationThenName);
}

export function pluginPageUrl(apiBase: string, id: string, theme: 'light' | 'dark', view?: string | null): string {
  const query = new URLSearchParams({ embed: '1', theme });
  if (view) query.set('view', view);
  return `${apiBase}/api/v1/plugins/${encodeURIComponent(id)}/ui?${query}`;
}

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null;
}

export function calibrationChip(doc: unknown): CalibrationChip | null {
  if (!isObject(doc) || doc.version !== 1 || !Array.isArray(doc.surfaces)) return null;
  const surface = doc.surfaces.find((s): s is Json => isObject(s) && s.kind === 'tile-line');
  if (!surface || typeof surface.text !== 'string' || !surface.text) return null;
  const action = isObject(surface.action) ? surface.action : {};
  return {
    text: surface.text.slice(0, 24),
    title: typeof surface.title === 'string' ? surface.title : 'Flow calibration',
    view: typeof action.view === 'string' ? action.view : null,
    closeOnShot: action.closeOnShot === true,
    fit: action.fit === true,
  };
}

export function frameMessage(data: unknown): FrameMessage | null {
  if (!isObject(data)) return null;
  if (data.type === 'streamline:ready') return { type: 'ready' };
  if (data.type === 'streamline:close') return { type: 'close' };
  if (data.type === 'streamline:size' && typeof data.height === 'number' && data.height > 0) {
    const width = typeof data.width === 'number' && data.width > 0 ? Math.ceil(data.width) : null;
    return { type: 'size', width, height: Math.ceil(data.height) };
  }
  return null;
}
