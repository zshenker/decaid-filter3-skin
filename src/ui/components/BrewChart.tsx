import { useEffect, useRef, useState } from 'preact/hooks';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import type { Sample } from '../../domain/metrics';
import { smooth } from '../../domain/metrics';
import type { Phase } from '../../domain/profile';
import { clock } from '../format';

interface Props {
  samples: Sample[];
  ghost?: Sample[] | null;
  phases: Phase[];
  stopWeight: number;
  timeEnd: number;
  currentFrame?: number | null;
}

const FLOW_MAX = 3;
const finePointer = () => matchMedia('(pointer: fine)').matches;

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function toData(samples: Sample[], ghost: Sample[] | null | undefined): uPlot.AlignedData {
  const t = samples.map((s) => s.t);
  const nulls = (n: number) => Array.from({ length: n }, () => null) as (number | null)[];
  const live = [
    t,
    samples.map((s) => s.weight),
    smooth(
      samples.map((s) => s.weightFlow),
      t,
      2,
    ),
    samples.map((s) => (s.targetFlow >= 0 ? Math.min(s.targetFlow, FLOW_MAX) : null)),
  ] as uPlot.AlignedData;
  if (!ghost || ghost.length === 0) return [...live, nulls(t.length)] as uPlot.AlignedData;
  const step = Math.max(1, Math.floor(ghost.length / 600));
  const thinned = ghost.filter((_, i) => i % step === 0);
  const gt = thinned.map((s) => s.t);
  const ghostData = [gt, thinned.map((s) => s.weight)] as uPlot.AlignedData;
  if (samples.length === 0) {
    const n = gt.length;
    return [gt, nulls(n), nulls(n), nulls(n), ghostData[1]] as uPlot.AlignedData;
  }
  return uPlot.join([live, ghostData]);
}

function chartHeight(width: number): number {
  if (width < 600) return 240;
  return Math.round(Math.min(480, Math.max(300, window.innerHeight * 0.5, width / 2.6)));
}

