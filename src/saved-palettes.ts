import { normalizeHexColor, parsePaletteColors, harmonyOptions, type HarmonyMode } from './palette-editor';
import type { PaletteKind } from './palette-library';
import { linkRuleOptions, type LinkRule, type PaletteEditMode } from './palette-linking';
import { asText, isKind, minColors, readOrigin, readRecipe, record, uid, validateRecipeFields, type Recipe, type Work, exportMetadata } from './studio-model';
import { validateImportText } from './import-limits';

export type SavedPalette = {
  id: string;
  name: string;
  kind: PaletteKind;
  colors: string[];
  locks: boolean[];
  centerValue?: number;
  harmony?: HarmonyMode;
  editMode?: PaletteEditMode;
  linkRule?: LinkRule;
  favorite?: boolean;
  project?: string;
  savedAt?: number;
  family?: string;
  version?: number;
  recipe?: Recipe;
  origin?: Recipe;
};

export type ImportedPalette = Pick<SavedPalette, 'name' | 'kind' | 'colors' | 'locks' | 'centerValue' | 'harmony' | 'editMode' | 'linkRule'>;

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const supportedSchema = (version: unknown) => version === undefined || version === 1 || version === 2;
const identity = (value: unknown) => typeof value === 'string' ? asText(value, value.length) : '';

function sourceOf(value: Record<string, unknown>) {
  const origin = readOrigin(value.origin);
  return readOrigin(value.sourceOrigin) ?? origin;
}

export function parseImportedPalette(text: string, fallbackKind: PaletteKind): ImportedPalette {
  const colors = parsePaletteColors(text);
  let record: Record<string, unknown> = {};
  try { const value: unknown = JSON.parse(text); if (isRecord(value)) record = value; } catch { /* Plain HEX lists carry no metadata. */ }
  const kind = isKind(record.kind) ? record.kind : fallbackKind;
  validateRecipeFields(record, kind, colors.length);
  if (kind === 'diverging' && colors.length < 3) throw new RangeError('发散配色至少需要 3 个色值。');
  if (kind === 'cyclic' && colors.length < 3) throw new RangeError('周期配色至少需要 3 个色值。');
  return {
    colors,
    kind,
    name: asText(record.name),
    locks: colors.map((_, index) => Array.isArray(record.locks) && record.locks[index] === true),
    centerValue: typeof record.centerValue === 'number' && Number.isFinite(record.centerValue) ? record.centerValue : 0,
    harmony: harmonyOptions.some(option => option.id === record.harmony) ? record.harmony as HarmonyMode : undefined,
    editMode: record.editMode === 'single' ? 'single' : 'linked',
    linkRule: linkRuleOptions.some(option => option.id === record.linkRule) ? record.linkRule as LinkRule : 'preserve',
  };
}

export function decodeSavedPalettes(text: string): SavedPalette[] {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const versions = new Set<string>();
    const result: SavedPalette[] = [];
    for (const value of parsed) {
      if (!isRecord(value) || !supportedSchema(value.schemaVersion) || typeof value.name !== 'string' || !isKind(value.kind)) continue;
      const id = identity(value.id);
      const family = value.family === undefined ? id : identity(value.family);
      const version = value.version === undefined ? 1 : value.version;
      if (!id || seen.has(id) || !family || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) continue;
      const versionKey = JSON.stringify([family, version]);
      if (versions.has(versionKey)) continue;
      try {
        // Only explicit top-level values may override the embedded recipe, never migration defaults.
        const stored = { ...record(value.recipe), ...value };
        const palette = parseImportedPalette(JSON.stringify(stored), value.kind);
        const recipe = readRecipe({ ...stored, ...palette, version });
        result.push({ ...palette, id, family, version, name: palette.name || '未命名配色', recipe,
          origin: sourceOf(stored) ?? recipe,
          project: asText(value.project), favorite: value.favorite === true,
          savedAt: Number.isFinite(value.savedAt) ? Number(value.savedAt) : 0,
        });
        seen.add(id);
        versions.add(versionKey);
      } catch { /* Skip a malformed record without losing other saved palettes. */ }
    }
    return result;
  } catch { return []; }
}

export function updateLibraryItem(library: readonly SavedPalette[], id: string, name: string | null): SavedPalette[] {
  if (name === null) return library.filter(palette => palette.id !== id);
  const normalized = asText(name);
  if (!normalized) throw new RangeError('配色名称不能为空。');
  return library.map(palette => palette.id === id ? { ...palette, name: normalized } : palette);
}

