import { defaultChartSettings, isChartKind, isFieldChart, parseChartSettings, type ChartKind, type ChartSettings } from './chart-settings';
import { generateQualitative } from './color-engine';
import { normalizeHexColor } from './palette-editor';
import { getPaletteColors, getPaletteDefinition, minColors, type PaletteKind } from './palette-library';
import { hasFixedSpan, linkRuleOptions, orderRamp, perceptual, protectedRamp, type LinkRule, type PaletteEditMode } from './palette-linking';
import { fitLayers, groupNameKey } from './palette-roles';
import { chartScale, defaultScale, parseScale, symmetricMinimum, validateScale } from './scale';
import { groupRoles, hasColorAdjustment, type Adjustments, type EngineInput } from './studio-engine';
import type { Group, Relation, ScaleSettings } from './studio-types';
import { relativeLuminance, type FillModel } from './accessibility';

export const kinds = [
  { id: 'qualitative', label: '类别型', detail: '实验分组', palette: 'dark2' },
  { id: 'sequential', label: '连续型', detail: '数值梯度', palette: 'viridis' },
  { id: 'diverging', label: '发散型', detail: '正负偏差', palette: 'rd-bu' },
  { id: 'cyclic', label: '周期型', detail: '相位角度', palette: 'twilight' },
] as const;
export const relations = { equal: '等权分组', control: '对照与处理', focus: '重点突出', paired: '成对比较', layered: '分层分组', primary: '主次分组' } as const;
export const neutralAdjustments: Adjustments = { hue: 0, chroma: 0, lightness: 0, span: 0, lightnessSpan: 0, warmth: 0, emphasis: 0, retention: 0 };
export const algorithmVersion = '2.6.0';
export const preferencesKey = 'scientific-palette-preferences:v3';
export const savedPalettesKey = 'scientific-palette-library:v1';
export const isKind = (value: unknown): value is PaletteKind => kinds.some(k => k.id === value);
export const defaultPalette = (kind: PaletteKind) => kinds.find(k => k.id === kind)!.palette;
export const twoDigits = (value: number) => String(value).padStart(2, '0');
export const uid = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
export const record = (input: unknown): Record<string, unknown> => input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
export function asText(value: unknown, max = 40) {
  if (typeof value !== 'string') return '';
  // Keep UTF-16 field limits in sync with maxLength while preserving complete characters in XML exports.
  return value.replace(/[\u0000-\u001f\ud800-\udfff\ufffe\uffff]+/gu, ' ').trim().slice(0, max).replace(/[\ud800-\udbff]$/, '').trimEnd();
}
export { groupNameKey, minColors };

export type Recipe = {
  name: string; version: number; kind: PaletteKind; paletteId: string; colors: string[]; locks: boolean[]; groups: Group[];
  anchorIndex: number; relation: Relation; editMode: PaletteEditMode; linkRule: LinkRule; scale: ScaleSettings;
  chartKind: ChartKind; settings: ChartSettings; redundantEncoding: boolean;
  adjustments: Adjustments; adjustmentBase: string[]; adjustmentAnchorIndex?: number;
};
// After removing a group its number may be reused. Only workspace preferences
// and undo snapshots need this flag. Exported schemes open as independent work.
export type Work = { recipe: Recipe; origin: Recipe; sourceOrigin?: Recipe; originDetached?: true };

export type ReorderDirection = 'reverse' | -1 | 1 | 'remove';
export function canReorder(r: Recipe, direction: ReorderDirection) {
  const { anchorIndex: from, colors, kind, locks } = r;
  if (direction === 'remove') return colors.length > minColors(kind) && !locks[from];
  if (direction === 'reverse') return kind === 'qualitative' || !locks.some(Boolean);
  const to = from + direction;
  // Categories travel with their lock. A numeric lock belongs to its position on the scale.
  return to >= 0 && to < colors.length && (kind === 'qualitative' || (r.editMode === 'single' && !locks[from] && !locks[to]));
}

