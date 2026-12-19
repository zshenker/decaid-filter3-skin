import { useState } from 'preact/hooks';
import { coffeeOptions } from '../../domain/coffee';
import { archivedCoffees, frozenCoffees, memory, openBags, recentCoffeeNames, type FrozenBag } from '../../state/store';
import { frozenBagLine } from '../format';
import { Sheet } from './controls';

const NEW_COFFEE = '__new__';
const FROZEN_COFFEE = '__frozen__';

function FrozenSheet(props: { bags: FrozenBag[]; note: string; onPick(name: string): void; onCancel(): void }) {
  return (
    <Sheet
      label="Frozen beans"
      footer={
        <>
          <span class="grow muted">{props.note}</span>
          <button class="btn large" onClick={props.onCancel}>
            Cancel
          </button>
        </>
      }
    >
      <h2 class="section-title">Frozen beans</h2>
      <div class="list inset">
        {props.bags.map((bag) => (
          <button key={bag.name} type="button" class="list-row choice" onClick={() => props.onPick(bag.name)}>
            <span>
              <span class="label">{bag.name}</span>
              <div class="hint">{frozenBagLine(bag)}</div>
            </span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

export function CoffeePicker(props: {
  value: string;
  onChange(name: string): void;
  onFrozen?(name: string): void;
  frozenNote?: string;
}) {
  const [adding, setAdding] = useState(false);
  const [choosingFrozen, setChoosingFrozen] = useState(false);
  const [draft, setDraft] = useState('');
  const frozen = frozenCoffees.value;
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

  const pickFrozen = (name: string) => {
    setChoosingFrozen(false);
    (props.onFrozen ?? props.onChange)(name);
  };

  return (
    <>
      <select
        class="field coffee-field"
        aria-label="Coffee"
        value={props.value}
        onChange={(e) => {
          const select = e.target as HTMLSelectElement;
          const value = select.value;
          if (value === NEW_COFFEE) setAdding(true);
          else if (value === FROZEN_COFFEE) {
            select.value = props.value;
            setChoosingFrozen(true);
          } else props.onChange(value);
        }}
      >
        {!props.value ? <option value="">None</option> : null}
        {options.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
        <option value={NEW_COFFEE}>New…</option>
        {frozen.length > 0 ? <option value={FROZEN_COFFEE}>Frozen…</option> : null}
      </select>
      {choosingFrozen ? (
        <FrozenSheet
          bags={frozen}
          note={props.frozenNote ?? ''}
          onPick={pickFrozen}
          onCancel={() => setChoosingFrozen(false)}
        />
      ) : null}
    </>
  );
}
