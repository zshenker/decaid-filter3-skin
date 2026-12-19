import { unzipSync } from 'fflate';

export interface BcBrew {
  uuid: string;
  ts: number;
  filter3: boolean;
  grindRaw: string;
  grind: number | null;
  dose: number | null;
  beverage: number | null;
  tds: number | null;
  ey: number | null;
  beanName: string;
  roaster: string;
  mill: string;
  roastDate: string | null;
}

export interface BcBag {
  name: string;
  roaster: string | null;
  roastDate: string | null;
}

export interface BcFrozenBag extends BcBag {
  frozenDate: string | null;
}

export interface BcExport {
  brews: BcBrew[];
  bags: BcBag[];
  archived: string[];
  frozen: BcFrozenBag[];
}

export interface BcFiles {
  main: string;
  brewFiles: { name: string; text: string }[];
}

type Json = Record<string, unknown>;

const EXPORT_FILE = /^Beanconqueror(_Brews_\d+)?\.json$/;
const MAIN_FILE = 'Beanconqueror.json';
const MAX_FILE_BYTES = 200 * 1024 * 1024;
const FILTER3_PATTERN = /filter\s*3/i;
const MAX_BAGS = 12;

export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function baseName(path: string): string {
  return path.split('/').pop() ?? path;
}

export function unzipExport(zip: Uint8Array): BcFiles {
  const files = unzipSync(zip, {
    filter: (file) => EXPORT_FILE.test(baseName(file.name)) && file.originalSize <= MAX_FILE_BYTES,
  });
  const decoder = new TextDecoder();
  let main: string | null = null;
  const brewFiles: { name: string; text: string }[] = [];
  for (const [path, data] of Object.entries(files)) {
    const name = baseName(path);
    if (name === MAIN_FILE) main = decoder.decode(data);
    else brewFiles.push({ name, text: decoder.decode(data) });
  }
  if (main == null) throw new Error('The Beanconqueror backup has no Beanconqueror.json.');
  return { main, brewFiles };
}

export function parseDate(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms / 1000 : null;
}

export function parseGrind(value: unknown): number | null {
  const text = String(value ?? '')
    .trim()
    .replace(/,/g, '.');
  const match = /^\s*(-?\d+(?:\.\d+)?)/.exec(text);
  return match ? Number.parseFloat(match[1]) : null;
}

export function isFilter3Preparation(prep: Json): boolean {
  if (FILTER3_PATTERN.test(String(prep.name ?? ''))) return true;
  return prep.type === 'DECENT_ESPRESSO' && prep.style_type === 'POUR OVER';
}

function positive(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

function uuidOf(entry: Json): string {
  return String((entry.config as Json | undefined)?.uuid ?? '');
}

function timestampOf(entry: Json): number {
  return Number((entry.config as Json | undefined)?.unix_timestamp ?? 0) || 0;
}

function utcDate(seconds: number | null): string | null {
  return seconds == null ? null : new Date(seconds * 1000).toISOString().slice(0, 10);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function cleanName(name: unknown): string {
  return String(name ?? '')
    .trim()
    .replace(/\s+/g, ' ');
}

function allBrews(doc: Json, brewFiles: { name: string; text: string }[]): Json[] {
  const brews = [...((doc.BREWS as Json[] | undefined) ?? [])];
  for (const file of [...brewFiles].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    brews.push(...(JSON.parse(file.text) as Json[]));
  }
  return brews;
}

export function parseExport(files: BcFiles): BcExport {
  const doc = JSON.parse(files.main) as Json;
  const rawBrews = allBrews(doc, files.brewFiles);
  const preps = new Map(((doc.PREPARATION as Json[] | undefined) ?? []).map((p) => [uuidOf(p), p]));
  const mills = new Map(((doc.MILL as Json[] | undefined) ?? []).map((m) => [uuidOf(m), String(m.name ?? '')]));
  const beans = new Map(((doc.BEANS as Json[] | undefined) ?? []).map((b) => [uuidOf(b), b]));

  const seen = new Set<string>();
  const brews: BcBrew[] = [];
  for (const brew of rawBrews) {
    const uuid = uuidOf(brew);
    if (seen.has(uuid)) continue;
    seen.add(uuid);
    const bean = beans.get(String(brew.bean ?? '')) ?? {};
    const dose = positive(brew.grind_weight);
    const beverage = positive(brew.brew_beverage_quantity);
    const tds = positive(brew.tds);
    brews.push({
      uuid,
      ts: timestampOf(brew),
      filter3: isFilter3Preparation(preps.get(String(brew.method_of_preparation ?? '')) ?? {}),
      grindRaw: String(brew.grind_size ?? ''),
      grind: parseGrind(brew.grind_size),
      dose,
      beverage,
      tds,
      ey: tds && beverage && dose ? round2((tds * beverage) / dose) : null,
      beanName: String(bean.name ?? ''),
      roaster: String(bean.roaster ?? ''),
      mill: mills.get(String(brew.mill ?? '')) ?? '',
      roastDate: utcDate(parseDate(bean.roastingDate)),
    });
  }
  brews.sort((a, b) => a.ts - b.ts);
  return { brews, bags: openBags(doc), archived: archivedCoffees(doc), frozen: frozenBags(doc) };
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isFrozen(bean: Json): boolean {
  return !bean.finished && Boolean(bean.frozenDate) && !bean.unfrozenDate;
}

export function frozenBags(doc: Json): BcFrozenBag[] {
  const beans = ((doc.BEANS as Json[] | undefined) ?? []).filter(isFrozen);
  const bags = beans
    .map((bean) => ({
      name: cleanName(bean.name),
      roaster: cleanName(bean.roaster) || null,
      roastDate: utcDate(parseDate(bean.roastingDate)),
      frozenDate: utcDate(parseDate(bean.frozenDate)),
    }))
    .filter((bag) => bag.name);
  bags.sort((a, b) => compareText(b.frozenDate ?? '', a.frozenDate ?? '') || compareText(a.name, b.name));
  const seen = new Set<string>();
  return bags.filter((bag) => {
    const key = bag.name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isOpen(bean: Json): boolean {
  return !bean.finished && !(bean.frozenDate && !bean.unfrozenDate);
}

export function archivedCoffees(doc: Json): string[] {
  const beans = (doc.BEANS as Json[] | undefined) ?? [];
  const open = new Set(beans.filter(isOpen).map((bean) => cleanName(bean.name).toLowerCase()));
  const seen = new Set<string>();
  const result: string[] = [];
  for (const bean of beans) {
    const name = cleanName(bean.name);
    const key = name.toLowerCase();
    if (!name || isOpen(bean) || open.has(key) || seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }
  return result;
}

export function openBags(doc: Json): BcBag[] {
  const bags: (BcBag & { order: number })[] = [];
  for (const bean of (doc.BEANS as Json[] | undefined) ?? []) {
    const name = cleanName(bean.name);
    if (!name || !isOpen(bean)) continue;
    bags.push({
      name,
      roaster: cleanName(bean.roaster) || null,
      roastDate: utcDate(parseDate(bean.roastingDate)),
      order: timestampOf(bean),
    });
  }
  bags.sort((a, b) => b.order - a.order);
  const seen = new Set<string>();
  const result: BcBag[] = [];
  for (const bag of bags) {
    const key = bag.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ name: bag.name, roaster: bag.roaster, roastDate: bag.roastDate });
    if (result.length === MAX_BAGS) break;
  }
  return result;
}