export function inputFor(r: Recipe): EngineInput {
  return { colors: r.colors, kind: r.kind, locks: r.locks, groups: r.groups, anchorIndex: r.anchorIndex, rule: r.linkRule,
    relation: r.relation, ramp: r.scale.ramp, continuous: r.scale.continuous, background: r.settings.background, chartKind: r.chartKind,
    retention: r.adjustments.retention, lineWidth: r.settings.lineWidth,
    fillModel: r.settings.barFill === 'soft' && !r.settings.texture && (r.chartKind === 'bar' || r.chartKind === 'errorbar')
      ? { opacity: 0.5 } satisfies FillModel : undefined };
}
export function updatedRecipe(r: Recipe, patch: Partial<Recipe>): Recipe {
  const next = { ...r, ...patch };
  if (!patch.adjustments && (patch.colors || patch.locks || patch.relation || patch.linkRule)) {
    next.adjustments = neutralAdjustments;
    next.adjustmentBase = next.colors;
  }
  // Selecting another group does not move the pivot of an existing whole-palette adjustment.
  if (next.anchorIndex !== r.anchorIndex && !patch.adjustments) next.adjustmentAnchorIndex ??= r.anchorIndex;
  if (next.adjustmentAnchorIndex === next.anchorIndex || !hasColorAdjustment(next.adjustments)) delete next.adjustmentAnchorIndex;
  return next;
}

function parseGroups(value: unknown, count: number, relation: Relation, anchor: number): Group[] {
  const ids = new Set<string>();
  const names = new Map<string, Group>();
  const roles = groupRoles(relation, count, anchor);
  return Array.from({ length: count }, (_, i) => {
    const g = record(Array.isArray(value) ? value[i] : null);
    const baseId = asText(g.id, 100) || `group-${twoDigits(i+1)}`;
    let id = baseId;
    for (let j = 1; ids.has(id); j++) {
      const suffix = j === 1 ? '-copy' : `-copy-${j}`;
      id = asText(baseId, 100 - suffix.length) + suffix;
    }
    ids.add(id);
    const base = asText(g.name, 24) || `组 ${String.fromCharCode(65+i)}`;
    const baseKey = groupNameKey(base);
    const duplicate = names.get(baseKey);
    let name = base;
    for (let j = 2; names.has(groupNameKey(name)); j++) {
      const suffix = ` (${j})`;
      name = asText(base, 24 - suffix.length) + suffix;
    }
    const group: Group = { id, name, role: asText(g.role, 24) || roles[i] };
    if (duplicate) duplicate.nameNeedsConfirmation = true;
    if (duplicate || g.nameNeedsConfirmation === true) group.nameNeedsConfirmation = true;
    names.set(groupNameKey(name), group);
    return group;
  });
}

export function confirmGroupName({ id, role }: Group, name: string): Group {
  return { id, name, role };
}

