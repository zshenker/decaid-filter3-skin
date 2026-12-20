import type { DeviceInfo } from './devices';

export type ScalePowerMode = 'disabled' | 'displayOff' | 'disconnect';

export interface DecaidSettings {
  preferredScaleId?: string | null;
  weightFlowMultiplier?: number | null;
  blockOnNoScale?: boolean;
  scalePowerMode?: ScalePowerMode | null;
}

export type DecaidSettingsPatch = Partial<DecaidSettings>;

export interface WakeSchedule {
  id: string;
  time: string;
  daysOfWeek: number[];
  enabled: boolean;
  keepAwakeFor?: number | null;
}

export interface PresenceSettings {
  userPresenceEnabled: boolean;
  sleepTimeoutMinutes: number;
  schedules: WakeSchedule[];
}

export type PresencePatch = Partial<Pick<PresenceSettings, 'userPresenceEnabled' | 'sleepTimeoutMinutes'>>;
export type SchedulePatch = Partial<Pick<WakeSchedule, 'time' | 'enabled'>>;

export const DEFAULT_LOOK_AHEAD = 1;

const DISPLAY_OFF_SCALES = new Set([
  'Decent Scale',
  'Half Decent Scale (USB)',
  'Half Decent Scale (WiFi)',
  'Skale2',
  'WeighMaster Scale',
]);

export function supportsDisplayOff(name: string | null | undefined): boolean {
  if (!name) return false;
  return DISPLAY_OFF_SCALES.has(name) || name.toLowerCase().startsWith('skale');
}

export function primaryScale(devices: DeviceInfo[]): DeviceInfo | null {
  const connected = devices.filter(
    (d) => d.type === 'scale' && d.state === 'connected' && d.available !== false && d.connectionRole !== 'auxiliary',
  );
  return connected.find((d) => d.connectionRole === 'primary') ?? connected[0] ?? null;
}

export function powerModeChoices(
  scale: DeviceInfo | null,
  saved: ScalePowerMode | null | undefined,
): { options: ScalePowerMode[]; value: ScalePowerMode } {
  const options: ScalePowerMode[] =
    !scale || supportsDisplayOff(scale.name) ? ['disabled', 'displayOff', 'disconnect'] : ['disabled', 'disconnect'];
  const current = saved ?? 'disabled';
  return { options, value: current === 'displayOff' && !options.includes('displayOff') ? 'disconnect' : current };
}

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function daysText(days: number[]): string {
  const unique = [...new Set(days.filter((d) => d >= 1 && d <= 7))].sort((a, b) => a - b);
  if (unique.length === 0 || unique.length === 7) return 'Every day';
  const key = unique.join(',');
  if (key === '1,2,3,4,5') return 'Weekdays';
  if (key === '6,7') return 'Weekends';
  return unique.map((d) => DAY_NAMES[d - 1]).join(', ');
}

export function durationText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export function scheduleLine(schedule: WakeSchedule): string {
  const days = daysText(schedule.daysOfWeek);
  return schedule.keepAwakeFor ? `${days} · stays awake ${durationText(schedule.keepAwakeFor)}` : days;
}

export function sortSchedules(schedules: WakeSchedule[]): WakeSchedule[] {
  return [...schedules].sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
}

export function validTime(value: string): string | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export interface SkinInfo {
  id: string;
  name: string;
}

export function skinChoices(skins: SkinInfo[], currentId: string): SkinInfo[] {
  return skins
    .filter((s) => s.id && s.id !== currentId)
    .map((s) => ({ id: s.id, name: s.name || s.id }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}
