import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ShotRecord } from '../../api/types';
import type { SlurryCheck, TasteTag } from '../../domain/advice';
import { computeMetrics, samplesFrom, type BrewMetrics, type StopKind } from '../../domain/metrics';
import { FILTER3_TITLE, num, phasesOf, stopWeightOf, timeEndS } from '../../domain/profile';
import { refreshNextGrind } from '../../state/grind';
import { client, lastBrew, prefs, report } from '../../state/store';
import { BrewChart } from '../components/BrewChart';
import { clock, fixed, ratio } from '../format';
import { openShotId } from '../nav';
import { ReviewForm, saveReview, StopBadge, type ReviewDraft } from './ReviewSheet';

const PAGE = 30;

interface StoredFilter3 extends Partial<BrewMetrics> {
  slurry?: SlurryCheck | null;
  taste?: TasteTag[];
}

function stored(shot: ShotRecord): StoredFilter3 | null {
  const extras = shot.annotations?.extras as { filter3?: StoredFilter3 } | null | undefined;
  return extras?.filter3 ?? null;
}

function stopKind(shot: ShotRecord): StopKind | undefined {
  return stored(shot)?.stopReason;
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(today) - startOf(d)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  });
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function HistoryScreen() {
  const [items, setItems] = useState<ShotRecord[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const selected = openShotId.value;

  const load = async (offset: number) => {
    setLoading(true);
    try {
      const page = await client.value.shots({ limit: PAGE, offset, profileTitle: FILTER3_TITLE });
      setItems((prev) => (offset === 0 ? page.items : [...prev, ...page.items]));
      setTotal(page.total);
    } catch (error) {
      report(error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!selected) void load(0);
  }, [selected]);

  const hasMore = total != null && items.length < total;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || loading) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void load(items.length);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loading, items.length, selected]);

  if (selected) return <ShotDetail id={selected} onBack={() => (openShotId.value = null)} />;

  const groups: { day: string; shots: ShotRecord[] }[] = [];
  for (const shot of items) {
    const day = dayLabel(shot.timestamp);
    const group = groups[groups.length - 1];
    if (group?.day === day) group.shots.push(shot);
    else groups.push({ day, shots: [shot] });
  }

  return (
    <div class="page list-width">
      <h1 class="page-title">History</h1>
      {total === 0 ? <div class="list empty-state">No brews yet</div> : null}
      {groups.map((group) => (
        <section key={group.day}>
          <h2 class="day-header">{group.day}</h2>
          <div class="list">
            {group.shots.map((shot) => (
              <HistoryRow key={shot.id} shot={shot} onOpen={() => (openShotId.value = shot.id)} />
            ))}
          </div>
        </section>
      ))}
      <div ref={sentinel} class="list-footer center">
        {loading ? 'Loading…' : null}
      </div>
    </div>
  );
}

function HistoryRow({ shot, onOpen }: { shot: ShotRecord; onOpen(): void }) {
  const f = stored(shot);
  const a = shot.annotations ?? {};
  const ctx = shot.workflow.context ?? {};
  const dose = a.actualDoseWeight || ctx.targetDoseWeight || null;
  const yieldG = a.actualYield ?? f?.finalWeightG ?? null;
  const stars = a.enjoyment ? Math.round(a.enjoyment / 2) : 0;
  const stop = stopKind(shot);

  return (
    <button class="history-row" onClick={onOpen}>
      <span class="num strong">{timeLabel(shot.timestamp)}</span>
      <span class="ellipsis">
        {ctx.coffeeName ?? ''}
        {ctx.grinderSetting ? <div class="small muted num">grind {ctx.grinderSetting}</div> : null}
      </span>
      <span class="num">
        {yieldG != null ? `${fixed(yieldG, 0)} g` : ''}
        {yieldG != null && dose ? <span class="muted"> · {ratio(yieldG, dose)}</span> : null}
      </span>
      <span class="num hide-narrow">
        {f?.brewTimeS ? clock(f.brewTimeS) : ''}
        {stop === 'time' ? (
          <div>
            <span class="badge">On time</span>
          </div>
        ) : null}
      </span>
      <span class="num hide-narrow right">
        {stars > 0 ? <span class="stars-text">{'★'.repeat(stars)}</span> : null}
        {a.drinkTds ? <div class="small muted">TDS {fixed(a.drinkTds, 2)}</div> : null}
      </span>
    </button>
  );
}

