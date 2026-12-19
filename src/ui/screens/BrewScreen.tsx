import { servedByDecaid } from '../../api/gateway';
import { adviceLabel, type SlurryCheck } from '../../domain/advice';
import { dispensedMl, projectStop, type Sample } from '../../domain/metrics';
import { phaseAt, stopConditionMismatch, withStopWeight } from '../../domain/profile';
import { temperatureReading } from '../../domain/machine';
import { isRinseWorkflow, RINSE_MAX_G, RINSE_MIN_G } from '../../domain/rinse';
import { sameCoffee } from '../../domain/coffee';
import type { ComponentChildren } from 'preact';
import {
  brewInputs,
  cancelRinse,
  isFilter3Loaded,
  lastBrew,
  loadFilter3,
  machine,
  machineInfo,
  machineMode,
  memory,
  phases,
  prefs,
  retry,
  reviewOpen,
  changeRinseAmount,
  rinseStage,
  scale,
  scaleConnected,
  session,
  setBrewInputs,
  slurryAnswer,
  startBrew,
  startRinse,
  stopShot,
  stopWeight,
  tare,
  timeEnd,
  updateWorkflow,
  chooseFrozenOnce,
  readyInS,
  wake,
  waterCheck,
  workflow,
} from '../../state/store';
import { nextAdvice } from '../../state/grind';
import { BrewChart } from '../components/BrewChart';
import { CoffeePicker } from '../components/CoffeePicker';
import { Segmented, Stat, Stepper } from '../components/controls';
import { DropIcon } from '../components/icons';
import { clock, fixed, ratio, readyText } from '../format';
import { showShot } from '../nav';
import { ReviewSheet } from './ReviewSheet';

const HIGH_PRESSURE_BAR = 2.5;
const PROJECTION_FROM = 0.6;

const LIVE_RESERVE_PX = 32;
const READY_RESERVE_PX = 40;

export function BrewScreen() {
  const stage = rinseStage.value;
  const live = session.value && !session.value.finished && session.value.kind !== 'rinse' ? session.value : null;
  const filter3Live = live?.kind === 'filter3';

  return (
    <div class="page stack">
      <Banners />
      {stage !== 'idle' ? (
        <RinseCard />
      ) : live ? (
        <>
          <LiveBar />
          <div class="card chart-card">
            <BrewChart
              samples={live.samples}
              phases={filter3Live ? phases.value : []}
              stopWeight={filter3Live ? stopWeight.value : 0}
              timeEnd={filter3Live ? timeEnd.value : 0}
              currentFrame={machine.value?.profileFrame ?? null}
              reserveBelow={LIVE_RESERVE_PX}
            />
          </div>
        </>
      ) : (
        <div class="brew-grid">
          <div class="stack">
            <ReadyCard />
            <LastBrewCaption />
          </div>
          <div class="stack">
            <div class="card chart-card">
              <BrewChart
                samples={lastBrew.value?.samples ?? []}
                phases={phases.value}
                stopWeight={stopWeight.value}
                timeEnd={timeEnd.value}
                reserveBelow={READY_RESERVE_PX}
              />
            </div>
          </div>
        </div>
      )}
      {reviewOpen.value && lastBrew.value ? <ReviewSheet /> : null}
    </div>
  );
}

function Banners() {
  const wf = workflow.value;
  const mode = machineMode.value;
  const idle = rinseStage.value === 'idle';
  const mismatch = wf && isFilter3Loaded.value ? stopConditionMismatch(wf) : null;

  if (mode === 'offline') {
    return (
      <div class="banner bad">
        <span class="grow">Can't reach Decaid.{servedByDecaid() ? '' : ' Check the address in Settings.'}</span>
        <button class="btn" onClick={retry}>
          Retry
        </button>
      </div>
    );
  }
  if (wf && idle && !isFilter3Loaded.value && !isRinseWorkflow(wf)) {
    return (
      <div class="banner warn">
        <span class="grow">
          <strong>{wf.profile.title}</strong> is loaded.
        </span>
        <button class="btn primary" onClick={() => void loadFilter3()}>
          Load Filter3
        </button>
      </div>
    );
  }
  if (wf && mismatch && idle) {
    return (
      <div class="banner warn">
        <span class="grow num">
          Stop weight is {mismatch.contextTargetYield || 0} g, not {mismatch.profileTargetWeight} g.
        </span>
        <button class="btn primary" onClick={() => void updateWorkflow(withStopWeight(wf, mismatch.profileTargetWeight))}>
          Use {mismatch.profileTargetWeight} g
        </button>
      </div>
    );
  }
  return null;
}

