import { signal } from '@preact/signals';

export type Tab = 'brew' | 'history' | 'settings';

export const tab = signal<Tab>('brew');
export const openShotId = signal<string | null>(null);

export function showShot(id: string | null): void {
  openShotId.value = id;
  tab.value = 'history';
}

export type SettingsSection = 'devices' | 'plugins';
export const settingsSection = signal<SettingsSection | null>(null);

export function showSettings(section: SettingsSection): void {
  settingsSection.value = section;
  tab.value = 'settings';
}
