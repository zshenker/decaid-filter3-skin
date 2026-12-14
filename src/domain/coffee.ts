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