function RinseAmountRow(props: { children: ComponentChildren; disabled?: boolean }) {
  const amount = prefs.value.rinse.amountG;
  return (
    <div class="rinse-row">
      <button
        class="btn large"
        aria-label="Less rinse water"
        disabled={props.disabled || amount <= RINSE_MIN_G}
        onClick={() => void changeRinseAmount(-1)}
      >
        −
      </button>
      {props.children}
      <button
        class="btn large"
        aria-label="More rinse water"
        disabled={props.disabled || amount >= RINSE_MAX_G}
        onClick={() => void changeRinseAmount(1)}
      >
        +
      </button>
    </div>
  );
}

function RinseButton() {
  return (
    <RinseAmountRow>
      <button class="btn large grow" disabled={!waterCheck.value.canRinse} onClick={() => void startRinse()}>
        <DropIcon /> Rinse <span class="num">{prefs.value.rinse.amountG} g</span>
      </button>
    </RinseAmountRow>
  );
}

function RinseStats(props: { amount: number; running: boolean }) {
  const samples = props.running && session.value?.kind === 'rinse' ? session.value.samples : [];
  const water = Math.round(dispensedMl(samples));
  const weight = scaleConnected.value ? (scale.value?.weight ?? null) : null;
  const progress = weight != null ? Math.max(0, weight) : water;
  return (
    <>
      <div class="row rinse-progress">
        {props.running ? (
          <Stat label="Target" value={props.amount} unit="g" />
        ) : (
          <RinseAmountRow disabled={rinseStage.value !== 'armed'}>
            <Stat label="Target" value={props.amount} unit="g" />
          </RinseAmountRow>
        )}
        {props.running ? <Stat label="Water" value={water} unit="ml" /> : null}
        {props.running ? (
          <Stat label="Cup" value={weight == null ? '–' : Math.max(0, weight).toFixed(0)} unit="g" />
        ) : null}
      </div>
      {props.running ? (
        <div class="progress" role="progressbar" aria-valuemin={0} aria-valuemax={props.amount} aria-valuenow={Math.round(progress)}>
          <div style={{ width: `${Math.min(100, (progress / props.amount) * 100)}%` }} />
        </div>
      ) : null}
    </>
  );
}

function RinseCard() {
  const stage = rinseStage.value;
  const amount = prefs.value.rinse.amountG;
  const ghc = machineInfo.value?.GHC ?? true;
  const status: Record<string, string> = {
    loading: 'Preparing rinse…',
    armed: ghc ? 'Press COFFEE to rinse.' : 'Starting…',
    running: 'Rinsing…',
    restoring: 'Back to Filter3…',
    error: "Couldn't switch back to Filter3.",
  };

  return (
    <div class="card stack rinse-card" aria-live="polite">
      <div class="row phase-now">
        <DropIcon />
        Rinse
      </div>
      {stage === 'loading' || stage === 'armed' || stage === 'running' ? (
        <RinseStats amount={amount} running={stage === 'running'} />
      ) : null}
      {status[stage] && stage !== 'running' ? (
        <div class={stage === 'error' ? 'bad-text' : 'muted'}>{status[stage]}</div>
      ) : null}
      {stage === 'armed' ? (
        <button class="btn large block" onClick={() => void cancelRinse()}>
          Cancel
        </button>
      ) : null}
      {stage === 'running' ? (
        <button class="btn stop large block" onClick={() => void cancelRinse()}>
          Stop
        </button>
      ) : null}
      {stage === 'error' ? (
        <button class="btn primary large block" onClick={() => void loadFilter3()}>
          Load Filter3
        </button>
      ) : null}
    </div>
  );
}