export function nextPaletteName(library: readonly SavedPalette[], requestedName: string): string {
  const base = asText(requestedName) || '我的配色';
  const names = new Set(library.map(palette => palette.name));
  let name = base;
  for (let index = 2; names.has(name); index++) {
    const suffix = ` (${index})`;
    name = asText(base, 40 - suffix.length) + suffix;
  }
  return name;
}

export function validStoredColors(value: unknown): value is string[] {
  return Array.isArray(value) && value.length >= 2 && value.length <= 12 && value.every(color => typeof color === 'string' && normalizeHexColor(color));
}

export function importWork(text: string, kind: PaletteKind): Work {
  validateImportText(text, 'palette');
  const input = text.replace(/^\uFEFF/, '').trim();
  if (/^[\[{]/.test(input)) {
    let raw: unknown;
    try { raw = JSON.parse(input); } catch { throw new RangeError('JSON 不完整，请检查文件格式。'); }
    const schemaVersion = record(raw).schemaVersion;
    if (!supportedSchema(schemaVersion)) throw new RangeError('无法识别该方案版本。');
    const palette = parseImportedPalette(input, kind);
    const recipe = readRecipe({ ...record(raw), ...palette });
    return { recipe, origin: recipe, sourceOrigin: sourceOf(record(raw)) };
  }
  const recipe = readRecipe(parseImportedPalette(input, kind));
  return { recipe, origin: recipe };
}

export function libraryRecipe(item: SavedPalette): Recipe {
  return item.recipe ? { ...item.recipe, name: item.name, version: item.version ?? 1 } : readRecipe(item);
}

// All three pickers use the full library, so filtering cannot renumber a visible group.
export function familyLabels(entries: readonly SavedPalette[]) {
  const numbers = new Map<string, number>();
  const firstByName = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const p of entries) {
    const family = p.family ?? p.id;
    if (!numbers.has(family)) numbers.set(family, numbers.size + 1);
    const first = firstByName.get(p.name);
    if (first && first !== family) ambiguous.add(p.name);
    else firstByName.set(p.name, family);
  }
  return (p: SavedPalette) => ambiguous.has(p.name) ? ` · 版本组 ${numbers.get(p.family ?? p.id)}` : '';
}

export function newEntry(work: Work, name: string, project: string, library: SavedPalette[], parent?: SavedPalette): SavedPalette {
  const id = uid();
  const family = parent?.family ?? parent?.id ?? id;
  const version = 1 + library.reduce((latest, item) => (item.family ?? item.id) === family ? Math.max(latest, item.version ?? 1) : latest, 0);
  if (!Number.isSafeInteger(version)) throw new RangeError('版本号已达上限，请新建独立方案。');
  const r = { ...work.recipe, name: asText(name) || '我的配色', version };
  return { ...exportMetadata({ ...work, recipe: r }), id, family, recipe: r, project: asText(project), version, savedAt: Date.now(), favorite: false };
}

export function restoreLibrary(text: string, current: SavedPalette[]): SavedPalette[] {
  validateImportText(text, 'library');
  let parsed: unknown;
  try { parsed = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new RangeError('请选用配色库 JSON 备份。'); }
  if (!supportedSchema(record(parsed).schemaVersion)) throw new RangeError('无法识别该配色库备份版本，本地库已保留。');
  const entries = Array.isArray(parsed) ? parsed : record(parsed).palettes;
  if (!Array.isArray(entries) || !entries.length) throw new RangeError('备份中没有保存的配色。');
  const decoded = decodeSavedPalettes(JSON.stringify(entries));
  if (decoded.length !== entries.length || decoded.some(p => p.colors.length < minColors(p.kind))) throw new RangeError('备份中存在重复编号或损坏的配色，本地库已保留。');
  const ids = new Set(current.map(p => p.id));
  const families = new Map<string, string>();
  const incoming = decoded.map(item => {
    const family = item.family ?? item.id;
    if (current.some(p => (p.family ?? p.id) === family) && !families.has(family)) families.set(family, uid());
    return { ...item, id: ids.has(item.id) ? uid() : item.id, family: families.get(family) ?? family };
  });
  return [...incoming, ...current];
}
