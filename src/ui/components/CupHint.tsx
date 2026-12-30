import { drainEstimate, isFilter3Loaded, reachEstimate, stopWeight, timeEnd } from '../../state/store';
import { clock, ratio } from '../format';

export function CupHint({ doseG }: { doseG: number }) {
  const stop = stopWeight.value;
  if (!(stop > 0)) return null;
  const filter3 = isFilter3Loaded.value;
  const drain = filter3 ? drainEstimate.value : null;
  const reach = filter3 ? reachEstimate.value : null;
  const cup = drain ? Math.round(stop + drain.drainG) : null;
  return (
    <>
      {cup != null ? (
        <div
          class="hint num"
          title={`Stop at ${stop} g plus the ${drain!.drainG} g that typically drains after the stop (last ${drain!.count} brews)`}
        >
          Cup ≈ {cup} g · {ratio(cup, doseG)}
        </div>
      ) : (
        <div class="hint num">{ratio(stop, doseG)}</div>
      )}
      {reach && reach.short > 0 ? (
        <>
          <div class="small warn-text num">
            May end {clock(timeEnd.value)}, short of {stop} g
          </div>
          <div class="hint num">
            In {reach.short} of last {reach.of} brews
          </div>
        </>
      ) : null}
    </>
  );
}