function LiveBar() {
  const s = session.value!;
  const filter3 = s.kind === 'filter3';
  const last = s.samples[s.samples.length - 1];
  const weight = scale.value?.weight ?? last?.weight ?? null;
  const elapsed = last?.t ?? 0;
  const target = filter3 ? stopWeight.value : 0;
  const phase = filter3 ? phaseAt(phases.value, machine.value?.profileFrame ?? last?.frame) : null;
  const phaseLeft = phase ? phase.startS + phase.durationS - elapsed : null;
  const peak = s.samples.reduce((m, x) => Math.max(m, x.pressure), 0);
  const checkAt = prefs.value.slurryCheckS;

  return (
    <div class="card live-bar">
      <div class="live-stat">
        <span class="live-value num">{weight == null ? '–' : weight.toFixed(0)}</span>
        <span class="live-unit num">{target > 0 ? `/ ${target} g` : 'g'}</span>
      </div>
      <div class="live-stat">
        <span class="live-value num">{clock(elapsed)}</span>
      </div>
      {phase ? (
        <div class="live-phase">
          <span class="phase-now">{phase.name}</span>
          {phaseLeft != null && phaseLeft > 0 ? <span class="muted num">{clock(phaseLeft)} left</span> : null}
        </div>
      ) : null}
      <div class="live-notes">
        {filter3 ? (
          <Projection samples={s.samples} elapsed={elapsed} weight={weight} target={target} end={timeEnd.value} />
        ) : null}
        {peak > HIGH_PRESSURE_BAR ? <span class="chip warn">High pressure: bed may be clogging</span> : null}
      </div>
      <button class="btn stop live-stop" onClick={() => void stopShot()}>
        Stop
      </button>
      {filter3 && checkAt > 0 && elapsed >= checkAt ? <SlurryCheckPrompt checkAt={checkAt} /> : null}
    </div>
  );
}

function Projection(props: { samples: Sample[]; elapsed: number; weight: number | null; target: number; end: number }) {
  if (props.end <= 0 || props.elapsed < props.end * PROJECTION_FROM) return null;
  const projection = projectStop(props.elapsed, props.weight, recentDrain(props.samples), props.target, props.end);
  if (projection.likely === 'weight' && projection.weightEtaS != null) {
    return <div class="muted num">Done ~{clock(projection.weightEtaS)}</div>;
  }
  if (projection.likely === 'time' && props.target > 0) {
    return (
      <div class="warn-text num">
        Ends {clock(props.end)}, short of {props.target} g
      </div>
    );
  }
  return null;
}

const SLURRY_TEXT: Record<SlurryCheck, string> = { low: 'Low', ok: 'OK', high: 'High' };

function SlurryCheckPrompt({ checkAt }: { checkAt: number }) {
  const answer = slurryAnswer.value;
  if (answer) return <div class="muted">Slurry: {SLURRY_TEXT[answer]}</div>;
  const rao = checkAt >= 60;
  return (
    <div class="banner stack slurry-prompt">
      <div>
        <strong>Slurry check</strong>
        <div class="small muted">{rao ? 'About halfway up is right.' : '2–4 cm of water above the grounds.'}</div>
      </div>
      <Segmented<SlurryCheck>
        block
        label="Slurry level"
        value={null}
        options={[
          { value: 'low', label: 'Low' },
          { value: 'ok', label: rao ? 'Halfway' : 'Right' },
          { value: 'high', label: 'High' },
        ]}
        onChange={(v) => (slurryAnswer.value = v)}
      />
    </div>
  );
}

function ReadyCard() {
  const mode = machineMode.value;
  const filter3 = isFilter3Loaded.value;
  const weight = scaleConnected.value && scale.value ? scale.value.weight : null;

  return (
    <div class="card stack">
      <div class="row spread">
        <div class="hero">
          <span class="value medium num">{weight == null ? '–' : weight.toFixed(1)}</span>
          <span class="unit">g</span>
        </div>
        <button class="btn" disabled={!scaleConnected.value} onClick={() => void tare()}>
          Tare
        </button>
      </div>
      <BrewInputs />
      {filter3 ? <StartPrompt /> : null}
      {filter3 && mode === 'ready' ? <RinseButton /> : null}
    </div>
  );
}

