import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { axisMax, chartSeries, lastValue, tempRange, type ChartSeries } from '../../domain/chart';
import type { Sample } from '../../domain/metrics';
import type { Phase } from '../../domain/profile';
import { clock } from '../format';

interface Props {
  samples: Sample[];
  phases: Phase[];
  stopWeight: number;
  timeEnd: number;
  currentFrame?: number | null;
  reserveBelow?: number;
}

type SeriesKey = Exclude<keyof ChartSeries, 't'>;

interface Line {
  key: SeriesKey;
  label: string;
  unit: string;
  color: string;
  digits: number;
  dash?: boolean;
  width?: number;
}

interface Panel {
  id: 'weight' | 'flow' | 'pressure' | 'temp';
  share: number;
  minHeight: number;
  incrs: number[];
  lines: Line[];
}

const PANELS: Panel[] = [
  {
    id: 'weight',
    share: 0.46,
    minHeight: 120,
    incrs: [25, 50, 100],
    lines: [{ key: 'weight', label: 'Weight', unit: 'g', color: '--chart-weight', digits: 0, width: 3 }],
  },
  {
    id: 'flow',
    share: 0.24,
    minHeight: 60,
    incrs: [0.5, 1, 2],
    lines: [
      { key: 'drain', label: 'Drain', unit: 'g/s', color: '--chart-flow', digits: 1 },
      { key: 'flow', label: 'Flow', unit: 'ml/s', color: '--chart-machine-flow', digits: 1 },
      { key: 'setFlow', label: 'Set', unit: 'ml/s', color: '--chart-target', digits: 1, dash: true },
    ],
  },
  {
    id: 'pressure',
    share: 0.15,
    minHeight: 45,
    incrs: [0.5, 1, 2],
    lines: [{ key: 'pressure', label: 'Pressure', unit: 'bar', color: '--chart-pressure', digits: 1 }],
  },
  {
    id: 'temp',
    share: 0.15,
    minHeight: 45,
    incrs: [2, 5, 10],
    lines: [
      { key: 'temp', label: 'Group', unit: '°C', color: '--chart-temp', digits: 1 },
      { key: 'setTemp', label: 'Set', unit: '°C', color: '--chart-target', digits: 0, dash: true },
      { key: 'water', label: 'Water', unit: '°C', color: '--chart-ghost', digits: 1, width: 1 },
    ],
  },
];

const HEADER_PX = 26;
const MIN_TOTAL = 300;
const MAX_TOTAL = 1100;
const PHONE_TOTAL = 440;
const AXIS_PX = 44;
const X_AXIS_PX = 28;
const finePointer = () => matchMedia('(pointer: fine)').matches;

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function panelData(series: ChartSeries, panel: Panel): uPlot.AlignedData {
  return [series.t, ...panel.lines.map((line) => series[line.key])] as uPlot.AlignedData;
}

function panelHeights(host: HTMLElement, reserveBelow: number): number[] {
  const narrow = host.clientWidth < 600;
  const available = narrow
    ? PHONE_TOTAL
    : window.innerHeight - host.getBoundingClientRect().top - reserveBelow - PANELS.length * HEADER_PX;
  const total = Math.min(MAX_TOTAL, Math.max(MIN_TOTAL, available)) - X_AXIS_PX;
  return PANELS.map(
    (p, i) => Math.max(p.minHeight, Math.round(total * p.share)) + (i === PANELS.length - 1 ? X_AXIS_PX : 0),
  );
}

