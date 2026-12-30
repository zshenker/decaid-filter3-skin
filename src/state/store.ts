import { batch, computed, signal } from '@preact/signals';
import { COFFEES_KEY } from '../domain/bcsync';
import type { DevicesState } from '../domain/devices';
import { loadDevices, onDevicesState } from './devices';
import { DecaidClient } from '../api/client';
import { gatewayFor, resolveGatewayHost } from '../api/gateway';
import { openSocket, type SocketHandle } from '../api/socket';
import type {
  MachineInfo,
  MachineSnapshot,
  ScaleSnapshot,
  ShotAnnotations,
  ShotMeasurement,
  ShotRecord,
  ShotStateEvent,
  WaterLevels,
  Workflow,
  WorkflowContext,
} from '../api/types';
import type { SlurryCheck } from '../domain/advice';
import { cleanCoffeeName, distinctCoffees, restoreAfterBrew, sameCoffee, startOneOff } from '../domain/coffee';
import { pastBrewFromShot, reachCheck, typicalDrain, type PastBrew } from '../domain/cupEstimate';
import { isHeating, isValidGrind, pickGrind } from '../domain/machine';
import {
  addSample,
  finishRecord,
  keepRecord,
  nextCountdown,
  startRecord,
  warmupEstimateS,
  type TempPoint,
  type WarmupRecord,
} from '../domain/warmup';
import { computeMetrics, extractionYield, samplesFrom, type BrewMetrics, type Sample } from '../domain/metrics';
import { addCupReading, endCupWatch, startCupWatch, type CupResult, type CupWatch } from '../domain/settle';
import { FILTER3_TITLE, isFilter3, num, phasesOf, programmedWaterMl, stopWeightOf, timeEndS } from '../domain/profile';
import {
  isRinseWorkflow,
  restorePatch,
  RINSE_ARM_MS,
  rinseRecovery,
  rinseWorkflowPatch,
  stepRinseAmount,
  type RinseRecord,
  type RinseStage,
} from '../domain/rinse';
import { LEVEL_WINDOW_MS, smoothLevel, waterNeed, waterStatus, type LevelReading } from '../domain/water';
import { mergePrefs, type BrewMemory, type Prefs } from './prefs';

export const gatewayHost = signal(resolveGatewayHost());
export const client = computed(() => new DecaidClient(gatewayFor(gatewayHost.value)));

export const apiOnline = signal(false);
export const machine = signal<MachineSnapshot | null>(null);
export const machineInfo = signal<MachineInfo | null>(null);
export const scale = signal<ScaleSnapshot | null>(null);
export const scaleConnected = signal(false);
export const waterLevels = signal<WaterLevels | null>(null);
export const workflow = signal<Workflow | null>(null);
export const prefs = signal<Prefs>(mergePrefs(null));
export const memory = signal<BrewMemory>({});
export const lastError = signal<string | null>(null);
export const recentCoffeeNames = signal<string[]>([]);
export const recentBrews = signal<PastBrew[]>([]);
export const openBags = signal<OpenBag[]>([]);
export const archivedCoffees = signal<string[]>([]);
export const frozenCoffees = signal<FrozenBag[]>([]);

export interface OpenBag {
  name: string;
  roaster: string | null;
  roastDate: string | null;
}

export interface FrozenBag extends OpenBag {
  frozenDate: string | null;
}

export interface BrewSession {
  shotId: string | null;
  kind: 'filter3' | 'rinse' | 'other';
  startedAt: number;
  samples: Sample[];
  stopReason: string | null;
  finished: boolean;
  workflow: Workflow | null;
  aborted?: boolean;
}

export const session = signal<BrewSession | null>(null);

export interface LastBrew {
  shotId: string | null;
  timestamp: string;
  samples: Sample[];
  metrics: BrewMetrics;
  workflow: Workflow;
  annotations: ShotAnnotations | null;
}

export const lastBrew = signal<LastBrew | null>(null);

