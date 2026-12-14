import { useState } from 'preact/hooks';
import { distinctCoffees } from '../../domain/coffee';
import { memory, recentCoffeeNames } from '../../state/store';

const MAX_OPTIONS = 8;
const NEW_COFFEE = '__new__';

export function CoffeePicker(props: { value: string; onChange(name: string): void }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const options = distinctCoffees(
    [props.value, ...recentCoffeeNames.value, ...(memory.value.recentCoffees ?? [])],
    MAX_OPTIONS,
  );

  if (adding || options.length === 0) {
    const commit = () => {
      const name = draft.trim();
      if (name) props.onChange(name);
      setAdding(false);
      setDraft('');
    };
    return (
      <input
        class="field coffee-field"
        aria-label="Coffee"
        placeholder="Coffee name"
        autoFocus={adding}
        value={draft}
        onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setAdding(false);
        }}
        onBlur={commit}
      />
    );
  }

  return (
    <select
      class="field coffee-field"
      aria-label="Coffee"
      value={props.value}
      onChange={(e) => {
        const value = (e.target as HTMLSelectElement).value;
        if (value === NEW_COFFEE) setAdding(true);
        else props.onChange(value);
      }}
    >
      {!props.value ? <option value="">None</option> : null}
      {options.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
      <option value={NEW_COFFEE}>New…</option>
    </select>
  );
}