function getColors(value: unknown, kind: PaletteKind): string[] | undefined {
  if (!Array.isArray(value) || value.length < minColors(kind) || value.length > 12) return;
  const colors = value.map(c => typeof c === 'string' && normalizeHexColor(c));
  return colors.every(Boolean) ? colors as string[] : undefined;
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const chartMatches = (kind: PaletteKind, chart: unknown): chart is ChartKind => isChartKind(chart)
  && !(kind === 'qualitative' && isFieldChart(chart)) && !(chart === 'correlation' && kind !== 'diverging');

function validateLayout(raw: Record<string, unknown>, kind: PaletteKind, count: number) {
  if (raw.chartKind !== undefined && !chartMatches(kind, raw.chartKind)) throw new RangeError('图型无法识别或与数据类型不匹配。');
  if (raw.relation !== undefined && (typeof raw.relation !== 'string' || !Object.hasOwn(relations, raw.relation)
    || (kind !== 'qualitative' && raw.relation !== 'equal'))) throw new RangeError('实验关系无法识别或与数据类型不匹配。');
  for (const index of [raw.anchorIndex, raw.adjustmentAnchorIndex]) {
    if (index !== undefined && (!Number.isInteger(index) || Number(index) < 0 || Number(index) >= count)) throw new RangeError('基准色序号超出配色范围。');
  }
  if (raw.version !== undefined && (!Number.isSafeInteger(raw.version) || Number(raw.version) < 1)) throw new RangeError('方案版本号应是正整数。');
  if (raw.redundantEncoding !== undefined && typeof raw.redundantEncoding !== 'boolean') throw new RangeError('请检查图形辅助编码开关。');
  if (raw.groups !== undefined && (!Array.isArray(raw.groups) || raw.groups.length > count || raw.groups.some(g => !isObject(g)
    || ['id', 'name', 'role'].some(key => g[key] !== undefined && typeof g[key] !== 'string')
    || (g.nameNeedsConfirmation !== undefined && typeof g.nameNeedsConfirmation !== 'boolean')))) {
    throw new RangeError('实验组应逐项对应色值，请检查组数、组名及角色。');
  }
  if (raw.settings === undefined) return;
  if (!isObject(raw.settings)) throw new RangeError('图表设置应为包含版式参数的对象。');
  const parsed = parseChartSettings(raw.settings);
  for (const key of Object.keys(parsed) as (keyof ChartSettings)[]) {
    const value = raw.settings[key];
    const normalized = key === 'background' && typeof value === 'string' ? value.toUpperCase() : value;
    if (normalized !== undefined && normalized !== parsed[key]) throw new RangeError(`图表设置中的 ${key} 不在可用范围内。`);
  }
}

// Files and stored records must not silently acquire a different physical scale or lose a lock.
// Missing properties still use the legacy defaults, including short arrays of boolean locks.
export function validateRecipeFields(raw: Record<string, unknown>, kind: PaletteKind, count: number) {
  if (raw.kind !== undefined && !isKind(raw.kind)) throw new RangeError('无法识别配色的数据类型。');
  validateLayout(raw, kind, count);
  if (raw.adjustmentBase !== undefined && getColors(raw.adjustmentBase, kind)?.length !== count) throw new RangeError('整体调整的原始色值应逐项对应当前颜色。');
  if (raw.adjustments !== undefined) {
    if (!isObject(raw.adjustments)) throw new RangeError('请检查整体调整参数。');
    for (const key of Object.keys(neutralAdjustments)) {
      const value = raw.adjustments[key];
      const max = key === 'hue' ? 180 : 100;
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < (key === 'retention' ? 0 : -max) || value > max)) {
        throw new RangeError(`整体调整中的 ${key} 不在可用范围内。`);
      }
    }
  }
  if (raw.locks !== undefined && (!Array.isArray(raw.locks) || raw.locks.length > count || raw.locks.some(v => typeof v !== 'boolean'))) {
    throw new RangeError('锁定信息应为与色值对应的布尔值列表。');
  }
  if (raw.editMode !== undefined && raw.editMode !== 'linked' && raw.editMode !== 'single') throw new RangeError('无法识别编辑方式。');
  if (raw.linkRule !== undefined && !linkRuleOptions.some(option => option.id === raw.linkRule)) throw new RangeError('无法识别搭配规则。');
  if (raw.centerValue !== undefined && !Number.isFinite(raw.centerValue)) throw new RangeError('中心必须是有限数值。');
  const defaults = defaultScale(kind, Number(raw.centerValue ?? 0));
  const usesField = raw.chartKind === 'correlation' && raw.fieldScale !== undefined;
  if (usesField) {
    const effective = record(raw.scale).continuous;
    const field = record(raw.fieldScale).continuous;
    if (effective !== undefined && field !== undefined && effective !== field) throw new RangeError('相关矩阵与原始数值场的连续或离散设置不一致。');
  }
  if (raw.scale === undefined && !usesField && validateScale(kind, defaults)) throw new RangeError('无法按该中心展开默认范围，请明确提供上下限。');
  for (const value of [raw.scale, raw.fieldScale]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RangeError('数值映射应包含有效的范围设置。');
    const scale = { ...defaults, ...value };
    if (!['linear', 'log'].includes(scale.scale) || !['mono', 'duo', 'multi'].includes(scale.ramp)
      || typeof scale.continuous !== 'boolean' || typeof scale.symmetric !== 'boolean' || !Array.isArray(scale.ticks)) {
      throw new RangeError('请检查数值映射方式、色阶和刻度格式。');
    }
    if (scale.symmetric) {
      const min = symmetricMinimum(scale.min, scale.center, scale.max);
      if (kind !== 'diverging' || ('min' in value && scale.min !== min)) throw new RangeError('对称映射的上下限应以中心对称展开。');
      scale.min = min;
    }
    const reason = validateScale(kind, scale);
    if (reason) throw new RangeError(reason);
  }
}