export interface BrewCupWatch {
  brewTimestamp: string;
  watch: CupWatch;
}

export const cupWatch = signal<BrewCupWatch | null>(null);
let reviewSavedFor: string | null = null;
export const reviewOpen = signal(false);
export const slurryAnswer = signal<SlurryCheck | null>(null);
export const rinseStage = signal<RinseStage>('idle');

export const phases = computed(() => (workflow.value ? phasesOf(workflow.value.profile) : []));
export const isFilter3Loaded = computed(() => isFilter3(workflow.value?.profile));
export const stopWeight = computed(() => (workflow.value ? stopWeightOf(workflow.value) : 0));
export const timeEnd = computed(() => (workflow.value ? timeEndS(workflow.value.profile) : 0));
export const drainEstimate = computed(() => typicalDrain(recentBrews.value));
export const reachEstimate = computed(() => reachCheck(recentBrews.value, stopWeight.value, timeEnd.value));
export const filter3WaterMl = signal(330);

const MIN_BREW_S = 30;

let levelReadings: LevelReading[] = [];

function onWaterLevels(message: WaterLevels): void {
  const now = Date.now();
  levelReadings = [...levelReadings.filter((r) => r.t >= now - LEVEL_WINDOW_MS), { t: now, mm: message.currentLevel }];
  const smoothed = smoothLevel(levelReadings, now) ?? message.currentLevel;
  waterLevels.value = { ...message, currentLevel: smoothed };
}

export const tank = computed(() => {
  const levels = waterLevels.value;
  if (!levels) return null;
  return waterStatus(levels.currentLevel, levels.refillLevel, prefs.value.tankFullMm, filter3WaterMl.value);
});

export const waterCheck = computed(() => waterNeed(tank.value, filter3WaterMl.value, prefs.value.rinse.amountG));

export type MachineMode = 'offline' | 'asleep' | 'heating' | 'ready' | 'brewing' | 'rinsing' | 'busy' | 'attention';

export const machineMode = computed<MachineMode>(() => {
  const snap = machine.value;
  if (!apiOnline.value || !snap) return 'offline';
  if (rinseStage.value !== 'idle') return 'rinsing';
  if (session.value && !session.value.finished) return 'brewing';
  if (isHeating(snap)) return 'heating';
  switch (snap.state.state) {
    case 'sleeping':
      return 'asleep';
    case 'heating':
    case 'preheating':
    case 'booting':
      return 'heating';
    case 'idle':
      return 'ready';
    case 'espresso':
      return 'brewing';
    case 'needsWater':
    case 'error':
      return 'attention';
    default:
      return 'busy';
  }
});

export const brewInputs = computed(() => {
  const ctx = workflow.value?.context ?? {};
  const dose = ctx.targetDoseWeight && ctx.targetDoseWeight > 0 ? ctx.targetDoseWeight : (memory.value.doseG ?? prefs.value.defaultDoseG);
  return {
    coffeeName: ctx.coffeeName ?? '',
    doseG: dose,
    grindSetting: pickGrind([ctx.grinderSetting, memory.value.grindSetting], prefs.value.defaultGrind),
  };
});

let sockets: SocketHandle[] = [];
let finishTimer: ReturnType<typeof setTimeout> | undefined;