function StartPrompt() {
  const mode = machineMode.value;
  const snap = machine.value;
  const heat = snap ? temperatureReading(snap) : null;
  const ghc = machineInfo.value?.GHC ?? true;
  const water = waterCheck.value;

  switch (mode) {
    case 'ready':
      if (!water.canBrew) {
        return (
          <div class="start-prompt bad-text">
            Not enough water to finish a brew: about {water.shortMl} ml short. Refill the tank.
          </div>
        );
      }
      return ghc ? (
        <div class="start-prompt">Press COFFEE to start</div>
      ) : (
        <button class="btn primary large block" onClick={() => void startBrew()}>
          Start
        </button>
      );
    case 'asleep':
      return (
        <div class="row spread start-prompt">
          <span>Asleep</span>
          <button class="btn" onClick={() => void wake()}>
            Wake
          </button>
        </div>
      );
    case 'heating':
      return (
        <div class="start-prompt stack num">
          <span>{readyInS.value != null ? `Heating · ${readyText(readyInS.value)}` : 'Heating'}</span>
          <span class="small muted">
            Group {fixed(heat?.now, 0)}°{heat?.target != null ? ` / ${fixed(heat.target, 0)}°` : ''}
          </span>
        </div>
      );
    case 'attention':
      return <div class="start-prompt bad-text">Refill the water tank.</div>;
    case 'busy':
      return <div class="start-prompt muted">Busy</div>;
    default:
      return null;
  }
}

export function BrewInputs() {
  const inputs = brewInputs.value;
  const p = prefs.value;
  const grind = Number.parseFloat(inputs.grindSetting);
  const digits = p.grindStep < 1 ? 1 : 0;
  const pending = memory.value.oneOff;
  const oneOff = pending != null && sameCoffee(pending.coffeeName, inputs.coffeeName);
  const backTo = oneOff ? pending.restore.coffeeName : inputs.coffeeName;

  return (
    <div class="list inset">
      <div class="list-row">
        <span>
          <span class="label">Coffee</span>
          {oneOff ? <div class="hint">Frozen · this brew only</div> : null}
        </span>
        <CoffeePicker
          value={inputs.coffeeName}
          onChange={(name) => void setBrewInputs({ coffeeName: name })}
          onFrozen={(name) => void chooseFrozenOnce(name)}
          frozenNote={`For the next brew only, then back to ${backTo || 'no coffee'}.`}
        />
      </div>
      <div class="list-row">
        <span>
          <span class="label">Dose</span>
          {stopWeight.value > 0 ? <div class="hint num">{ratio(stopWeight.value, inputs.doseG)}</div> : null}
        </span>
        <Stepper
          label="dose"
          value={inputs.doseG}
          step={0.1}
          min={10}
          max={40}
          unit="g"
          onChange={(v) => void setBrewInputs({ doseG: v })}
        />
      </div>
      <div class="list-row">
        <span class="label">Grind</span>
        <Stepper
          label="grind"
          value={Number.isFinite(grind) ? grind : null}
          step={p.grindStep}
          min={0}
          digits={digits}
          onChange={(v) => void setBrewInputs({ grindSetting: v.toFixed(digits) })}
        />
      </div>
    </div>
  );
}

function LastBrewCaption() {
  const last = lastBrew.value;
  if (!last) return null;
  const ctx = last.workflow.context ?? {};
  const a = last.annotations ?? {};
  const m = last.metrics;
  const stars = a.enjoyment ? Math.round(a.enjoyment / 2) : 0;
  const cup = a.actualYield ?? m.finalWeightG;
  const time = new Date(last.timestamp).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const recipe = [
    ctx.targetDoseWeight ? `${ctx.targetDoseWeight.toFixed(1)} g` : null,
    ctx.grinderSetting ? `grind ${ctx.grinderSetting}` : null,
    cup != null ? `${cup.toFixed(0)} g in ${clock(m.brewTimeS)}` : clock(m.brewTimeS),
  ].filter(Boolean);
  const rating = [stars > 0 ? '★'.repeat(stars) : null, a.drinkTds ? `TDS ${a.drinkTds.toFixed(2)}` : null].filter(Boolean);
  const advice = nextAdvice.value;
  const showAdvice = advice != null && advice.direction !== 'keep';

  return (
    <button class="last-brew link-row" onClick={() => showShot(last.shotId)}>
      <div class="label">
        Last brew · {time}
        {m.waterOnly ? ' · water only' : ''}
      </div>
      <div class="num">{recipe.join(' · ')}</div>
      {rating.length ? <div class="num">{rating.join(' · ')}</div> : null}
      {showAdvice ? <div class="advice">{adviceLabel(advice!)}</div> : null}
    </button>
  );
}

function recentDrain(samples: Sample[]): number | null {
  const last = samples[samples.length - 1];
  if (!last) return null;
  const window = samples.filter((s) => s.t >= last.t - 10 && s.weightFlow != null);
  if (window.length === 0) return null;
  return window.reduce((sum, s) => sum + (s.weightFlow ?? 0), 0) / window.length;
}
