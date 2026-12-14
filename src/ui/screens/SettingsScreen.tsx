import { useEffect, useState } from 'preact/hooks';
import type { Profile } from '../../api/types';
import { saveGatewayHost, servedByDecaid } from '../../api/gateway';
import { isFilter3, num, programmedWaterMl, timeEndS, updateStep, withStopWeight } from '../../domain/profile';
import { filter3StartTempC } from '../../domain/rinse';
import { DEFAULT_FULL_MM, levelToMl } from '../../domain/water';
import { gatewayHost, prefs, savePrefs, start, stopWeight, updateWorkflow, waterLevels, workflow } from '../../state/store';
import type { Prefs } from '../../state/prefs';
import { Segmented, Stepper } from '../components/controls';
import { bcSync } from '../../state/bcsync';
import { bcSyncLine, clock } from '../format';

export function SettingsScreen() {
  const p = prefs.value;
  const set = <K extends keyof Prefs>(key: K, value: Prefs[K]) => void savePrefs({ ...p, [key]: value });
  const wf = workflow.value;
  const filter3TempC = wf && isFilter3(wf.profile) ? filter3StartTempC(wf.profile) : null;

  return (
    <div class="page narrow">
      <h1 class="page-title">Settings</h1>

      <section class="list-group">
        <h2 class="section-title">Brewing</h2>
        <div class="list">
          <div class="list-row">
            <span class="label">Grinder</span>
            <input
              class="field short"
              aria-label="Grinder"
              value={p.grinderModel}
              onChange={(e) => set('grinderModel', (e.target as HTMLInputElement).value)}
            />
          </div>
          <div class="list-row">
            <span class="label">Grind step</span>
            <Segmented
              label="Grind step"
              value={p.grindStep}
              options={[
                { value: 0.1, label: '0.1' },
                { value: 0.5, label: '0.5' },
                { value: 1, label: '1' },
              ]}
              onChange={(v) => set('grindStep', v)}
            />
          </div>
          <div class="list-row">
            <span class="label">Slurry check</span>
            <Segmented
              label="Slurry check"
              value={p.slurryCheckS}
              options={[
                { value: 0, label: 'Off' },
                { value: 30, label: '30 s' },
                { value: 100, label: '100 s' },
              ]}
              onChange={(v) => set('slurryCheckS', v)}
            />
          </div>
        </div>
        <p class="list-footer">100 s: about halfway up. 30 s: 2–4 cm of water above the grounds.</p>
      </section>

      <section class="list-group">
        <h2 class="section-title">Rinse</h2>
        <div class="list">
          <div class="list-row">
            <span class="label">Amount</span>
            <Stepper
              label="rinse amount"
              value={p.rinse.amountG}
              step={10}
              min={20}
              max={200}
              digits={0}
              unit="g"
              onChange={(v) => set('rinse', { ...p.rinse, amountG: v })}
            />
          </div>
          <div class="list-row">
            <span>
              <span class="label">Temperature</span>
              {p.rinse.matchFilter3Temp ? (
                <div class="hint num">{filter3TempC == null ? `${p.rinse.temperatureC}° until Filter3 loads` : `${filter3TempC}°`}</div>
              ) : null}
            </span>
            <Segmented<'match' | 'set'>
              label="Rinse temperature"
              value={p.rinse.matchFilter3Temp ? 'match' : 'set'}
              options={[
                { value: 'match', label: 'Filter3 start' },
                { value: 'set', label: 'Set' },
              ]}
              onChange={(v) => set('rinse', { ...p.rinse, matchFilter3Temp: v === 'match' })}
            />
          </div>
          {p.rinse.matchFilter3Temp ? null : (
            <div class="list-row">
              <span class="label">Rinse at</span>
              <Stepper
                label="rinse temperature"
                value={p.rinse.temperatureC}
                step={1}
                min={70}
                max={100}
                digits={0}
                unit="°"
                onChange={(v) => set('rinse', { ...p.rinse, temperatureC: v })}
              />
            </div>
          )}
        </div>
        <p class="list-footer">Rinsing at Filter3's starting temperature means the machine doesn't have to cool down or heat up between the rinse and the brew.</p>
      </section>

      <BeanconquerorSection />

      <section class="list-group">
        <h2 class="section-title">Water tank</h2>
        <div class="list">
          <div class="list-row">
            <span>
              <span class="label">Full tank</span>
              <div class="hint num">
                {levelToMl(p.tankFullMm)} ml
                {waterLevels.value ? ` · now ${levelToMl(waterLevels.value.currentLevel)} ml` : ''}
              </div>
            </span>
            <span class="row">
              <button
                class="btn"
                disabled={!waterLevels.value}
                onClick={() => waterLevels.value && set('tankFullMm', Math.round(waterLevels.value.currentLevel))}
              >
                Set to now
              </button>
              <button class="btn plain" disabled={p.tankFullMm === DEFAULT_FULL_MM} onClick={() => set('tankFullMm', DEFAULT_FULL_MM)}>
                Reset
              </button>
            </span>
          </div>
          <div class="list-row">
            <span class="label">Stop a brew without enough water</span>
            <Segmented<'on' | 'off'>
              label="Stop a brew without enough water"
              value={p.stopWhenLowWater ? 'on' : 'off'}
              options={[
                { value: 'off', label: 'Off' },
                { value: 'on', label: 'On' },
              ]}
              onChange={(v) => set('stopWhenLowWater', v === 'on')}
            />
          </div>
        </div>
        <p class="list-footer">
          Fill the tank to the top, wait half a minute for the reading to settle, then tap Set to now. With stopping on, a Filter3 brew that the tank can't finish is stopped
          as soon as COFFEE starts it.
        </p>
      </section>

      <section class="list-group">
        <h2 class="section-title">Appearance</h2>
        <div class="list">
          <div class="list-row">
            <span class="label">Theme</span>
            <Segmented
              label="Theme"
              value={p.theme}
              options={[
                { value: 'system', label: 'System' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
              onChange={(v) => set('theme', v)}
            />
          </div>
        </div>
      </section>

      {!servedByDecaid() ? <GatewaySettings /> : null}

      {wf && isFilter3(wf.profile) ? <ProfileSettings profile={wf.profile} /> : null}
    </div>
  );
}

function ProfileSettings({ profile }: { profile: Profile }) {
  const wf = workflow.value!;
  const [draft, setDraft] = useState(profile);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDraft(profile), [profile]);
  const dirty = JSON.stringify(draft.steps) !== JSON.stringify(profile.steps);

  const field = (index: number, key: 'seconds' | 'flow' | 'temperature', value: string) =>
    setDraft(updateStep(draft, index, { [key]: num(value) }));

  const save = async () => {
    setSaving(true);
    try {
      await updateWorkflow({ profile: draft });
    } catch {
      return;
    } finally {
      setSaving(false);
    }
  };

  return (
    <section class="list-group">
      <h2 class="section-title">Profile</h2>
      <div class="list">
        <div class="list-row">
          <span class="label">Stop at weight</span>
          <Stepper
            label="stop weight"
            value={stopWeight.value}
            step={5}
            min={0}
            max={600}
            digits={0}
            unit="g"
            onChange={(v) => void updateWorkflow(withStopWeight(wf, v)).catch(() => undefined)}
          />
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th scope="col">Step</th>
                <th scope="col">Time (s)</th>
                <th scope="col">Flow (ml/s)</th>
                <th scope="col">Temp (°C)</th>
              </tr>
            </thead>
            <tbody>
              {draft.steps.map((step, i) => (
                <tr key={i}>
                  <th scope="row">{step.name}</th>
                  {(['seconds', 'flow', 'temperature'] as const).map((key) => (
                    <td key={key}>
                      <input
                        class="field num"
                        inputMode="decimal"
                        aria-label={`${step.name} ${key === 'seconds' ? 'time' : key}`}
                        disabled={key === 'flow' && step.pump !== 'flow'}
                        value={key === 'flow' && step.pump !== 'flow' ? '' : String(num(step[key]))}
                        onChange={(e) => field(i, key, (e.target as HTMLInputElement).value)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p class="list-footer num">
        Ends {clock(timeEndS(draft))} · {Math.round(programmedWaterMl(draft))} ml
      </p>
      {dirty ? (
        <div class="sticky-bar">
          <span class="grow small muted">Unsaved changes</span>
          <button class="btn" onClick={() => setDraft(profile)}>
            Revert
          </button>
          <button class="btn primary" disabled={saving} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function GatewaySettings() {
  const [host, setHost] = useState(gatewayHost.value);
  return (
    <section class="list-group">
      <h2 class="section-title">Connection</h2>
      <div class="list">
        <div class="list-row wrap">
          <span class="label">Decaid address</span>
          <span class="row grow-narrow">
            <input
              class="field short"
              aria-label="Decaid address"
              value={host}
              placeholder="192.168.1.20:8080"
              onInput={(e) => setHost((e.target as HTMLInputElement).value)}
            />
            <button
              class="btn primary"
              onClick={() => {
                saveGatewayHost(host);
                gatewayHost.value = host.trim();
                void start();
              }}
            >
              Connect
            </button>
          </span>
        </div>
      </div>
    </section>
  );
}

function BeanconquerorSection() {
  const line = bcSyncLine(bcSync.value);
  return (
    <section class="list-group">
      <h2 class="section-title">Beanconqueror</h2>
      <div class="list">
        <div class="list-row">
          <span>
            <span class="label">{line.title}</span>
            <div class={line.bad ? 'hint bad-text' : 'hint'}>{line.detail}</div>
          </span>
        </div>
      </div>
      <p class="list-footer">
        The iPhone Shortcut sends Beanconqueror's backup here when you close the app. Brews from the last 30 days get
        their coffee, grind, dose, cup weight and TDS; values entered here are never replaced.
      </p>
    </section>
  );
}