export async function start(): Promise<void> {
  stop();
  const api = client.value;
  const ws = api.gateway.ws;
  void loadDevices(api);
  sockets = [
    openSocket<MachineSnapshot>({
      url: `${ws}/ws/v1/machine/snapshot`,
      onMessage: onMachine,
      onOpenChange: (open) => {
        apiOnline.value = open;
        if (open) void refresh();
      },
    }),
    openSocket<ScaleSnapshot | { status: string }>({
      url: `${ws}/ws/v1/scale/snapshot`,
      onMessage: (message) => {
        if ('status' in message) {
          scaleConnected.value = message.status === 'connected';
          if (!scaleConnected.value) {
            scale.value = null;
            stopCupWatch('disconnected');
          }
          return;
        }
        batch(() => {
          scaleConnected.value = true;
          scale.value = message;
        });
        watchCup(message);
      },
    }),
    openSocket<ShotStateEvent>({ url: `${ws}/ws/v1/machine/shotState`, onMessage: onShotEvent }),
    openSocket<DevicesState>({ url: `${ws}/ws/v1/devices`, onMessage: onDevicesState }),
    openSocket<WaterLevels>({ url: `${ws}/ws/v1/machine/waterLevels`, onMessage: onWaterLevels }),
    openSocket<{ event: string; data?: { workflow?: Workflow } }>({
      url: `${ws}/ws/v1/app/events`,
      onMessage: (frame) => {
        if ((frame.event === 'workflow.snapshot' || frame.event === 'workflow.updated') && frame.data?.workflow) {
          workflow.value = frame.data.workflow;
          followRinse(frame.data.workflow);
        }
      },
    }),
  ];
}

export function stop(): void {
  sockets.forEach((s) => s.close());
  sockets = [];
}

export function retry(): void {
  void start();
}

async function refresh(): Promise<void> {
  const api = client.value;
  try {
    const [info, wf, storedPrefs, storedMemory] = await Promise.all([
      api.machineInfo().catch(() => null),
      api.workflow(),
      api.storeGet<Partial<Prefs>>('prefs').catch(() => null),
      api.storeGet<BrewMemory>('memory').catch(() => null),
    ]);
    batch(() => {
      machineInfo.value = info;
      workflow.value = wf;
      prefs.value = mergePrefs(storedPrefs);
      memory.value = storedMemory ?? {};
    });
    await recoverRinse();
    await saveShownGrind();
    if (!lastBrew.value) await loadLastBrew();
    await loadRecentCoffees();
    await loadCoffees();
  } catch (error) {
    report(error);
  }
}

const RECENT_COFFEES = 12;
const RECENT_COFFEE_SHOTS = 60;

export async function loadCoffees(): Promise<void> {
  const stored = await client.value
    .storeGet<{ coffees?: OpenBag[]; archived?: string[]; frozen?: FrozenBag[] }>(COFFEES_KEY)
    .catch(() => undefined);
  if (stored === undefined) return;
  batch(() => {
    openBags.value = stored?.coffees ?? [];
    archivedCoffees.value = stored?.archived ?? [];
    frozenCoffees.value = stored?.frozen ?? [];
  });
}

export async function loadRecentCoffees(): Promise<void> {
  const page = await client.value
    .shots({ limit: RECENT_COFFEE_SHOTS, profileTitle: FILTER3_TITLE })
    .catch(() => null);
  if (!page) return;
  batch(() => {
    recentCoffeeNames.value = distinctCoffees(page.items.map((s) => s.workflow.context?.coffeeName), RECENT_COFFEES);
    recentBrews.value = page.items.map(pastBrewFromShot).filter((b): b is PastBrew => b != null);
  });
}

async function loadLastBrew(): Promise<void> {
  const api = client.value;
  const page = await api.shots({ limit: 1, profileTitle: FILTER3_TITLE }).catch(() => null);
  const latest = page?.items[0];
  if (!latest) return;
  const shot = await api.shot(latest.id).catch(() => null);
  if (shot && !lastBrew.value) lastBrew.value = lastBrewFromShot(shot);
}

export function lastBrewFromShot(shot: ShotRecord): LastBrew {
  const wf = shot.workflow;
  const stop = stopWeightOf(wf) || num(wf.profile.target_weight);
  return {
    shotId: shot.id,
    timestamp: shot.timestamp,
    samples: samplesFrom(shot.measurements ?? []),
    metrics: computeMetrics(shot.measurements ?? [], wf.profile, stop, shot.stopReason),
    workflow: wf,
    annotations: shot.annotations ?? null,
  };
}

const WARM_HISTORY_MS = 15_000;
let warmPoints: TempPoint[] = [];
export const readyAt = signal<number | null>(null);
const clockNow = signal(Date.now());
setInterval(() => {
  if (readyAt.value != null) clockNow.value = Date.now();
}, 1000);