/** Both old preferences and new project files pass through the same validated model. */
export function readRecipe(value: unknown): Recipe {
  const raw = record(value);
  const kind = isKind(raw.kind) ? raw.kind : 'qualitative';
  const palette = getPaletteDefinition(asText(raw.paletteId, 100));
  const supplied = getColors(raw.colors ?? raw.editedColors, kind);
  const generated = kind === 'qualitative' && raw.custom === true;
  const id = palette?.kind === kind ? palette.id : defaultPalette(kind);
  const def = getPaletteDefinition(id);
  const n = Number.isInteger(raw.count) ? Math.min(12, Math.max(minColors(kind), Number(raw.count))) : 5;
  const colors = supplied ?? (generated ? generateQualitative(n, Number.isFinite(raw.seedHue) ? Number(raw.seedHue) : 220) : getPaletteColors(id, Math.min(n, def?.maxColors ?? 12)))!;
  const count = colors.length;
  const anchorIndex = Number.isInteger(raw.anchorIndex) ? Math.max(0, Math.min(Number(raw.anchorIndex), count - 1)) : 0;
  const relation = kind === 'qualitative' && typeof raw.relation === 'string' && Object.hasOwn(relations, raw.relation) ? raw.relation as Relation : 'equal';
  const groups = parseGroups(raw.groups, count, relation, anchorIndex);
  const field = raw.chartKind === 'correlation' && raw.fieldScale !== undefined
    ? { continuous: record(raw.scale).continuous, ...record(raw.fieldScale) } : raw.scale;
  const scale = parseScale(kind, field, Number.isFinite(raw.centerValue) ? Number(raw.centerValue) : 0);
  const paletteId = generated || (supplied && palette?.kind !== kind) ? '' : id;
  const linkRule = linkRuleOptions.find(o => o.id === raw.linkRule)?.id ?? 'preserve';
  const base = getColors(raw.adjustmentBase, kind);
  const locks = colors.map((_, i) => Array.isArray(raw.locks) && raw.locks[i] === true);
  const adjustments = { ...neutralAdjustments };
  for (const key of Object.keys(adjustments) as (keyof Adjustments)[]) {
    // Retention applies to the next edit even if a legacy file has no reset baseline.
    if (key !== 'retention' && base?.length !== count) continue;
    const x = record(raw.adjustments)[key];
    const bound = key === 'hue' ? 180 : 100;
    if (typeof x === 'number' && Number.isFinite(x)) adjustments[key] = Math.min(bound, Math.max(key === 'retention' ? 0 : -bound, x));
  }
  // Older versions let fixed-angle harmonies change span. Start the next
  // gesture from the saved HEX values instead of replaying an incompatible mix.
  const rebase = !hasColorAdjustment(adjustments) || (hasFixedSpan(kind, linkRule) && adjustments.span !== 0);
  const pivot = Number(raw.adjustmentAnchorIndex);
  return {
    kind, colors, paletteId, groups, anchorIndex, relation, scale, linkRule,
    adjustments: rebase ? { ...neutralAdjustments, retention: adjustments.retention } : adjustments,
    adjustmentBase: !rebase && base?.length === count ? base.map((c,i) => locks[i] ? colors[i] : c) : colors,
    ...(!rebase && Number.isInteger(raw.adjustmentAnchorIndex) && pivot >= 0 && pivot < count && pivot !== anchorIndex
      && { adjustmentAnchorIndex: pivot }),
    name: asText(raw.name ?? raw.paletteLabel) || (paletteId ? def!.name : generated ? '感知区分' : '导入配色'),
    version: Number.isSafeInteger(raw.version) && Number(raw.version) > 0 ? Number(raw.version) : 1,
    locks,
    editMode: raw.editMode === 'single' ? 'single' : 'linked',
    chartKind: chartMatches(kind, raw.chartKind) ? raw.chartKind : kind === 'qualitative' ? 'line' : 'heatmap',
    settings: raw.settings ? parseChartSettings(raw.settings) : defaultChartSettings,
    redundantEncoding: raw.redundantEncoding !== false,
  };
}

type PaletteCandidate = { colors: string[] | null; notice: string };