export function BrewChart({ samples, phases, stopWeight, timeEnd, currentFrame = null, reserveBelow = 24 }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const plotHosts = useRef<(HTMLDivElement | null)[]>([]);
  const plots = useRef<uPlot[]>([]);
  const series = useMemo(() => chartSeries(samples), [samples]);
  const seriesRef = useRef(series);
  seriesRef.current = series;
  const config = useRef({ phases, stopWeight, timeEnd, currentFrame });
  config.current = { phases, stopWeight, timeEnd, currentFrame };
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const sync = uPlot.sync(`brew-${Math.random().toString(36).slice(2)}`);

    const yRange =
      (panel: Panel): uPlot.Range.Function =>
      () => {
        const s = seriesRef.current;
        switch (panel.id) {
          case 'weight': {
            const max = s.weight.reduce<number>((m, v) => (v != null && v > m ? v : m), 0);
            return [0, Math.ceil(Math.max(config.current.stopWeight * 1.05, max * 1.05, 50) / 50) * 50];
          }
          case 'flow':
            return [0, axisMax([...s.drain, ...s.flow, ...s.setFlow], 3, 1)];
          case 'pressure':
            return [0, axisMax(s.pressure, 3, 1)];
          case 'temp':
            return tempRange(s.temp, s.setTemp, s.water);
        }
      };

    const drawBands = (u: uPlot, labels: boolean) => {
      const ctx = u.ctx;
      const { top, height } = u.bbox;
      const dpr = devicePixelRatio;
      ctx.save();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.font = `600 ${13 * dpr}px system-ui`;
      config.current.phases.forEach((phase) => {
        const x0 = u.valToPos(phase.startS, 'x', true);
        const x1 = u.valToPos(phase.startS + phase.durationS, 'x', true);
        const current = phase.index === config.current.currentFrame;
        if (current || phase.index % 2 === 1) {
          ctx.fillStyle = cssVar(current ? '--chart-band-current' : '--chart-band');
          ctx.fillRect(x0, top, x1 - x0, height);
        }
        if (!labels) return;
        const label = fitLabel(ctx, phase.name, x1 - x0 - 8 * dpr);
        if (label) {
          ctx.fillStyle = cssVar(current ? '--text' : '--text-2');
          ctx.fillText(label, x0 + 4 * dpr, top + 16 * dpr);
        }
      });
      ctx.restore();
    };

    const drawTargets = (u: uPlot, weightPanel: boolean) => {
      const ctx = u.ctx;
      const { left, top, width, height } = u.bbox;
      const dpr = devicePixelRatio;
      ctx.save();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.setLineDash([4 * dpr, 4 * dpr]);
      ctx.lineWidth = 1.5 * dpr;
      ctx.strokeStyle = cssVar('--chart-target');
      ctx.fillStyle = cssVar('--text-2');
      ctx.font = `${13 * dpr}px system-ui`;
      const sw = config.current.stopWeight;
      if (weightPanel && sw > 0) {
        const y = u.valToPos(sw, 'y', true);
        ctx.beginPath();
        ctx.moveTo(left, y);
        ctx.lineTo(left + width, y);
        ctx.stroke();
        ctx.fillText(`Stop ${sw} g`, left + 6 * dpr, y + 16 * dpr);
      }
      const te = config.current.timeEnd;
      if (te > 0) {
        const x = u.valToPos(te, 'x', true);
        ctx.beginPath();
        ctx.moveTo(x, top + (weightPanel ? 22 * dpr : 0));
        ctx.lineTo(x, top + height);
        ctx.stroke();
      }
      ctx.restore();
    };

    const build = () => {
      plots.current.forEach((p) => p.destroy());
      plots.current = [];
      const grid = { stroke: cssVar('--chart-grid'), width: 1 };
      const axisColor = cssVar('--text-2');
      const font = '12px system-ui';
      const width = el.clientWidth;
      const heights = panelHeights(el, reserveBelow);
      const fine = finePointer();

      PANELS.forEach((panel, i) => {
        const target = plotHosts.current[i];
        if (!target) return;
        const last = i === PANELS.length - 1;
        const opts: uPlot.Options = {
          width,
          height: heights[i],
          padding: [6, 16, last ? 0 : 4, 0],
          legend: { show: false },
          cursor: fine
            ? { sync: { key: sync.key }, drag: { x: false, y: false }, points: { show: false }, y: false }
            : { show: false },
          scales: {
            x: { time: false, range: (_u, _min, max) => [0, Math.max(config.current.timeEnd + 5, max)] },
            y: { range: yRange(panel) },
          },
          axes: [
            {
              show: last,
              stroke: axisColor,
              grid: { show: false },
              ticks: { show: false },
              font,
              size: X_AXIS_PX,
              splits: (_u, _i, _min, max) => Array.from({ length: Math.floor(max / 30) + 1 }, (_, k) => k * 30),
              values: (_u, splits) => splits.map((s) => clock(s)),
            },
            {
              scale: 'y',
              stroke: axisColor,
              grid,
              ticks: { show: false },
              size: AXIS_PX,
              font,
              space: 24,
              incrs: panel.incrs,
              values: (_u, splits) => splits.map((s) => String(Number(s.toFixed(1)))),
            },
          ],
          series: [
            {},
            ...panel.lines.map((line) => ({
              label: line.label,
              scale: 'y',
              stroke: cssVar(line.color),
              width: line.width ?? 2,
              dash: line.dash ? [6, 5] : undefined,
              spanGaps: true,
              points: { show: false },
            })),
          ],
          hooks: {
            drawClear: [(u: uPlot) => drawBands(u, panel.id === 'weight')],
            draw: [(u: uPlot) => drawTargets(u, panel.id === 'weight')],
            setCursor: [(u: uPlot) => setHoverIdx(u.cursor.idx ?? null)],
          },
        };
        const plot = new uPlot(opts, panelData(seriesRef.current, panel), target);
        sync.sub(plot);
        plots.current.push(plot);
      });
    };

    build();
    const resize = () => {
      const heights = panelHeights(el, reserveBelow);
      plots.current.forEach((p, i) => p.setSize({ width: el.clientWidth, height: heights[i] }));
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    window.addEventListener('resize', resize);
    const theme = new MutationObserver(build);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
      theme.disconnect();
      plots.current.forEach((p) => p.destroy());
      plots.current = [];
    };
  }, [reserveBelow]);

  useEffect(() => {
    const el = host.current;
    const heights = el ? panelHeights(el, reserveBelow) : [];
    plots.current.forEach((plot, i) => {
      if (el && heights[i] !== plot.height) plot.setSize({ width: el.clientWidth, height: heights[i] });
      plot.setData(panelData(series, PANELS[i]));
    });
  }, [series, stopWeight, timeEnd, currentFrame, phases, reserveBelow]);

  const valueAt = (values: (number | null)[]) => (hoverIdx != null ? (values[hoverIdx] ?? null) : lastValue(values));
  const hoverTime = hoverIdx != null ? series.t[hoverIdx] : null;

  return (
    <div ref={host} class="brew-chart">
      {PANELS.map((panel, i) => (
        <div key={panel.id} class="chart-panel">
          <div class="chart-legend">
            {panel.lines.map((line) => {
              const v = valueAt(series[line.key]);
              return (
                <span key={line.key}>
                  <i class={line.dash ? 'dash' : ''} style={{ '--swatch': `var(${line.color})` }} />
                  {line.label}
                  <b class="num">{v == null ? '–' : `${v.toFixed(line.digits)} ${line.unit}`}</b>
                </span>
              );
            })}
            {i === 0 && hoverTime != null ? <span class="chart-readout num">{clock(hoverTime)}</span> : null}
          </div>
          <div
            ref={(node) => {
              plotHosts.current[i] = node;
            }}
          />
        </div>
      ))}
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
