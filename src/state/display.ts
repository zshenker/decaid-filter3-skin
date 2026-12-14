import { effect, signal } from '@preact/signals';
import { brightnessToRemember, DEFAULT_BRIGHTNESS, displayStep, isEmbeddedUserAgent, SAVER_BRIGHTNESS } from '../domain/display';
import { client, machineMode, wake } from './store';

const BRIGHTNESS_KEY = 'brightness';
const WAKE_GRACE_MS = 3000;
const HEARTBEAT_EVERY_MS = 30_000;

export const embedded = isEmbeddedUserAgent(navigator.userAgent);
export const wakePendingUntil = signal(0);

let lastKnownMode: string | null = null;
let lastHeartbeat = 0;

async function dim(): Promise<void> {
  const api = client.value;
  const state = await api.display();
  const keep = brightnessToRemember(state.requestedBrightness);
  if (keep != null) await api.storeSet(BRIGHTNESS_KEY, keep);
  if (state.requestedBrightness !== SAVER_BRIGHTNESS) await api.setBrightness(SAVER_BRIGHTNESS);
}

async function restore(): Promise<void> {
  const api = client.value;
  const state = await api.display();
  if (state.requestedBrightness > SAVER_BRIGHTNESS) return;
  const remembered = await api.storeGet<number>(BRIGHTNESS_KEY).catch(() => null);
  await api.setBrightness(remembered ?? DEFAULT_BRIGHTNESS);
}

function run(step: () => Promise<void>): void {
  step().catch((error) => console.error(error));
}

export function wakeFromSaver(): void {
  wakePendingUntil.value = Date.now() + WAKE_GRACE_MS;
  setTimeout(() => (wakePendingUntil.value = 0), WAKE_GRACE_MS);
  void wake();
  if (embedded) run(restore);
}

function onUserActivity(): void {
  const now = Date.now();
  const mode = machineMode.value;
  if (now - lastHeartbeat < HEARTBEAT_EVERY_MS || mode === 'asleep' || mode === 'offline') return;
  lastHeartbeat = now;
  client.value.heartbeat().catch(() => undefined);
}

export function startDisplay(): void {
  document.addEventListener('pointerdown', onUserActivity, { passive: true });
  if (!embedded) return;
  effect(() => {
    const mode = machineMode.value;
    if (mode === 'offline') return;
    const step = displayStep(lastKnownMode, mode);
    lastKnownMode = mode;
    if (step === 'dim') run(dim);
    else if (step === 'restore') run(restore);
  });
}