/** A preset may reassign its displaced swatches. Explicit group matches must remain exact. */
export function protectedCandidate(target: readonly string[], current: Recipe, source: 'preset' | 'exact' = 'preset'): PaletteCandidate {
  const { colors, kind, locks } = current;
  if (target.length !== colors.length) return { colors: null, notice: '候选色数与当前方案不同。' };
  if (kind === 'sequential' || kind === 'diverging') {
    if (!locks.some(Boolean)) return { colors: [...target], notice: '' };
    const result = protectedRamp(target, colors, locks, kind);
    return { colors: result.blocked ? null : result.colors, notice: result.notice };
  }
  const merged = target.map((c, i) => locks[i] ? colors[i] : c);
  const notices: string[] = [];
  if (kind === 'qualitative' && source === 'preset' && locks.some(Boolean)) {
    const fixed = new Set(colors.filter((_, i) => locks[i]));
    const spare = target.filter(c => !merged.includes(c));
    merged.forEach((c, i) => {
      if (!locks[i] && fixed.has(c) && spare.length) merged[i] = spare.shift()!;
    });
    if (merged.some((c, i) => !locks[i] && c !== target[i])) notices.push('已在色板内调换组色，避免与锁定色重复。');
  }
  if (kind === 'qualitative' && current.relation === 'layered') {
    const fitted = fitLayers(merged, locks, current.groups);
    const changed = fitted?.some((c, i) => c !== merged[i]);
    if (!fitted || (source === 'exact' && changed)) {
      return { colors: null, notice: '候选组色与分层明暗顺序冲突，请核对层级和锁定色。' };
    }
    if (changed) notices.push('已按实验组的层级顺序调整明暗。');
    return { colors: fitted, notice: notices.join('') };
  }
  if (kind === 'qualitative' && current.relation === 'paired') {
    let adjusted = false;
    for (const [first, group] of current.groups.entries()) {
      if (!group.role.endsWith('A')) continue;
      const partner = `${group.role.slice(0, -1)}B`;
      const second = current.groups.findIndex(entry => entry.role === partner);
      if (second < 0) continue;
      const before = relativeLuminance(colors[first]) - relativeLuminance(colors[second]);
      if (!before || (relativeLuminance(merged[first]) - relativeLuminance(merged[second])) * before > 0) continue;
      const conflict = '候选组色与配对明暗方向冲突，请核对配对和锁定色。';
      if (source === 'exact') return { colors: null, notice: conflict };
      const indices = [first, second];
      const proposed = indices.map(index => merged[index]);
      const fitted = orderRamp(indices.map(index => colors[index]), indices.map(index => locks[index]), 'sequential',
        proposed.map(perceptual), proposed.map(relativeLuminance), -1, '', before > 0);
      if (fitted.blocked) return { colors: null, notice: conflict };
      indices.forEach((index, position) => { merged[index] = fitted.colors[position]; });
      adjusted = true;
    }
    if (adjusted) notices.push('已按实验组的配对方向调整明暗。');
  }
  for (let i = 1; i < merged.length; i++) {
    for (let j = 0; j < i; j++) {
      if (merged[i] === merged[j] && colors[i] !== colors[j]) {
        return { colors: null, notice: `第 ${j+1}、${i+1} 色将重色，请核对匹配或解除相关锁定。` };
      }
    }
  }
  return { colors: merged, notice: notices.join('') };
}

export function presetCandidate(id: string, current: Recipe): PaletteCandidate {
  const definition = getPaletteDefinition(id);
  if (!definition) return { colors: null, notice: '找不到该色板，请重新选择。' };
  const count = current.kind === definition.kind ? current.colors.length : Math.max(current.colors.length, minColors(definition.kind));
  const colors = getPaletteColors(id, count);
  if (!colors) return { colors: null, notice: `这套色板最多 ${definition.maxColors ?? 12} 色，请先减少颜色数量。` };
  return definition.kind === current.kind ? protectedCandidate(colors, current) : { colors, notice: '' };
}

export function previewColors(id: string, current: Recipe) {
  return presetCandidate(id, current).colors;
}

export function presetWithNotice(id: string, current: Recipe, chartKind?: ChartKind) {
  const { colors, notice } = presetCandidate(id, current);
  const def = getPaletteDefinition(id);
  if (!colors || !def) return { recipe: undefined, notice };
  const same = current.kind === def.kind;
  const recipe = readRecipe({ paletteId: id, kind: def.kind, colors, settings: current.settings,
    chartKind: chartKind ?? (same ? current.chartKind : undefined), redundantEncoding: current.redundantEncoding,
    scale: same ? { ...current.scale, ramp: 'multi' } : defaultScale(def.kind),
    ...(same && { groups: current.groups, locks: current.locks, anchorIndex: current.anchorIndex,
      relation: current.relation, editMode: current.editMode }),
  });
  return { recipe, notice };
}