export const readyInS = computed(() => {
  const endsAt = readyAt.value;
  return endsAt == null ? null : Math.max(0, Math.ceil((endsAt - clockNow.value) / 1000));
});

const WARMUPS_KEY = 'warmups';
const MAX_WARMUPS = 15;
let warmupRecord: WarmupRecord | null = null;
let lastSteadyState: string | null = null;

function trackWarmup(snap: MachineSnapshot): void {
  const now = Date.now();
  if (!isHeating(snap)) {
    warmPoints = [];
    if (readyAt.value != null) readyAt.value = null;
    if (warmupRecord) void saveWarmup(finishRecord(warmupRecord, snap, now));
    warmupRecord = null;
    lastSteadyState = snap.state.state;
    return;
  }
  warmPoints = [...warmPoints.filter((p) => p.t >= now - WARM_HISTORY_MS), { t: now, c: snap.groupTemperature }];
  const estimate = warmupEstimateS(warmPoints, snap.targetGroupTemperature, snap.mixTemperature);
  const next = nextCountdown(readyAt.value, estimate, now);
  if (next !== readyAt.value) {
    clockNow.value = now;
    readyAt.value = next;
  }
  const shown = next == null ? null : Math.max(0, Math.round((next - now) / 1000));
  warmupRecord = warmupRecord ? addSample(warmupRecord, snap, now, shown) : startRecord(snap, lastSteadyState, now);
}

async function saveWarmup(record: WarmupRecord): Promise<void> {
  const api = client.value;
  try {
    const existing = (await api.storeGet<WarmupRecord[]>(WARMUPS_KEY)) ?? [];
    const next = keepRecord(existing, record, MAX_WARMUPS);
    if (next !== existing) await api.storeSet(WARMUPS_KEY, next);
  } catch (error) {
    console.error(error);
  }
}

function onMachine(snap: MachineSnapshot): void {
  machine.value = snap;
  trackWarmup(snap);
  const current = session.value;
  const substate = snap.state.substate;
  const pouring = snap.state.state === 'espresso' && (substate === 'preinfusion' || substate === 'pouring');

  if ((!current || current.finished) && pouring) beginSession(null);
  const active = session.value;
  if (!active || active.finished) return;

  if (pouring || (snap.state.state === 'espresso' && substate === 'pouringDone')) {
    const s = scale.value;
    const sample: Sample = {
      t: (Date.parse(snap.timestamp) - active.startedAt) / 1000,
      weight: s ? s.weight : null,
      weightFlow: s ? s.weightFlow : null,
      flow: snap.flow,
      targetFlow: snap.targetFlow,
      pressure: snap.pressure,
      frame: snap.profileFrame,
      mixTemp: snap.mixTemperature,
      targetMixTemp: snap.targetMixTemperature,
      groupTemp: snap.groupTemperature,
      targetGroupTemp: snap.targetGroupTemperature,
    };
    session.value = { ...active, samples: [...active.samples, sample] };
  } else if (snap.state.state !== 'espresso' && active.samples.length > 0) {
    clearTimeout(finishTimer);
    finishTimer = setTimeout(() => finishSession(), 2500);
  }
}

function onShotEvent(event: ShotStateEvent): void {
  const current = session.value;
  if (event.decision?.kind === 'stop' && current && !current.finished) {
    session.value = { ...current, stopReason: event.decision.reason };
  }
  if ((event.state === 'preheating' || event.state === 'pouring') && event.shotId) {
    if (!current || current.finished) beginSession(event.shotId);
    else if (!current.shotId) session.value = { ...current, shotId: event.shotId };
  }
  if ((event.state === 'finished' || event.event === 'terminal') && current && !current.finished) {
    if (!current.shotId || current.shotId === event.shotId) {
      if (event.decision?.reason) current.stopReason = current.stopReason ?? event.decision.reason;
      finishSession();
    }
  }
}

