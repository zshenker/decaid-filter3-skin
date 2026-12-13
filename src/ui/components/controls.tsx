import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

function arrowStep(e: KeyboardEvent): number {
  if (e.key === 'ArrowRight' || e.key === 'ArrowUp') return 1;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') return -1;
  return 0;
}

export function Segmented<T extends string | number>(props: {
  value: T | null;
  options: { value: T; label: string }[];
  onChange(value: T): void;
  block?: boolean;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const current = props.options.findIndex((o) => o.value === props.value);
  const onKeyDown = (e: KeyboardEvent) => {
    const step = arrowStep(e);
    if (!step) return;
    e.preventDefault();
    const next = (Math.max(current, 0) + step + props.options.length) % props.options.length;
    props.onChange(props.options[next].value);
    ref.current?.querySelectorAll('button')[next]?.focus();
  };
  return (
    <div
      ref={ref}
      class={`segmented${props.block ? ' block' : ''}`}
      role="radiogroup"
      aria-label={props.label}
      onKeyDown={onKeyDown}
    >
      {props.options.map((option, i) => (
        <button
          type="button"
          role="radio"
          key={String(option.value)}
          aria-checked={props.value === option.value}
          tabIndex={i === (current < 0 ? 0 : current) ? 0 : -1}
          onClick={() => props.onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Stepper(props: {
  value: number | null;
  step: number;
  min?: number;
  max?: number;
  digits?: number;
  unit?: string;
  label: string;
  onChange(value: number): void;
}) {
  const digits = props.digits ?? 1;
  const clamp = (v: number) => {
    const rounded = Math.round(v / props.step) * props.step;
    return Math.min(props.max ?? Infinity, Math.max(props.min ?? -Infinity, Number(rounded.toFixed(digits))));
  };
  const base = props.value ?? props.min ?? 0;
  const change = (direction: number) => props.onChange(clamp(base + direction * props.step));
  return (
    <div
      class="stepper"
      role="spinbutton"
      tabIndex={0}
      aria-label={props.label}
      aria-valuenow={props.value ?? undefined}
      aria-valuemin={props.min}
      aria-valuemax={props.max}
      onKeyDown={(e) => {
        const step = arrowStep(e);
        if (step) {
          e.preventDefault();
          change(step);
        }
      }}
    >
      <button type="button" tabIndex={-1} aria-label={`Less ${props.label}`} onClick={() => change(-1)}>
        −
      </button>
      <span class="stepper-value num">
        {props.value == null ? <span class="unset">Not set</span> : props.value.toFixed(digits)}
        {props.unit && props.value != null ? ` ${props.unit}` : ''}
      </span>
      <button type="button" tabIndex={-1} aria-label={`More ${props.label}`} onClick={() => change(1)}>
        +
      </button>
    </div>
  );
}

export function Stars(props: { value: number; onChange(value: number): void; autoFocus?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (props.autoFocus) ref.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      ref={ref}
      class="stars"
      role="radiogroup"
      aria-label="Rating"
      onKeyDown={(e) => {
        const step = arrowStep(e);
        if (!step) return;
        e.preventDefault();
        const next = Math.min(5, Math.max(1, props.value + step));
        props.onChange(next);
        ref.current?.querySelectorAll('button')[next - 1]?.focus();
      }}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          type="button"
          key={n}
          role="radio"
          aria-checked={props.value === n}
          aria-label={`${n} star${n > 1 ? 's' : ''}`}
          tabIndex={n === Math.max(1, props.value) ? 0 : -1}
          class={n <= props.value ? 'on' : ''}
          onClick={() => props.onChange(props.value === n ? 0 : n)}
        >
          ★
        </button>
      ))}
    </div>
  );
}

export function Stat(props: { label: string; value: ComponentChildren; unit?: string }) {
  return (
    <div class="stat">
      <div class="label">{props.label}</div>
      <div class="v num">
        {props.value}
        {props.unit ? <small>{props.unit}</small> : null}
      </div>
    </div>
  );
}

export function Sheet(props: { children: ComponentChildren; footer: ComponentChildren; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !ref.current) return;
    const focusable = ref.current.querySelectorAll<HTMLElement>(
      'button:not([disabled]):not([tabindex="-1"]), input, textarea, [tabindex="0"]',
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  return (
    <div class="sheet-backdrop">
      <div ref={ref} class="sheet" role="dialog" aria-modal="true" aria-label={props.label} onKeyDown={onKeyDown}>
        <div class="sheet-body">{props.children}</div>
        <div class="sheet-footer">{props.footer}</div>
      </div>
    </div>
  );
}
