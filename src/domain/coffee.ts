export function cleanCoffeeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

function coffeeKey(name: string | null | undefined): string {
  return cleanCoffeeName(name ?? '').toLowerCase();
}

export function sameCoffee(a: string | null | undefined, b: string | null | undefined): boolean {
  return coffeeKey(a) === coffeeKey(b);
}

export function distinctCoffees(names: (string | null | undefined)[], max: number): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const name of names) {
    const key = coffeeKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(cleanCoffeeName(name!));
    if (result.length === max) break;
  }
  return result;
}

const RECENT_FIRST = 5;
const MAX_OPTIONS = 12;

export function coffeeOptions(
  current: string,
  history: string[],
  openBags: string[],
  typed: string[],
  archived: string[] = [],
): string[] {
  if (openBags.length > 0) return distinctCoffees([current, ...openBags], MAX_OPTIONS);
  const gone = new Set(archived.map(coffeeKey));
  const keep = (name: string) => !gone.has(coffeeKey(name));
  const recent = history.filter(keep);
  return distinctCoffees(
    [current, ...recent.slice(0, RECENT_FIRST), ...typed.filter(keep), ...recent.slice(RECENT_FIRST)],
    MAX_OPTIONS,
  );
}

export interface BrewChoice {
  coffeeName: string;
  doseG: number;
  grindSetting: string;
}

export interface OneOff {
  coffeeName: string;
  restore: BrewChoice;
}

export function startOneOff(pending: OneOff | undefined, current: BrewChoice, coffeeName: string): OneOff {
  return { coffeeName: cleanCoffeeName(coffeeName), restore: pending?.restore ?? current };
}

export function restoreAfterBrew(pending: OneOff | undefined, brewCoffee: string | null | undefined): BrewChoice | null {
  return pending && sameCoffee(pending.coffeeName, brewCoffee) ? pending.restore : null;
}