function watchCup(reading: ScaleSnapshot): void {
  const current = cupWatch.value;
  if (!current || current.watch.result) return;
  const watch = addCupReading(current.watch, Date.now(), reading.weight, reading.weightFlow);
  if (watch === current.watch) return;
  cupWatch.value = { ...current, watch };
  if (watch.result) void saveCupResult(current.brewTimestamp, watch.result);
}

function stopCupWatch(status: 'disconnected' | 'interrupted'): void {
  const current = cupWatch.value;
  if (!current || current.watch.result) return;
  const watch = endCupWatch(current.watch, status, Date.now());
  cupWatch.value = { ...current, watch };
  if (watch.result) void saveCupResult(current.brewTimestamp, watch.result);
}

async function saveCupResult(brewTimestamp: string, result: CupResult): Promise<void> {
  try {
    const brew = lastBrew.value;
    if (!brew || brew.timestamp !== brewTimestamp) return;
    const id = brew.shotId ?? (await findPersistedShotId());
    if (!id) return;
    const patch: ShotAnnotations = { extras: { filter3: { cup: result } } };
    const latest = lastBrew.value;
    const ours = latest?.timestamp === brewTimestamp && reviewSavedFor === brewTimestamp;
    const reviewed = ours ? latest.annotations : null;
    if (latest && reviewed && result.weightG != null && result.weightG > 0) {
      patch.actualYield = result.weightG;
      patch.drinkEy = extractionYield(reviewed.drinkTds ?? 0, result.weightG, reviewed.actualDoseWeight ?? 0);
      lastBrew.value = {
        ...latest,
        shotId: id,
        annotations: { ...reviewed, actualYield: patch.actualYield, drinkEy: patch.drinkEy },
      };
    }
    await client.value.updateShot(id, { annotations: patch });
    void loadRecentCoffees();
  } catch (error) {
    report(error);
  }
}

export function reviewSaved(brewTimestamp: string): void {
  reviewSavedFor = brewTimestamp;
  const result = cupWatch.value?.brewTimestamp === brewTimestamp ? cupWatch.value.watch.result : null;
  const saved = lastBrew.value?.annotations?.actualYield ?? null;
  if (result?.weightG != null && result.weightG !== saved) void saveCupResult(brewTimestamp, result);
}

function beginSession(shotId: string | null): void {
  clearTimeout(finishTimer);
  stopCupWatch('interrupted');
  const wf = workflow.value;
  const kind = isRinseWorkflow(wf) ? 'rinse' : isFilter3(wf?.profile) ? 'filter3' : 'other';
  batch(() => {
    session.value = {
      shotId,
      kind,
      startedAt: Date.parse(machine.value?.timestamp ?? new Date().toISOString()),
      samples: [],
      stopReason: null,
      finished: false,
      workflow: wf,
    };
    slurryAnswer.value = null;
    if (kind === 'rinse') rinseStage.value = 'running';
  });
  if (kind === 'filter3' && prefs.value.stopWhenLowWater && !waterCheck.value.canBrew) abortForWater();
}

function abortForWater(): void {
  const current = session.value;
  if (!current) return;
  session.value = { ...current, aborted: true };
  lastError.value = `Stopped: about ${waterCheck.value.shortMl} ml short of what this brew needs. Refill the tank.`;
  void stopShot();
}

function asMeasurements(startedAt: number, samples: Sample[]): ShotMeasurement[] {
  return samples.map((s) => ({
    machine: {
      timestamp: new Date(startedAt + s.t * 1000).toISOString(),
      state: { state: 'espresso', substate: 'pouring' },
      flow: s.flow,
      pressure: s.pressure,
      targetFlow: s.targetFlow,
      targetPressure: 0,
      mixTemperature: s.mixTemp,
      groupTemperature: s.groupTemp,
      targetMixTemperature: s.targetMixTemp,
      targetGroupTemperature: s.targetGroupTemp,
      profileFrame: s.frame,
      steamTemperature: 0,
    },
    scale: s.weight == null ? null : { timestamp: '', weight: s.weight, weightFlow: s.weightFlow ?? 0 },
  }));
}

