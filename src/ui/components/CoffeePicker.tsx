import { useState } from 'preact/hooks';
import { coffeeOptions } from '../../domain/coffee';
import { archivedCoffees, memory, openBags, recentCoffeeNames } from '../../state/store';

const NEW_COFFEE = '__new__';

export function CoffeePicker(props: { value: string; onChange(name: string): void }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const options = coffeeOptions(
    props.value,
    recentCoffeeNames.value,
    openBags.value.map((bag) => bag.name),
    memory.value.recentCoffees ?? [],
    archivedCoffees.value,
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