export function BrewChart({ samples, ghost, phases, stopWeight, timeEnd, currentFrame = null }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const config = useRef({ phases, stopWeight, timeEnd, currentFrame });
  config.current = { phases, stopWeight, timeEnd, currentFrame };
  const data = useRef({ samples, ghost });
  data.current = { samples, ghost };
  const [readout, setReadout] = useState<string | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;

    const build = () => {
      plot.current?.destroy();
      const grid = { stroke: cssVar('--chart-grid'), width: 1 };
      const axisColor = cssVar('--text-2');
      const font = '13px system-ui';
      const width = el.clientWidth;
      const opts: uPlot.Options = {
        width,
        height: chartHeight(width),
        legend: { show: false },
        cursor: finePointer()
          ? { drag: { x: false, y: false }, points: { show: false }, y: false }
          : { show: false },
        scales: {
          x: { time: false, range: (_u, _min, max) => [0, Math.max(config.current.timeEnd + 5, max)] },
          g: { range: (_u, _min, max) => [0, Math.ceil(Math.max(config.current.stopWeight * 1.05, max * 1.05, 50) / 50) * 50] },
          f: { range: () => [0, FLOW_MAX] },
        },
        axes: [
          {
            stroke: axisColor,
            grid: { show: false },
            ticks: { show: false },
            font,
            splits: (_u, _i, _min, max) => Array.from({ length: Math.floor(max / 60) + 1 }, (_, i) => i * 60),
            values: (_u, splits) => splits.map((s) => clock(s)),
          },
          {
            scale: 'g',
            stroke: axisColor,
            grid,
            ticks: { show: false },
            size: 52,
            font,
            splits: (_u, _i, _min, max) => Array.from({ length: Math.floor(max / 100) + 1 }, (_, i) => i * 100),
            values: (_u, splits) => splits.map((s, i) => (i === splits.length - 1 ? `${s} g` : String(s))),
          },
          {
            scale: 'f',
            side: 1,
            stroke: axisColor,
            grid: { show: false },
            ticks: { show: false },
            size: 52,
            font,
            splits: () => [0, 1, 2, 3],
            values: (_u, splits) => splits.map((s) => (s === FLOW_MAX ? `${s} g/s` : String(s))),
          },
        ],
        series: [
          {},
          { label: 'Weight', scale: 'g', stroke: cssVar('--chart-weight'), width: 3, spanGaps: true, points: { show: false } },
          { label: 'Drain', scale: 'f', stroke: cssVar('--chart-flow'), width: 2, spanGaps: true, points: { show: false } },
          {
            label: 'Set flow',
            scale: 'f',
            stroke: cssVar('--chart-target'),
            width: 1.5,
            dash: [6, 5],
            points: { show: false },
          },
          { label: 'Last', scale: 'g', stroke: cssVar('--chart-ghost'), width: 2, spanGaps: true, points: { show: false } },
        ],
        hooks: {
          drawClear: [(u) => drawBands(u)],
          draw: [(u) => drawTargets(u)],
          setCursor: [
            (u) => {
              const idx = u.cursor.idx;
              if (idx == null) {
                setReadout(null);
                return;
              }
              const t = u.data[0][idx];
              const w = u.data[1][idx];
              const f = u.data[2][idx];
              setReadout(
                `${clock(t)}${w != null ? ` · ${w.toFixed(0)} g` : ''}${f != null ? ` · ${f.toFixed(1)} g/s` : ''}`,
              );
            },
          ],
        },
      };
      plot.current = new uPlot(opts, toData(data.current.samples, data.current.ghost), el);
    };

    const drawBands = (u: uPlot) => {
      const ctx = u.ctx;
      const { top, height } = u.bbox;
      const dpr = devicePixelRatio;
      ctx.save();
      ctx.font = `600 ${13 * dpr}px system-ui`;
      config.current.phases.forEach((phase) => {
        const x0 = u.valToPos(phase.startS, 'x', true);
        const x1 = u.valToPos(phase.startS + phase.durationS, 'x', true);
        const current = phase.index === config.current.currentFrame;
        if (current || phase.index % 2 === 1) {
          ctx.fillStyle = cssVar(current ? '--chart-band-current' : '--chart-band');
          ctx.fillRect(x0, top, x1 - x0, height);
        }
        const label = fitLabel(ctx, phase.name, x1 - x0 - 8 * dpr);
        if (label) {
          ctx.fillStyle = cssVar(current ? '--text' : '--text-2');
          ctx.fillText(label, x0 + 4 * dpr, top + 16 * dpr);
        }
      });
      ctx.restore();
    };

    const drawTargets = (u: uPlot) => {
      const ctx = u.ctx;
      const { left, top, width, height } = u.bbox;
      const dpr = devicePixelRatio;
      ctx.save();
      ctx.setLineDash([4 * dpr, 4 * dpr]);
      ctx.lineWidth = 1.5 * dpr;
      ctx.strokeStyle = cssVar('--chart-target');
      ctx.fillStyle = cssVar('--text-2');
      ctx.font = `${13 * dpr}px system-ui`;
      const sw = config.current.stopWeight;
      if (sw > 0) {
        const y = u.valToPos(sw, 'g', true);
        ctx.beginPath();
        ctx.moveTo(left, y);
        ctx.lineTo(left + width, y);
        ctx.stroke();
        const text = `${sw} g`;
        ctx.fillText(text, left + 6 * dpr, y + 16 * dpr);
      }
      const te = config.current.timeEnd;
      if (te > 0) {
        const x = u.valToPos(te, 'x', true);
        ctx.beginPath();
        ctx.moveTo(x, top + 22 * dpr);
        ctx.lineTo(x, top + height);
        ctx.stroke();
      }
      ctx.restore();
    };

    build();
    let lastWidth = el.clientWidth;
    const resize = new ResizeObserver(() => {
      if (el.clientWidth === lastWidth) return;
      lastWidth = el.clientWidth;
      plot.current?.setSize({ width: el.clientWidth, height: chartHeight(el.clientWidth) });
    });
    resize.observe(el);
    const theme = new MutationObserver(build);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      resize.disconnect();
      theme.disconnect();
      plot.current?.destroy();
      plot.current = null;
    };
  }, []);

  useEffect(() => {
    plot.current?.setData(toData(samples, ghost));
  }, [samples, samples.length, ghost, stopWeight, timeEnd, currentFrame, phases]);

  const showGhost = !!ghost && ghost.length > 0;
  return (
    <div>
      <div class="chart-legend" aria-hidden="true">
        <span>
          <i style={{ background: 'var(--chart-weight)' }} />
          Weight
        </span>
        <span>
          <i style={{ background: 'var(--chart-flow)' }} />
          Drain
        </span>
        <span>
          <i style={{ background: 'var(--chart-target)' }} />
          Set flow
        </span>
        {showGhost ? (
          <span>
            <i style={{ background: 'var(--chart-ghost)' }} />
            Last
          </span>
        ) : null}
        {readout ? <span class="chart-readout num">{readout}</span> : null}
      </div>
      <div ref={host} />
    </div>
  );
}

function fitLabel(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string | null {
  if (maxWidth <= 0) return null;
  if (ctx.measureText(text).width <= maxWidth) return text;
  for (let n = text.length - 1; n >= 2; n--) {
    const candidate = `${text.slice(0, n)}…`;
    if (ctx.measureText(candidate).width <= maxWidth) return candidate;
  }
  return null;
}
