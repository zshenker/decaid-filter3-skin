import { useEffect, useRef, useState } from 'preact/hooks';
import type { SensorInfo } from '../../api/client';
import type { ShotAnnotations, WorkflowContext } from '../../api/types';
import {
  adviceLabel,
  isValidPoint,
  TASTE_TAGS,
  type Advice,
  type BrewPoint,
  type BrewSignals,
  type SlurryCheck,
  type TasteTag,
} from '../../domain/advice';
import { sameCoffee } from '../../domain/coffee';
import { currentCupG } from '../../domain/settle';
import { extractionYield, tdsBand, type BrewMetrics, type StopKind } from '../../domain/metrics';
import { adviceFor, beanPoints, rememberNextGrind } from '../../state/grind';
import {
  brewInputs,
  client,
  cupWatch,
  findPersistedShotId,
  lastBrew,
  loadRecentCoffees,
  prefs,
  report,
  reviewOpen,
  setBrewInputs,
  slurryAnswer,
  reviewSaved,
} from '../../state/store';
import { findRefractometer, measureTds, watchTds } from '../../state/tds';
import { CoffeePicker } from '../components/CoffeePicker';
import { Segmented, Sheet, Stars, Stat, Stepper } from '../components/controls';
import { clock, fixed, ratio } from '../format';

const SENSOR_POLL_MS = 5000;

export interface ReviewDraft {
  doseG: number;
  grindSetting: string;
  coffeeName: string;
  slurry: SlurryCheck | null;
  tds: string;
  stars: number;
  taste: TasteTag[];
  notes: string;
}

