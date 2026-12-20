import { batch, signal } from '@preact/signals';
import type { DecaidClient } from '../api/client';
import type {
  DecaidSettingsPatch,
  PresencePatch,
  PresenceSettings,
  SchedulePatch,
  SkinInfo,
} from '../domain/decaidSettings';
import { decaidSettings } from './devices';

export const presence = signal<PresenceSettings | null>(null);
export const skinList = signal<SkinInfo[]>([]);
export const decaidNote = signal<{ where: 'stop' | 'wake'; text: string } | null>(null);

function failed(where: 'stop' | 'wake', error: unknown) {
  return { where, text: `Decaid didn't save that: ${error instanceof Error ? error.message : String(error)}` };
}

export async function saveDecaidSettings(api: DecaidClient, patch: DecaidSettingsPatch): Promise<void> {
  const before = decaidSettings.value;
  batch(() => {
    decaidSettings.value = { ...(before ?? {}), ...patch };
    decaidNote.value = null;
  });
  try {
    await api.updateSettings(patch);
  } catch (error) {
    batch(() => {
      decaidSettings.value = before;
      decaidNote.value = failed('stop', error);
    });
  }
}

export async function loadPresence(api: DecaidClient): Promise<void> {
  const settings = await api.presence().catch(() => null);
  if (settings) presence.value = settings;
}

export async function savePresence(api: DecaidClient, patch: PresencePatch): Promise<void> {
  const before = presence.value;
  if (!before) return;
  batch(() => {
    presence.value = { ...before, ...patch };
    decaidNote.value = null;
  });
  try {
    await api.updatePresence(patch);
  } catch (error) {
    batch(() => {
      presence.value = before;
      decaidNote.value = failed('wake', error);
    });
  }
}

export async function saveSchedule(api: DecaidClient, id: string, patch: SchedulePatch): Promise<void> {
  const before = presence.value;
  if (!before) return;
  batch(() => {
    presence.value = { ...before, schedules: before.schedules.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
    decaidNote.value = null;
  });
  try {
    await api.updateSchedule(id, patch);
  } catch (error) {
    batch(() => {
      presence.value = before;
      decaidNote.value = failed('wake', error);
    });
  }
}

export async function loadSkins(api: DecaidClient): Promise<void> {
  const skins = await api.skins().catch(() => null);
  if (skins) skinList.value = skins;
}