export function preset(id: string, current: Recipe, chartKind?: ChartKind): Recipe | undefined {
  return presetWithNotice(id, current, chartKind).recipe;
}

// Historical preferences may store only a palette ID or a generator seed. A
// malformed explicit color list must never fall back to that generated palette.
function readStoredRecipe(value: unknown) {
  const raw = record(value);
  const kind = isKind(raw.kind) ? raw.kind : 'qualitative';
  const supplied = raw.colors !== undefined ? raw.colors : raw.editedColors ?? undefined;
  const colors = getColors(supplied, kind);
  const generated = (kind === 'qualitative' && raw.custom === true) || getPaletteDefinition(asText(raw.paletteId, 100))?.kind === kind;
  if (!colors && (supplied !== undefined || !generated)) throw new RangeError('色值缺失或格式错误。');
  const recipe = readRecipe(raw);
  validateRecipeFields(raw, kind, recipe.colors.length);
  return recipe;
}

export function readOrigin(value: unknown) {
  if (value === undefined) return;
  try { return readStoredRecipe(value); }
  catch (error) { throw new RangeError(`原始方案无法读取。${(error as Error).message}`); }
}

export function readWork(raw: unknown, resetOnLoad = false): Work {
  const value = record(raw);
  const recipe = readRecipe(value.recipe ?? value);
  const origin = resetOnLoad ? recipe : readOrigin(value.origin) ?? recipe;
  const work: Work = { recipe, origin };
  const sourceOrigin = readOrigin(value.sourceOrigin);
  if (sourceOrigin) work.sourceOrigin = sourceOrigin;
  if (!resetOnLoad && (value.originDetached === true || !sameGroupSet(recipe, origin))) work.originDetached = true;
  return work;
}

export function readPreferences(rawV3?: string | null) {
  for (const key of [preferencesKey,'scientific-palette-preferences:v2','scientific-palette-preferences:v1']) {
    try {
      const raw = key === preferencesKey && rawV3 !== undefined ? rawV3 : localStorage.getItem(key);
      const previous = record(JSON.parse(raw ?? 'null'));
      readStoredRecipe('recipe' in previous ? previous.recipe : previous);
      readOrigin(previous.origin);
      readOrigin(previous.sourceOrigin);
      return previous;
    } catch { /* A damaged newer preference must not obscure a readable older version. */ }
  }
  return {};
}

export function exportMetadata({ recipe: r, origin, sourceOrigin }: Work) {
  const p = getPaletteDefinition(r.paletteId);
  const original = p && getPaletteColors(p.id, r.colors.length)?.every((c, i) => c === r.colors[i]);
  const scale = chartScale(r.chartKind, r.scale);
  return { ...r, origin: sourceOrigin ?? origin, schemaVersion: 2, algorithmVersion, centerValue: scale.center,
    scale, ...(r.chartKind === 'correlation' ? { fieldScale: r.scale } : {}),
    source: original ? p!.source : p ? `自定义 · 基于 ${p.name}` : '自定义配色',
    provenance: p && { id: p.id, version: p.version, source: p.source, original: !!original, url: p.sourceUrl, license: p.license, attribution: p.attribution },
  };
}

/** Group numbers are local to one working figure. Reuse from the library requires a unique name. */
export function namedAlignment(current: Recipe, source: Recipe) {
  const targets = current.groups.map(g => groupNameKey(g.name));
  const origins = source.groups.map(g => groupNameKey(g.name));
  return targets.map((name, i) => {
    if (current.groups[i].nameNeedsConfirmation) return -1;
    const index = origins.indexOf(name);
    return name && index !== -1 && !source.groups[index].nameNeedsConfirmation
      && origins.lastIndexOf(name) === index && targets.indexOf(name) === targets.lastIndexOf(name) ? index : -1;
  });
}

/** Same-figure comparison to the opening state, where identity survives edits to labels. */
export function groupAlignment(current: Recipe, source: Recipe) {
  return current.groups.map(g => source.groups.findIndex(item => item.id === g.id));
}

export function sameGroupSet(current: Recipe, next: Recipe) {
  return current.kind === next.kind && current.groups.length === next.groups.length && groupAlignment(current, next).every(i => i >= 0);
}