function finishSession(): void {
  clearTimeout(finishTimer);
  const current = session.value;
  if (!current || current.finished) return;
  const done = { ...current, finished: true };
  session.value = done;

  if (done.kind === 'rinse') {
    void restoreAfterRinse();
    return;
  }
  if (done.aborted) {
    session.value = null;
    return;
  }
  const lastT = done.samples[done.samples.length - 1]?.t ?? 0;
  if (done.kind !== 'filter3' || !done.workflow || lastT < MIN_BREW_S) {
    session.value = null;
    return;
  }
  const wf = done.workflow;
  const metrics = computeMetrics(asMeasurements(done.startedAt, done.samples), wf.profile, stopWeightOf(wf), done.stopReason);
  const timestamp = new Date(done.startedAt).toISOString();
  batch(() => {
    cupWatch.value = scaleConnected.value
      ? { brewTimestamp: timestamp, watch: startCupWatch(metrics.finalWeightG, Date.now()) }
      : null;
    lastBrew.value = {
      shotId: done.shotId,
      timestamp,
      samples: done.samples,
      metrics,
      workflow: wf,
      annotations: null,
    };
    session.value = null;
    reviewOpen.value = true;
  });
  void saveAutomaticMetrics(done.shotId, metrics, slurryAnswer.value);
  void endOneOff(wf.context?.coffeeName);
}

async function saveAutomaticMetrics(shotId: string | null, metrics: BrewMetrics, slurry: SlurryCheck | null) {
  try {
    const id = shotId ?? (await findPersistedShotId());
    if (!id) return;
    const current = lastBrew.value;
    if (current && current.metrics === metrics) lastBrew.value = { ...current, shotId: id };
    await client.value.updateShot(id, { annotations: { extras: { filter3: { ...metrics, slurry } } } });
  } catch (error) {
    report(error);
  }
}

export async function findPersistedShotId(): Promise<string | null> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const page = await client.value.shots({ limit: 1, profileTitle: FILTER3_TITLE }).catch(() => null);
    const shot = page?.items[0];
    if (shot && Date.now() - Date.parse(shot.timestamp) < 15 * 60 * 1000) return shot.id;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
}

export async function updateWorkflow(patch: Partial<Workflow>): Promise<void> {
  try {
    workflow.value = await client.value.updateWorkflow(patch);
  } catch (error) {
    report(error);
    throw error;
  }
}

async function saveShownGrind(): Promise<void> {
  const wf = workflow.value;
  if (!wf || !isFilter3(wf.profile) || isValidGrind(wf.context?.grinderSetting)) return;
  if (machine.value?.state.state === 'espresso' || rinseStage.value !== 'idle') return;
  await setBrewInputs({ grindSetting: brewInputs.value.grindSetting });
}

export async function setBrewInputs(patch: { coffeeName?: string; doseG?: number; grindSetting?: string }): Promise<void> {
  const ctx = workflow.value?.context ?? {};
  const next: WorkflowContext = { ...ctx };
  if (patch.coffeeName !== undefined) next.coffeeName = cleanCoffeeName(patch.coffeeName) || null;
  if (patch.doseG !== undefined) next.targetDoseWeight = patch.doseG;
  if (patch.grindSetting !== undefined) {
    next.grinderSetting = patch.grindSetting || null;
    next.grinderModel = ctx.grinderModel ?? prefs.value.grinderModel;
  }
  await updateWorkflow({ context: next }).catch(() => undefined);
  const recent = memory.value.recentCoffees ?? [];
  const pending = memory.value.oneOff;
  const leftOneOff = patch.coffeeName !== undefined && pending != null && !sameCoffee(patch.coffeeName, pending.coffeeName);
  await saveMemory({
    ...memory.value,
    oneOff: leftOneOff ? undefined : pending,
    doseG: patch.doseG ?? memory.value.doseG,
    grindSetting: patch.grindSetting ?? memory.value.grindSetting,
    coffeeName: patch.coffeeName ?? memory.value.coffeeName,
    recentCoffees: patch.coffeeName ? [patch.coffeeName, ...recent.filter((c) => c !== patch.coffeeName)].slice(0, 6) : recent,
  });
}