export function ReviewSheet() {
  const last = lastBrew.value!;
  const ctx = last.workflow.context ?? {};
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<ReviewDraft>(() => ({
    doseG: ctx.targetDoseWeight && ctx.targetDoseWeight > 0 ? ctx.targetDoseWeight : brewInputs.value.doseG,
    grindSetting: ctx.grinderSetting ?? brewInputs.value.grindSetting,
    coffeeName: ctx.coffeeName ?? brewInputs.value.coffeeName,
    slurry: slurryAnswer.value,
    tds: '',
    stars: 0,
    taste: [],
    notes: '',
  }));
  const [history, setHistory] = useState<BrewPoint[]>([]);
  useEffect(() => {
    void beanPoints(draft.coffeeName, last.shotId)
      .then(setHistory)
      .catch(() => setHistory([]));
  }, [draft.coffeeName]);
  const at = Date.parse(last.timestamp);
  const watching = cupWatch.value?.brewTimestamp === last.timestamp ? cupWatch.value.watch : null;
  const cupG = (watching ? currentCupG(watching) : null) ?? last.metrics.finalWeightG;
  const draining = watching != null && watching.result == null;
  const points = withDraftPoint(history, cupG, draft, at);
  const grind = Number.parseFloat(draft.grindSetting);
  const signals = signalsFrom(last.metrics, draft);
  const advice = adviceFor(points, Number.isFinite(grind) ? grind : null, signals);
  const waterOnly = last.metrics.waterOnly;

  const done = async () => {
    setSaving(true);
    try {
      const id = last.shotId ?? (await findPersistedShotId());
      if (!id) throw new Error("Couldn't find this brew in Decaid's history.");
      const grinder = ctx.grinderModel ?? prefs.value.grinderModel;
      const stillBrewing = sameCoffee(ctx.coffeeName, brewInputs.value.coffeeName);
      const saved = await saveReview(id, last.metrics, draft, grinder, waterOnly ? null : advice, cupG);
      const changed = {
        coffeeName: draft.coffeeName !== (ctx.coffeeName ?? '') ? draft.coffeeName : undefined,
        doseG: draft.doseG !== ctx.targetDoseWeight ? draft.doseG : undefined,
        grindSetting: draft.grindSetting !== (ctx.grinderSetting ?? '') ? draft.grindSetting : undefined,
      };
      if (stillBrewing && Object.values(changed).some((v) => v !== undefined)) await setBrewInputs(changed);
      if (stillBrewing && !waterOnly) await rememberNextGrind(draft.coffeeName, Number.isFinite(grind) ? grind : null, points, signals);
      lastBrew.value = {
        ...last,
        shotId: id,
        annotations: { ...(last.annotations ?? {}), ...saved.annotations },
        workflow: { ...last.workflow, context: { ...ctx, ...saved.context } },
      };
      reviewSaved(last.timestamp);
      reviewOpen.value = false;
      void loadRecentCoffees();
    } catch (error) {
      report(error);
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      label="How was it?"
      footer={
        <>
          {waterOnly ? (
            <span class="grow muted">Water only: no grind advice</span>
          ) : (
            <span class="grow advice" title={advice.reasons.join(' · ')}>
              {adviceLabel(advice)}
            </span>
          )}
          {failed ? (
            <button class="btn" onClick={() => (reviewOpen.value = false)}>
              Close
            </button>
          ) : null}
          <button class="btn primary large" disabled={saving} onClick={() => void done()}>
            {saving ? 'Saving…' : 'Done'}
          </button>
        </>
      }
    >
      <div class="row spread review-head">
        <h2 class="page-title">How was it?</h2>
        <StopBadge kind={last.metrics.stopReason} />
      </div>
      {waterOnly ? (
        <p class="muted water-only">
          No coffee detected: the cup caught the prewet water straight away. This run won't count towards grind advice.
        </p>
      ) : null}
      <ReviewForm metrics={last.metrics} cupG={cupG} draining={draining} draft={draft} onChange={setDraft} autoFocus />
    </Sheet>
  );
}

export function StopBadge({ kind }: { kind: StopKind | undefined }) {
  if (kind === 'time') return <span class="badge">Ended on time</span>;
  if (kind === 'manual') return <span class="badge">Stopped by hand</span>;
  return null;
}

export function signalsFrom(metrics: BrewMetrics, draft: Pick<ReviewDraft, 'slurry' | 'taste'>): BrewSignals {
  return {
    weightAt100S: metrics.weightAt100S,
    timeToStopWeightS: metrics.timeToStopWeightS,
    stopReason: metrics.stopReason,
    slurry: draft.slurry,
    taste: draft.taste,
  };
}

function withDraftPoint(history: BrewPoint[], cupG: number | null, draft: ReviewDraft, at: number): BrewPoint[] {
  const point = {
    at,
    grind: Number.parseFloat(draft.grindSetting),
    ey: extractionYield(Number.parseFloat(draft.tds), cupG ?? 0, draft.doseG),
  };
  return isValidPoint(point) ? [...history, point] : history;
}

function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function ReviewForm(props: {
  metrics: BrewMetrics;
  cupG: number | null;
  draining?: boolean;
  draft: ReviewDraft;
  onChange(draft: ReviewDraft): void;
  autoFocus?: boolean;
}) {
  const { metrics, draft, onChange } = props;
  const set = <K extends keyof ReviewDraft>(key: K, value: ReviewDraft[K]) => onChange({ ...draft, [key]: value });
  const cupG = props.cupG;
  const ey = extractionYield(Number.parseFloat(draft.tds), cupG ?? 0, draft.doseG);
  const band = tdsBand(draft.doseG, cupG ?? 0);
  const [editing, setEditing] = useState(false);
  const [sensor, setSensor] = useState<SensorInfo | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const grind = Number.parseFloat(draft.grindSetting);
  const step = prefs.value.grindStep;
  const digits = step < 1 ? 1 : 0;

  const latest = useRef(props);
  latest.current = props;
  const [fromR2, setFromR2] = useState(false);

  useEffect(() => {
    if (sensor) return;
    let cancelled = false;
    const look = () =>
      void findRefractometer(client.value).then((found) => {
        if (!cancelled && found) setSensor(found);
      });
    look();
    const timer = setInterval(look, SENSOR_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [sensor]);

  useEffect(() => {
    if (!sensor) return;
    const handle = watchTds(client.value, sensor.id, (tds) => {
      latest.current.onChange({ ...latest.current.draft, tds: tds.toFixed(2) });
      setFromR2(true);
    });
    return () => handle.close();
  }, [sensor?.id]);

  const measure = async () => {
    if (!sensor) return;
    setMeasuring(true);
    try {
      const tds = await measureTds(client.value, sensor.id);
      latest.current.onChange({ ...latest.current.draft, tds: tds.toFixed(2) });
      setFromR2(true);
    } catch (error) {
      report(error);
    } finally {
      setMeasuring(false);
    }
  };

  const summary = [
    draft.coffeeName || null,
    `${draft.doseG.toFixed(1)} g`,
    draft.grindSetting ? `grind ${draft.grindSetting}` : null,
  ].filter(Boolean);

  return (
    <div class="stack">
      <Stars value={draft.stars} onChange={(v) => set('stars', v)} autoFocus={props.autoFocus} />

      <div class="stat-grid three">
        <Stat label={props.draining ? 'Yield · draining' : 'Yield'} value={fixed(cupG, 0)} unit="g" />
        <Stat label="Time" value={clock(metrics.brewTimeS)} />
        <Stat label="Ratio" value={ratio(cupG, draft.doseG)} />
      </div>

      <div class="list">
        {editing ? (
          <>
            <div class="list-row">
              <span class="label">Coffee</span>
              <CoffeePicker value={draft.coffeeName} onChange={(v) => set('coffeeName', v)} />
            </div>
            <div class="list-row">
              <span class="label">Dose</span>
              <Stepper label="dose" value={draft.doseG} step={0.1} min={5} max={40} unit="g" onChange={(v) => set('doseG', v)} />
            </div>
            <div class="list-row">
              <span class="label">Grind</span>
              <Stepper
                label="grind"
                value={Number.isFinite(grind) ? grind : null}
                step={step}
                min={0}
                digits={digits}
                onChange={(v) => set('grindSetting', v.toFixed(digits))}
              />
            </div>
          </>
        ) : (
          <div class="list-row">
            <span class="ellipsis num">{summary.join(' · ')}</span>
            <button class="btn plain" onClick={() => setEditing(true)}>
              Edit
            </button>
          </div>
        )}
        {prefs.value.slurryCheckS > 0 || draft.slurry ? (
          <div class="list-row">
            <span class="label">Slurry</span>
            <Segmented<SlurryCheck>
              label="Slurry"
              value={draft.slurry}
              options={[
                { value: 'low', label: 'Low' },
                { value: 'ok', label: 'Halfway' },
                { value: 'high', label: 'High' },
              ]}
              onChange={(v) => set('slurry', draft.slurry === v ? null : v)}
            />
          </div>
        ) : null}
        <div class="list-row">
          <span>
            <span class="label">TDS</span>
            <div class="hint num">
              {ey != null ? `${fromR2 ? 'R2 · ' : ''}EY ${ey.toFixed(1)} %` : band ? `Aim ${band[0].toFixed(2)}–${band[1].toFixed(2)}` : ''}
            </div>
          </span>
          <span class="row">
            {sensor ? (
              <button class="btn" disabled={measuring} onClick={() => void measure()}>
                {measuring ? 'Measuring…' : 'Measure'}
              </button>
            ) : null}
            <input
              class="field inline num"
              inputMode="decimal"
              aria-label="TDS"
              placeholder="%"
              value={draft.tds}
              onInput={(e) => {
                setFromR2(false);
                set('tds', (e.target as HTMLInputElement).value);
              }}
            />
          </span>
        </div>
      </div>

      <div class="chips" role="group" aria-label="Taste">
        {TASTE_TAGS.map((tag) => (
          <button
            type="button"
            key={tag}
            class="chip-toggle"
            aria-pressed={draft.taste.includes(tag)}
            onClick={() =>
              set('taste', draft.taste.includes(tag) ? draft.taste.filter((t) => t !== tag) : [...draft.taste, tag])
            }
          >
            {sentenceCase(tag)}
          </button>
        ))}
      </div>
      <textarea
        class="field"
        rows={1}
        aria-label="Notes"
        placeholder="Notes"
        value={draft.notes}
        onInput={(e) => set('notes', (e.target as HTMLTextAreaElement).value)}
      />
    </div>
  );
}

export async function saveReview(
  shotId: string,
  metrics: BrewMetrics,
  draft: ReviewDraft,
  grinderModel: string,
  advice: Advice | null,
  cupG: number | null,
): Promise<{ annotations: ShotAnnotations; context: WorkflowContext }> {
  const tds = Number.parseFloat(draft.tds);
  const ey = extractionYield(tds, cupG ?? 0, draft.doseG);
  const annotations: ShotAnnotations = {
    actualDoseWeight: draft.doseG,
    actualYield: cupG,
    drinkTds: Number.isFinite(tds) && tds > 0 ? tds : null,
    drinkEy: ey,
    enjoyment: draft.stars > 0 ? draft.stars * 2 : null,
    espressoNotes: draft.notes.trim() || null,
    extras: {
      filter3: {
        ...metrics,
        slurry: draft.slurry,
        taste: draft.taste,
        ...(advice
          ? {
              advice: {
                direction: advice.direction,
                steps: advice.steps,
                confidence: advice.confidence,
                predictedEy: advice.predictedEy,
                source: advice.source,
              },
            }
          : {}),
      },
    },
  };
  const context: WorkflowContext = {
    coffeeName: draft.coffeeName || null,
    grinderSetting: draft.grindSetting || null,
    grinderModel,
    targetDoseWeight: draft.doseG,
  };
  await client.value.updateShot(shotId, { annotations, workflow: { context } as never });
  return { annotations, context };
}