function ShotDetail({ id, onBack }: { id: string; onBack(): void }) {
  const [shot, setShot] = useState<ShotRecord | null>(null);
  const [draft, setDraft] = useState<ReviewDraft | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void client.value
      .shot(id)
      .then((s) => {
        setShot(s);
        const a = s.annotations ?? {};
        const f = stored(s);
        const ctx = s.workflow.context ?? {};
        setDraft({
          doseG: a.actualDoseWeight || ctx.targetDoseWeight || prefs.value.defaultDoseG,
          grindSetting: ctx.grinderSetting ?? '',
          coffeeName: ctx.coffeeName ?? '',
          slurry: f?.slurry ?? null,
          tds: a.drinkTds ? String(a.drinkTds) : '',
          stars: a.enjoyment ? Math.round(a.enjoyment / 2) : 0,
          taste: f?.taste ?? [],
          notes: a.espressoNotes ?? '',
        });
      })
      .catch(report);
  }, [id]);

  const stopWeight = shot ? stopWeightOf(shot.workflow) || num(shot.workflow.profile.target_weight) : 0;
  const metrics = useMemo(
    () => (shot ? computeMetrics(shot.measurements ?? [], shot.workflow.profile, stopWeight, shot.stopReason) : null),
    [shot],
  );
  const samples = useMemo(() => samplesFrom(shot?.measurements ?? []), [shot]);
  const cupG = shot?.annotations?.actualYield ?? metrics?.finalWeightG ?? null;

  const save = async () => {
    if (!shot || !draft || !metrics) return;
    setSaving(true);
    try {
      const saved = await saveReview(
        shot.id,
        metrics,
        draft,
        shot.workflow.context?.grinderModel ?? prefs.value.grinderModel,
        null,
        cupG,
      );
      void refreshNextGrind(draft.coffeeName).catch(report);
      const last = lastBrew.value;
      if (last?.shotId === shot.id) {
        lastBrew.value = {
          ...last,
          annotations: { ...(last.annotations ?? {}), ...saved.annotations },
          workflow: { ...last.workflow, context: { ...(last.workflow.context ?? {}), ...saved.context } },
        };
      }
      onBack();
    } catch (error) {
      report(error);
    } finally {
      setSaving(false);
    }
  };

  const date = shot
    ? new Date(shot.timestamp).toLocaleString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '';

  return (
    <div class="page stack">
      <div class="row">
        <button class="btn plain" onClick={onBack}>
          ‹ History
        </button>
        <h1 class="page-title grow detail-title">{date}</h1>
        {metrics ? <StopBadge kind={metrics.stopReason} /> : null}
      </div>
      {shot && metrics && draft ? (
        <div class="detail-grid">
          <div class="stack">
            <div class="card chart-card">
              <BrewChart
                samples={samples}
                phases={phasesOf(shot.workflow.profile)}
                stopWeight={stopWeight}
                timeEnd={timeEndS(shot.workflow.profile)}
              />
            </div>
            <PhaseCard metrics={metrics} />
          </div>
          <div class="stack">
            <ReviewForm metrics={metrics} cupG={cupG} draft={draft} onChange={setDraft} />
            <button class="btn primary large block" disabled={saving} onClick={() => void save()}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      ) : (
        <div class="muted">Loading…</div>
      )}
    </div>
  );
}

function PhaseCard({ metrics }: { metrics: BrewMetrics }) {
  const phases = Object.entries(metrics.phaseWeights);
  return (
    <div class="card stack">
      <h2 class="section-title flush">Weight by phase</h2>
      {phases.length > 0 ? (
        <div class="phase-weights">
          {phases.map(([name, w]) => (
            <div key={name}>
              <div class="caption">{name}</div>
              <div class="num strong">{fixed(w, 0)} g</div>
            </div>
          ))}
        </div>
      ) : null}
      <div class="small muted num">
        First drip {metrics.firstDripS != null ? clock(metrics.firstDripS) : '–'}
        {metrics.drainRateWet3 != null
          ? ` · Wet 3 drain ${fixed(metrics.drainRateWet3, 2)} g/s${
              metrics.programmedFlowWet3 != null ? ` (set ${fixed(metrics.programmedFlowWet3, 1)})` : ''
            }`
          : ''}
        {` · Peak ${fixed(metrics.peakPressureBar)} bar`}
      </div>
    </div>
  );
}