export async function chooseFrozenOnce(coffeeName: string): Promise<void> {
  const oneOff = startOneOff(memory.value.oneOff, brewInputs.value, coffeeName);
  await setBrewInputs({ coffeeName: oneOff.coffeeName });
  await saveMemory({ ...memory.value, oneOff });
}

async function endOneOff(brewCoffee: string | null | undefined): Promise<void> {
  const restore = restoreAfterBrew(memory.value.oneOff, brewCoffee);
  if (restore) await setBrewInputs(restore);
}

export async function savePrefs(next: Prefs): Promise<void> {
  prefs.value = next;
  try {
    await client.value.storeSet('prefs', next);
  } catch (error) {
    report(error);
  }
}

export async function saveMemory(next: BrewMemory): Promise<void> {
  memory.value = next;
  try {
    await client.value.storeSet('memory', next);
  } catch (error) {
    report(error);
  }
}

export async function stopShot(): Promise<void> {
  try {
    await client.value.requestState('idle');
  } catch (error) {
    report(error);
  }
}

export const wake = stopShot;

export async function sleep(): Promise<void> {
  try {
    await client.value.requestState('sleeping');
  } catch (error) {
    report(error);
  }
}

export async function startBrew(): Promise<void> {
  try {
    await client.value.requestState('espresso');
  } catch (error) {
    report(error);
  }
}

export async function tare(): Promise<void> {
  try {
    await client.value.tare();
  } catch (error) {
    report(error);
  }
}

const LAST_FILTER3_KEY = 'last-filter3';
let lastSavedFilter3 = '';

export function rememberFilter3(wf: Workflow | null): void {
  if (!wf || !isFilter3(wf.profile)) return;
  filter3WaterMl.value = Math.round(programmedWaterMl(wf.profile));
  const snapshot = JSON.stringify({ profile: wf.profile, targetYield: wf.context?.targetYield ?? 0 });
  if (snapshot === lastSavedFilter3) return;
  lastSavedFilter3 = snapshot;
  void client.value.storeSet(LAST_FILTER3_KEY, JSON.parse(snapshot)).catch(report);
}

export async function loadFilter3(): Promise<void> {
  const api = client.value;
  try {
    const remembered = await api.storeGet<{ profile: Workflow['profile']; targetYield: number }>(LAST_FILTER3_KEY);
    let profile = remembered?.profile ?? null;
    let targetYield = remembered?.targetYield ?? 0;
    if (!profile) {
      const candidates = (await api.profiles()).filter((p) => isFilter3(p.profile));
      candidates.sort(
        (a, b) => Number(!!a.isDefault) - Number(!!b.isDefault) || (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''),
      );
      profile = candidates[0]?.profile ?? null;
      targetYield = num(profile?.target_weight);
    }
    if (!profile) throw new Error('No Filter3 profile in Decaid. Restore it from the default profiles.');
    await updateWorkflow({
      profile,
      context: { ...(workflow.value?.context ?? {}), targetYield, targetWaterVolume: null },
    });
    if (rinseStage.value === 'error') rinseStage.value = 'idle';
    await saveShownGrind();
  } catch (error) {
    report(error);
  }
}

const RINSE_KEY = 'rinse-restore';

let rinseExpiry: ReturnType<typeof setTimeout> | undefined;

function armRinse(armedAt: number): void {
  clearTimeout(rinseExpiry);
  rinseStage.value = 'armed';
  rinseExpiry = setTimeout(() => {
    if (rinseStage.value === 'armed' && !session.value) void restoreAfterRinse();
  }, Math.max(0, armedAt + RINSE_ARM_MS - Date.now()));
}

