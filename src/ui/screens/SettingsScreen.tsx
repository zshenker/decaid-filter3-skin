import { useEffect, useState } from 'preact/hooks';
import type { Profile } from '../../api/types';
import { saveGatewayHost, servedByDecaid } from '../../api/gateway';
import { isFilter3, num, programmedWaterMl, timeEndS, updateStep, withStopWeight } from '../../domain/profile';
import { filter3StartTempC } from '../../domain/rinse';
import { DEFAULT_FULL_MM, levelToMl } from '../../domain/water';
import {
  brewInputs,
  client,
  gatewayHost,
  prefs,
  savePrefs,
  scale,
  start,
  stopWeight,
  updateWorkflow,
  waterLevels,
  workflow,
} from '../../state/store';
import type { Prefs } from '../../state/prefs';
import { Segmented, Stepper } from '../components/controls';
import { CupHint } from '../components/CupHint';
import { bcSync } from '../../state/bcsync';
import { bcSyncLine, clock } from '../format';
import { machineRow, scaleRows, type DeviceStatus } from '../../domain/devices';
import {
  connectScale,
  decaidSettings,
  deviceBusy,
  deviceList,
  deviceNote,
  disconnectScale,
  forgetScale,
  loadDevices,
  preferredScaleId,
  reconnectMachine,
  scanForScales,
  scanning,
} from '../../state/devices';
import {
  calibration,
  pluginBusy,
  pluginNote,
  pluginRowList,
  setPluginLoaded,
  showCalibration,
  showPlugin,
} from '../../state/plugins';
import { CALIBRATION_PLUGIN } from '../../domain/plugins';
import {
  DEFAULT_LOOK_AHEAD,
  powerModeChoices,
  primaryScale,
  scheduleLine,
  skinChoices,
  sortSchedules,
  validTime,
  type ScalePowerMode,
} from '../../domain/decaidSettings';
import {
  decaidNote,
  loadPresence,
  loadSkins,
  presence,
  saveDecaidSettings,
  savePresence,
  saveSchedule,
  skinList,
} from '../../state/decaid';
import { settingsSection } from '../nav';

const SKIN_ID = 'filter3';

