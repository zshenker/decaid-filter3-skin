
import { temperatureReading } from '../../domain/machine';
import { tankLabel } from '../../domain/water';
import { apiOnline, machine, machineMode, readyInS, scale, scaleConnected, tank } from '../../state/store';
import { readyText } from '../format';
import { fixed } from '../format';

const MODE_CHIP: Partial<Record<string, { text: string; tone: '' | 'warn' | 'bad' }>> = {
  offline: { text: 'Not connected', tone: 'bad' },
  asleep: { text: 'Asleep', tone: '' },
  heating: { text: 'Heating', tone: 'warn' },
  rinsing: { text: 'Rinsing', tone: '' },
  busy: { text: 'Busy', tone: '' },
  attention: { text: 'Needs attention', tone: 'bad' },
};

const LOW_BATTERY = 20;

export function StatusBar() {
  const mode = machineMode.value;
  const snap = machine.value;
  const w = tank.value;
  const modeChip = MODE_CHIP[mode];
  const temp = snap ? temperatureReading(snap, mode === 'brewing' || mode === 'rinsing') : null;
  const battery = scale.value?.battery ?? null;
  const tankTone = !w ? '' : w.severity === 'empty' ? 'bad' : w.brewsLeft <= 1 ? 'warn' : '';

  return (
    <div class="statusbar" role="status">
      {modeChip ? (
        <span class={`chip num ${modeChip.tone}`}>
          {modeChip.text}
          {mode === 'heating' && readyInS.value != null ? ` · ${readyText(readyInS.value)}` : ''}
        </span>
      ) : null}
      {apiOnline.value && temp ? (
        <span class="chip num" title={`${temp.label} temperature, now / target`}>
          {temp.label} {fixed(temp.now)}°
          {temp.target != null ? <span class="sub"> / {fixed(temp.target, 0)}°</span> : null}
        </span>
      ) : null}
      {w ? (
        <span class={`chip num ${tankTone}`} title={`${w.ml} ml in the tank`}>
          {tankLabel(w)}
        </span>
      ) : null}
      {apiOnline.value && !scaleConnected.value ? <span class="chip bad">No scale</span> : null}
      {scaleConnected.value && battery != null ? (
        <span class={`chip num ${battery <= LOW_BATTERY ? 'warn' : ''}`} title="Scale battery">
          Scale {battery}%
        </span>
      ) : null}
    </div>
  );
}