function followRinse(wf: Workflow): void {
  const activeSession = session.value && !session.value.finished;
  if (isRinseWorkflow(wf) && rinseStage.value === 'idle' && !activeSession) {
    armRinse(Date.now());
  } else if (!isRinseWorkflow(wf) && rinseStage.value === 'armed') {
    clearTimeout(rinseExpiry);
    rinseStage.value = 'idle';
  }
}

export async function startRinse(): Promise<void> {
  const wf = workflow.value;
  if (!wf || rinseStage.value !== 'idle' || machineMode.value !== 'ready') return;
  const api = client.value;
  rinseStage.value = 'loading';
  try {
    const armedAt = Date.now();
    if (!isRinseWorkflow(wf)) {
      const record: RinseRecord = { profile: wf.profile, context: wf.context ?? {}, armedAt };
      await api.storeSet(RINSE_KEY, record);
    }
    workflow.value = await api.updateWorkflow(rinseWorkflowPatch(wf, prefs.value.rinse));
    if (!machineInfo.value?.GHC) await api.requestState('espresso');
    armRinse(armedAt);
  } catch (error) {
    report(error);
    await restoreAfterRinse();
  }
}

let rinseAmountUpdate: Promise<void> = Promise.resolve();

export function changeRinseAmount(direction: 1 | -1): Promise<void> {
  const p = prefs.value;
  const rinse = { ...p.rinse, amountG: stepRinseAmount(p.rinse.amountG, direction) };
  if (rinse.amountG === p.rinse.amountG) return rinseAmountUpdate;
  void savePrefs({ ...p, rinse });
  rinseAmountUpdate = rinseAmountUpdate.then(() => applyRinseAmount());
  return rinseAmountUpdate;
}

async function applyRinseAmount(): Promise<void> {
  const wf = workflow.value;
  if (rinseStage.value !== 'armed' || !wf || !isRinseWorkflow(wf)) return;
  if (machine.value?.state.state === 'espresso') return;
  const amountG = prefs.value.rinse.amountG;
  if (Number(wf.context?.targetYield) === amountG) return;
  try {
    workflow.value = await client.value.updateWorkflow(rinseWorkflowPatch(wf, prefs.value.rinse));
  } catch (error) {
    report(error);
  }
}

export async function cancelRinse(): Promise<void> {
  if (rinseStage.value === 'running') {
    await stopShot();
    return;
  }
  await restoreAfterRinse();
}

async function restoreAfterRinse(): Promise<void> {
  const api = client.value;
  clearTimeout(rinseExpiry);
  rinseStage.value = 'restoring';
  try {
    const saved = await api.storeGet<RinseRecord>(RINSE_KEY);
    const current = await api.workflow();
    if (isRinseWorkflow(current)) {
      if (!saved?.profile) throw new Error("Couldn't switch back to Filter3.");
      workflow.value = await api.updateWorkflow(restorePatch(saved));
    } else {
      workflow.value = current;
    }
    if (saved) await api.storeDelete(RINSE_KEY);
    rinseStage.value = 'idle';
    if (session.value?.kind === 'rinse') session.value = null;
  } catch (error) {
    report(error);
    rinseStage.value = 'error';
  }
}

async function recoverRinse(): Promise<void> {
  if (rinseStage.value !== 'idle') return;
  const api = client.value;
  const saved = await api.storeGet<RinseRecord>(RINSE_KEY).catch(() => null);
  const action = rinseRecovery({
    brewing: machine.value?.state.state === 'espresso',
    workflowIsRinse: isRinseWorkflow(workflow.value),
    armedAt: saved?.armedAt ?? null,
    now: Date.now(),
  });
  if (action === 'adopt') armRinse(saved!.armedAt!);
  else if (action === 'restore') await restoreAfterRinse();
  else if (action === 'forget') await api.storeDelete(RINSE_KEY).catch(() => undefined);
}

export function report(error: unknown): void {
  lastError.value = error instanceof Error ? error.message : String(error);
  console.error(error);
}