export function SettingsScreen() {
  const p = prefs.value;
  const set = <K extends keyof Prefs>(key: K, value: Prefs[K]) => void savePrefs({ ...p, [key]: value });
  const wf = workflow.value;
  const filter3TempC = wf && isFilter3(wf.profile) ? filter3StartTempC(wf.profile) : null;
  const focus = settingsSection.value;
  useEffect(() => {
    const api = client.value;
    void loadDevices(api);
    void loadPresence(api);
    if (window.decentApp?.switchSkin) void loadSkins(api);
  }, []);
  useEffect(() => {
    if (!focus) return;
    document.getElementById(`settings-${focus}`)?.scrollIntoView({ block: 'start' });
    settingsSection.value = null;
  }, [focus]);

  return (
    <div class="page narrow">
      <h1 class="page-title">Settings</h1>

      <DevicesSection />

      <StopAtWeightSection />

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

      <WakeSleepSection />

      <BeanconquerorSection />

      <PluginsSection />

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

      {wf && isFilter3(wf.profile) ? <ProfileSettings profile={wf.profile} /> : null}

      {!servedByDecaid() ? <GatewaySettings /> : null}

      <DecaidSection />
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
          <span>
            <span class="label">Stop at weight</span>
            <CupHint doseG={brewInputs.value.doseG} />
          </span>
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

const STATUS_TEXT: Record<DeviceStatus, string> = {
  connected: 'Connected',
  connecting: 'Connecting…',
  disconnecting: 'Disconnecting…',
  nearby: 'Nearby',
  remembered: 'Not nearby',
};

function DevicesSection() {
  const api = client.value;
  const busy = deviceBusy.value;
  const rows = scaleRows(deviceList.value, preferredScaleId.value);
  const machine = machineRow(deviceList.value);
  const battery = scale.value?.battery ?? null;
  const looking = scanning.value || busy === 'scan';

  return (
    <section class="list-group" id="settings-devices">
      <h2 class="section-title">Scale & machine</h2>
      <div class="list">
        {machine ? (
          <div class="list-row">
            <span>
              <span class="label">{machine.name}</span>
              <div class="hint">Machine · {STATUS_TEXT[machine.status]}</div>
            </span>
            {machine.status === 'connected' || machine.status === 'connecting' ? null : (
              <button class="btn" disabled={busy != null} onClick={() => void reconnectMachine(api)}>
                Reconnect
              </button>
            )}
          </div>
        ) : null}
        {rows.map((row) => (
          <div class="list-row" key={row.id}>
            <span>
              <span class="label">{row.name}</span>
              {row.preferred ? <span class="badge">Preferred</span> : null}
              {row.auxiliary ? <span class="badge">Helper</span> : null}
              <div class="hint num">
                Scale · {STATUS_TEXT[row.status]}
                {row.status === 'connected' && !row.auxiliary && battery != null ? ` · ${battery}%` : ''}
              </div>
            </span>
            <span class="row">
              {row.canForget ? (
                <button class="btn" disabled={busy != null} onClick={() => void forgetScale(api, row.id)}>
                  Forget
                </button>
              ) : null}
              {row.canDisconnect ? (
                <button class="btn" disabled={busy != null} onClick={() => void disconnectScale(api, row.id)}>
                  {busy === row.id ? 'Disconnecting…' : 'Disconnect'}
                </button>
              ) : null}
              {row.canConnect ? (
                <button class="btn primary" disabled={busy != null} onClick={() => void connectScale(api, row.id)}>
                  {busy === row.id ? 'Connecting…' : 'Connect'}
                </button>
              ) : null}
            </span>
          </div>
        ))}
        <div class="list-row">
          <span class="hint">{looking ? 'Looking for scales…' : rows.length === 0 ? 'No scales found yet' : ''}</span>
          <button class="btn" disabled={looking || busy != null} onClick={() => void scanForScales(api)}>
            {looking ? 'Scanning…' : 'Scan'}
          </button>
        </div>
      </div>
      {deviceNote.value ? (
        <p class="list-footer bad-text" role="alert">
          {deviceNote.value}
        </p>
      ) : null}
      <p class="list-footer">
        Wake the scale, tap Scan, then Connect. The scale you connect becomes the preferred scale, and Decaid reconnects
        it automatically. To switch scales, disconnect the current one first.
      </p>
    </section>
  );
}

const POWER_LABELS: Record<ScalePowerMode, string> = {
  disabled: 'Stay on',
  displayOff: 'Display off',
  disconnect: 'Disconnect',
};

function NoteFor({ where }: { where: 'stop' | 'wake' }) {
  const note = decaidNote.value;
  if (note?.where !== where) return null;
  return (
    <p class="list-footer bad-text" role="alert">
      {note.text}
    </p>
  );
}

function StopAtWeightSection() {
  const settings = decaidSettings.value;
  if (!settings) return null;
  const api = client.value;
  const power = powerModeChoices(primaryScale(deviceList.value), settings.scalePowerMode);
  const lookAhead = settings.weightFlowMultiplier ?? DEFAULT_LOOK_AHEAD;
  return (
    <section class="list-group" id="settings-stopping">
      <h2 class="section-title">Stop at weight</h2>
      <div class="list">
        <div class="list-row">
          <span>
            <span class="label">Look-ahead</span>
            <div class="hint num">{lookAhead === DEFAULT_LOOK_AHEAD ? 'Default' : `Default ${DEFAULT_LOOK_AHEAD.toFixed(1)}`}</div>
          </span>
          <Stepper
            label="Stop-at-weight look-ahead"
            value={lookAhead}
            step={0.1}
            min={0}
            max={3}
            digits={1}
            onChange={(v) => void saveDecaidSettings(api, { weightFlowMultiplier: v })}
          />
        </div>
        <div class="list-row">
          <span class="label">Need a scale to start</span>
          <Segmented<'on' | 'off'>
            label="Need a scale to start"
            value={settings.blockOnNoScale ? 'on' : 'off'}
            options={[
              { value: 'off', label: 'Off' },
              { value: 'on', label: 'On' },
            ]}
            onChange={(v) => void saveDecaidSettings(api, { blockOnNoScale: v === 'on' })}
          />
        </div>
        <div class="list-row wrap">
          <span class="label">Scale when the machine sleeps</span>
          <Segmented<ScalePowerMode>
            label="Scale when the machine sleeps"
            value={power.value}
            options={power.options.map((mode) => ({ value: mode, label: POWER_LABELS[mode] }))}
            onChange={(v) => void saveDecaidSettings(api, { scalePowerMode: v })}
          />
        </div>
      </div>
      <NoteFor where="stop" />
      <p class="list-footer">
        These are Decaid settings, so they apply to every skin, espresso included. A higher look-ahead stops the pour
        sooner to allow for what's still dripping. Needing a scale stops a brew from starting without one.
      </p>
    </section>
  );
}

function WakeSleepSection() {
  const settings = presence.value;
  if (!settings) return null;
  const api = client.value;
  const schedules = sortSchedules(settings.schedules);
  return (
    <section class="list-group" id="settings-wake">
      <h2 class="section-title">Wake & sleep</h2>
      <div class="list">
        {schedules.map((schedule) => (
          <div class="list-row" key={schedule.id}>
            <span>
              <input
                class="field inline num"
                type="time"
                aria-label="Wake time"
                value={schedule.time}
                onChange={(e) => {
                  const time = validTime((e.target as HTMLInputElement).value);
                  if (time && time !== schedule.time) void saveSchedule(api, schedule.id, { time });
                }}
              />
              <div class="hint">{scheduleLine(schedule)}</div>
            </span>
            <Segmented<'on' | 'off'>
              label={`Wake at ${schedule.time}`}
              value={schedule.enabled ? 'on' : 'off'}
              options={[
                { value: 'off', label: 'Off' },
                { value: 'on', label: 'On' },
              ]}
              onChange={(v) => void saveSchedule(api, schedule.id, { enabled: v === 'on' })}
            />
          </div>
        ))}
        <div class="list-row">
          <span class="label">Sleep when idle</span>
          <Segmented<'on' | 'off'>
            label="Sleep when idle"
            value={settings.userPresenceEnabled ? 'on' : 'off'}
            options={[
              { value: 'off', label: 'Off' },
              { value: 'on', label: 'On' },
            ]}
            onChange={(v) => void savePresence(api, { userPresenceEnabled: v === 'on' })}
          />
        </div>
        {settings.userPresenceEnabled ? (
          <div class="list-row">
            <span class="label">Sleep after</span>
            <Stepper
              label="Sleep after"
              value={settings.sleepTimeoutMinutes}
              step={5}
              min={5}
              max={240}
              digits={0}
              unit="min"
              onChange={(v) => void savePresence(api, { sleepTimeoutMinutes: v })}
            />
          </div>
        ) : null}
      </div>
      <NoteFor where="wake" />
      <p class="list-footer">
        {schedules.length === 0
          ? 'No wake times yet. Add one in Streamline under Machine, Wake Schedules. '
          : 'Days and how long the machine stays awake are set in Streamline. '}
        Idle means nobody has touched the tablet or the machine.
      </p>
    </section>
  );
}

function PluginsSection() {
  const rows = pluginRowList.value;
  if (rows.length === 0) return null;
  const cal = calibration.value;
  const busy = pluginBusy.value;
  return (
    <section class="list-group" id="settings-plugins">
      <h2 class="section-title">Plugins</h2>
      <div class="list">
        {rows.map((row) => {
          const isCalibration = row.id === CALIBRATION_PLUGIN;
          const detail = [row.version ? `v${row.version}` : null, row.loaded ? null : 'Off', row.loaded && isCalibration && cal ? cal.text : null]
            .filter(Boolean)
            .join(' · ');
          return (
            <div class="list-row" key={row.id}>
              <span>
                <span class="label">{row.name}</span>
                {detail ? <div class="hint num">{busy === row.id ? 'Working…' : detail}</div> : null}
              </span>
              <span class="row">
                {row.loaded && row.hasPage ? (
                  <button class="btn" onClick={() => (isCalibration ? showCalibration() : showPlugin(row.id, row.name))}>
                    Open
                  </button>
                ) : null}
                <Segmented<'on' | 'off'>
                  label={`${row.name} on or off`}
                  value={row.loaded ? 'on' : 'off'}
                  options={[
                    { value: 'off', label: 'Off' },
                    { value: 'on', label: 'On' },
                  ]}
                  onChange={(v) => {
                    if (busy == null && (v === 'on') !== row.loaded) void setPluginLoaded(row.id, v === 'on');
                  }}
                />
              </span>
            </div>
          );
        })}
      </div>
      {pluginNote.value ? (
        <p class="list-footer bad-text" role="alert">
          {pluginNote.value}
        </p>
      ) : null}
      <p class="list-footer">
        A plugin that's off stays off after a restart. Plugin pages open over the skin; flow calibration closes when a
        brew or rinse starts. A plugin's own settings are in Decaid.
      </p>
    </section>
  );
}

function DecaidSection() {
  const app = window.decentApp;
  const exit = app?.exitToDashboard;
  const switchSkin = app?.switchSkin;
  const skins = skinChoices(skinList.value, SKIN_ID);
  const [target, setTarget] = useState('');
  if (!exit && !switchSkin) return null;
  const chosen = skins.some((s) => s.id === target) ? target : (skins.find((s) => s.id === 'streamline.js') ?? skins[0])?.id ?? '';
  return (
    <section class="list-group">
      <h2 class="section-title">Decaid</h2>
      <div class="list">
        {switchSkin && skins.length > 0 ? (
          <div class="list-row wrap">
            <span class="label">Switch skin</span>
            <span class="row grow-narrow">
              <select
                class="field short"
                aria-label="Skin to switch to"
                value={chosen}
                onChange={(e) => setTarget((e.target as HTMLSelectElement).value)}
              >
                {skins.map((skin) => (
                  <option key={skin.id} value={skin.id}>
                    {skin.name}
                  </option>
                ))}
              </select>
              <button class="btn" disabled={!chosen} onClick={() => chosen && switchSkin(chosen)}>
                Switch
              </button>
            </span>
          </div>
        ) : null}
        {exit ? (
          <div class="list-row">
            <span class="label">Decaid settings</span>
            <button class="btn" onClick={() => exit()}>
              Open
            </button>
          </div>
        ) : null}
      </div>
      <p class="list-footer">
        Switching makes the other skin the default; switch back from its settings or from Decaid. Decaid's own dashboard
        has everything Filter3 doesn't: calibration, maintenance, firmware and uploads. Open Filter3 from the dashboard
        to come back.
      </p>
    </section>
  );
}
