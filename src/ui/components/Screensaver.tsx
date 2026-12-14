import { useEffect, useState } from 'preact/hooks';
import { embedded, wakeFromSaver, wakePendingUntil } from '../../state/display';
import { machineMode } from '../../state/store';

const CLOCK_TICK_MS = 15_000;

function useClock(): string {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function Screensaver() {
  if (!embedded || machineMode.value !== 'asleep' || wakePendingUntil.value > Date.now()) return null;
  return <SaverCover />;
}

function SaverCover() {
  const time = useClock();
  return (
    <div class="screensaver" role="button" aria-label="Wake the machine" onPointerDown={wakeFromSaver}>
      <span class="saver-clock num">{time}</span>
      <span class="saver-hint">Tap to wake</span>
    </div>
  );
}
