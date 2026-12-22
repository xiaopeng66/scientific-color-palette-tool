import { converter, differenceCiede2000 } from 'culori';
import { relativeLuminance, type FillModel } from './accessibility';
import { normalizeHexColor } from './palette-editor';
import { minColors, type PaletteKind } from './palette-library';
import { asHex, colorAtLuminance, hasFixedSpan, linkPalette, orderRamp, perceptual, type LinkRule } from './palette-linking';
import { applyRoles, fillGroups, fitLayers, roleLeader, separateGroups } from './palette-roles';
import { interpolateRamp, rampCoordinates } from './perceptual-ramp';
import type { Group, Relation, ScaleSettings } from './studio-types';

export type { Group, Relation, ScaleSettings } from './studio-types';
export type { PaletteKind } from './palette-library';
export type { LinkRule } from './palette-linking';
export { groupRoles } from './palette-roles';
export { interpolateRamp } from './perceptual-ramp';
export { studioMetrics, type StudioMetrics } from './studio-metrics';
export { optimizeAsync, type OptimizeGoal, type OptimizationResult } from './optimize-async';

export type EngineInput = {
  colors: readonly string[];
  locks: readonly boolean[];
  kind: PaletteKind;
  anchorIndex: number;
  rule?: LinkRule;
  relation?: Relation;
  groups?: readonly Group[];
  ramp?: ScaleSettings['ramp'];
  continuous?: boolean;
  background?: string;
  chartKind?: string;
  /** SVG fill opacity for a simple, texture-free fill layer. */
  fillModel?: FillModel;
  /** Original colour retention for automatic improvement, as a percentage. */
  retention?: number;
  /** Actual stroke width of a printed curve in points. */
  lineWidth?: number;
};
export type Adjustments = {
  hue: number;
  chroma: number;
  lightness: number;
  span: number;
  lightnessSpan: number;
  warmth: number;
  emphasis: number;
  retention: number;
};
export type EditResult = { colors: string[]; notice: string; applied: boolean };
export type ResizeResult = EditResult & { groups: Group[]; locks: boolean[]; anchorIndex: number };

const difference = differenceCiede2000();
const toLab = converter('oklab');
const toLch = converter('oklch');
const toRgb = converter('rgb');
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));
const reject = (input: EngineInput, notice: string): EditResult => ({ colors: [...input.colors], applied: false, notice });
const layerConflict = '现有颜色无法为分层留出足够的亮度间隔。请调整基准色或解锁相邻层级。';

/** Check quantized pairs after gamut mapping and projection. Rebuilding assigns
 * new experimental roles, so only established pairs have a direction to keep. */
function pairConflict(input: EngineInput, colors: readonly string[], mode: 'rebuild' | 'edit' | 'adjust') {
  const categorical = input.kind === 'qualitative';
  const pairs = mode !== 'rebuild' && categorical && input.relation === 'paired' ? fillGroups(input.groups, colors.length, 'paired', input.anchorIndex) : undefined;
  for (let i = 1; i < colors.length; i++) {
    for (let j = 0; j < i; j++) {
      if (input.colors[i] === input.colors[j]) continue;
      const a = colors[j], b = colors[i];
      if (pairs && pairs[i].role.slice(0, -1) === pairs[j].role.slice(0, -1)) {
        const before = relativeLuminance(input.colors[j]) - relativeLuminance(input.colors[i]);
        if (before && (relativeLuminance(a) - relativeLuminance(b)) * before <= 0) {
          return `第 ${j + 1}、${i + 1} 色的配对明暗顺序会改变`;
        }
      }
      if (a === b) return `第 ${j + 1}、${i + 1} 色将重色`;
      // The same empirical cutoff used in the diagnostic panel. Do not block
      // existing close pairs or deliberately entered individual colours.
      if (mode === 'adjust' && categorical && difference(a, b) < 3 && difference(input.colors[i], input.colors[j]) >= 3) {
        return `第 ${j + 1}、${i + 1} 色的 ΔE₀₀ 会低于 3`;
      }
    }
  }
}

function guardPairs(input: EngineInput, result: EditResult, mode: 'rebuild' | 'edit' = 'edit'): EditResult {
  const reason = result.applied && pairConflict(input, result.colors, mode);
  return reason ? reject(input, `${reason}，已保留当前配色。请减小调整幅度或解锁相关颜色。`) : result;
}

function project(input: EngineInput, proposed: string[], anchor = -1): EditResult {
  const { colors, kind, locks } = input;
  if (kind === 'qualitative' && input.relation === 'layered') {
    const groups = fillGroups(input.groups, colors.length, input.relation, input.anchorIndex);
    const fixed = proposed.map((_, i) => i === anchor || Boolean(locks[i]));
    const fitted = fitLayers(proposed, fixed, groups);
    if (!fitted) return reject(input, layerConflict);
    return { colors: fitted, notice: fitted === proposed ? '' : '已按层级顺序调整明暗，避免层间亮度相同或反转。', applied: true };
  }
  if (kind === 'qualitative' || kind === 'cyclic') return { colors: proposed, notice: '', applied: true };
  const result = orderRamp(colors, locks, kind, proposed.map(perceptual), proposed.map(relativeLuminance), anchor, proposed[anchor]);
  return { ...result, applied: !result.blocked };
}

function shapeRamp(input: EngineInput, colors: string[], pivot: number) {
  if (!input.ramp || input.ramp === 'multi' || input.kind !== 'sequential') return colors;
  if (input.ramp === 'mono') {
    const { h } = perceptual(colors[pivot]);
    const { r, g, b } = toRgb(colors[pivot])!;
    // A near-grey pivot has an unstable hue. Bound OKLCH chroma by its sRGB
    // channel spread, which vanishes smoothly even near black. Applying the
    // same cap again does not multiply away the previous edit's chroma.
    const ceiling = Math.max(r, g, b) - Math.min(r, g, b);
    return colors.map((color, i) => {
      if (input.locks[i] || i === pivot) return color;
      const v = perceptual(color);
      return asHex({ ...v, h, c: Math.min(v.c, ceiling) });
    });
  }
  // In two-hue mode a moved internal control is retained as the pivot between endpoints.
  const stops = colors.flatMap((_, i) => i === 0 || i === colors.length - 1 || i === pivot || input.locks[i] ? [i] : []);
  return colors.map((color, i) => {
    if (stops.includes(i)) return color;
    const j = stops.findIndex(stop => stop > i);
    const left = stops[j - 1];
    const right = stops[j];
    return interpolateRamp([colors[left], colors[right]], (i - left) / (right - left), 'sequential');
  });
}

export function editPalette(input: EngineInput, target: string, rebuild = false): EditResult {
  const { colors, anchorIndex, locks, relation = 'equal', kind } = input;
  const hex = normalizeHexColor(target);
  if (!hex || !colors[anchorIndex]) return reject(input, '请选择有效的基准色和目标色。');
  if (locks[anchorIndex] && hex !== colors[anchorIndex]) return reject(input, '基准色已锁定。请选择未锁定颜色再调整。');
  if (rebuild && !colors.some((_, i) => i !== anchorIndex && !locks[i])) return reject(input, '基准色以外的颜色均已锁定，无法应用规则。请先解锁至少一色。');
  if (!rebuild && hex === colors[anchorIndex]) return { colors: [...colors], notice: '', applied: true };
  const linked = linkPalette({ ...input, target: hex, rebuild });
  if (linked.blocked) return reject(input, linked.notice);
  if (kind === 'qualitative' && rebuild) {
    let roles = applyRoles(linked.colors, locks, anchorIndex, relation, input.groups);
    let notice = '';
    if (relation !== 'equal' && input.rule && !['preserve', 'distinct'].includes(input.rule)) {
      // An explicit harmony fixes hue directions. Role contrast uses tone and chroma.
      roles = roles.map((color, i) => locks[i] || i === anchorIndex ? color : asHex({ ...perceptual(color), h: perceptual(linked.colors[i]).h }));
      notice = '已按搭配规则保留色相方向，以明暗和彩度表达实验角色。';
    }
    const separated = separateGroups(roles, locks, anchorIndex, relation, input.groups);
    if (!separated) return reject(input, layerConflict);
    if (new Set(separated).size < separated.length) notice = '部分实验组受现有颜色或锁定约束仍然重色。请调整相关组或解锁后重试。';
    return guardPairs(input, { colors: separated, notice, applied: true }, 'rebuild');
  }
  if (kind === 'qualitative' && relation === 'layered') return project(input, linked.colors, anchorIndex);
  if (kind === 'sequential' && input.ramp && input.ramp !== 'multi') {
    const pivot = rebuild && input.ramp === 'duo' ? 0 : anchorIndex;
    const shaped = shapeRamp(input, linked.colors, pivot);
    const fitted = project(input, shaped, pivot);
    return guardPairs(input, { ...fitted, notice: fitted.notice || linked.notice });
  }
  return guardPairs(input, { ...linked, applied: true });
}

/** Keep the opposite endpoint fixed, except for the shared hue in mono mode.
 * In diverging maps the proportional influence vanishes at the center. */
export function setRampEndpoint(input: EngineInput, side: 'start' | 'end', target: string): EditResult {
  const { kind, colors } = input;
  if (kind !== 'diverging' && kind !== 'sequential') return reject(input, '请在连续或发散色阶上调整端点。');
  const anchorIndex = side === 'start' ? 0 : colors.length - 1;
  const opposite = colors.length - 1 - anchorIndex;
  if (input.locks[anchorIndex]) return reject(input, '该端点已锁定，请先解锁。');
  const hex = normalizeHexColor(target);
  if (!hex) return reject(input, '请输入有效的端点色值。');
  if (hex === colors[anchorIndex]) return { colors: [...colors], applied: true, notice: '' };
  const mono = kind === 'sequential' && input.ramp === 'mono';
  const locks = colors.map((_, i) => Boolean(input.locks[i]) || (!mono && i === opposite) || (kind === 'diverging' && Math.abs(i - anchorIndex) >= (colors.length - 1) / 2));
  // Translate in OKLab. A weighted shortest angle flips sign at 180° and is
  // undefined on the grey axis, so even a one-channel nudge could flip an arm.
  const from = rampCoordinates(colors[anchorIndex]);
  const to = rampCoordinates(hex);
  const transformed = colors.map((color, i) => {
    if (locks[i]) return color;
    if (i === anchorIndex) return hex;
    const v = toLab(color)!;
    const weight = 1 - Math.abs(i - anchorIndex) * (kind === 'diverging' ? 2 : 1) / (colors.length - 1);
    return asHex(toLch({ mode: 'oklab', l: v.l + weight * (to.l - from.l),
      a: v.a + weight * (to.a - from.a), b: v.b + weight * (to.b - from.b) })!);
  });
  const fixed = { ...input, locks };
  return guardPairs(input, project(fixed, shapeRamp(fixed, transformed, anchorIndex), anchorIndex));
}

export function hasColorAdjustment(changes: Partial<Adjustments>): boolean {
  return Object.entries(changes).some(([key, value]) => key !== 'retention' && value);
}

/** Deltas apply to the complete gesture snapshot. Retention scales the change
 * before gamut mapping. Returning a slider to zero restores the original HEXes. */
export function adjustStudio(input: EngineInput, changes: Partial<Adjustments>): EditResult {
  const { colors, locks, anchorIndex } = input;
  if (colors.every((_, i) => locks[i])) return reject(input, '全部颜色已锁定，请先解锁要调整的颜色。');
  const amount = (key: keyof Adjustments) => clamp(Number.isFinite(changes[key]) ? changes[key]! : 0, -100, 100) / 100;
  const k = 1 - Math.max(0, amount('retention'));
  if (k === 0 || !hasColorAdjustment(changes)) return { colors: [...colors], notice: '', applied: true };
  const values = colors.map(perceptual);
  const anchor = values[anchorIndex];
  const leader = roleLeader(input.groups, input.relation ?? 'equal', anchorIndex);
  const mean = values.reduce((sum, v) => sum + v.l, 0) / values.length;
  const rotation = Number.isFinite(changes.hue) ? clamp(changes.hue!, -180, 180) : 0;
  const rigid = hasFixedSpan(input.kind, input.rule);
  const span = rigid ? 0 : amount('span');
  const deltas = values.map((v, i) => {
    // Circular displacement is continuous at ±180° even when HEX rounding puts
    // neighbouring hues on opposite sides of the antipode.
    const offset = Math.sin((v.h! - anchor.h!) * Math.PI / 180) * 180 / Math.PI;
    const warmth = 35 * Math.sin((55 - (rigid ? anchor.h! : v.h!)) * Math.PI / 180);
    const weight = (i === leader ? 1 : -0.55) * amount('emphasis');
    return {
      h: rotation + offset * span * 0.7 + warmth * amount('warmth'),
      c: v.c * (amount('chroma') + weight * 0.7),
      l: 0.32 * amount('lightness') + (v.l - mean) * amount('lightnessSpan') * 0.9 - 0.08 * weight,
    };
  });
  const at = (strength: number) => project(input, values.map((v, i) => locks[i] ? colors[i] : asHex({
    ...v, h: v.h! + strength * deltas[i].h, c: v.c + strength * deltas[i].c, l: v.l + strength * deltas[i].l,
  })));
  const full = at(k);
  if (!full.applied) return full;
  const reason = pairConflict(input, full.colors, 'adjust');
  if (!reason) return full;
  // A single factor preserves the family. Search only on a conflict, with a
  // bounded cost during a pointer gesture.
  let low = 0;
  let high = k;
  let best: EditResult | undefined;
  for (let step = 0; step < 8; step++) {
    const mid = (low + high) / 2;
    const candidate = at(mid);
    if (candidate.applied && !pairConflict(input, candidate.colors, 'adjust')) {
      best = candidate;
      low = mid;
    } else high = mid;
  }
  if (!best) return reject(input, `${reason}，已保留当前配色。请减小调整幅度或解锁相关颜色。`);
  const layer = input.relation === 'layered' ? '为保留层级顺序和色差，' : '';
  return { ...best, notice: `${reason}。${layer}整套调整幅度已限制为请求值的 ${(100 * low / k).toFixed(1)}%。` };
}

/** Extend the current palette's hue and lightness family, preserving every existing slot. */
function candidateForGroup(colors: string[], anchorIndex: number) {
  const values = colors.map(perceptual);
  const a = values[anchorIndex];
  const c = values.reduce((sum, v) => sum + v.c, 0) / values.length;
  const l = values.reduce((sum, v) => sum + v.l, 0) / values.length;
  let best = '';
  let separation = -Infinity;
  for (const lightness of [l, l + 0.15, l - 0.15, 0.42, 0.75]) {
    for (let h = a.h!; h < a.h! + 360; h += 15) {
      const color = asHex({ ...a, h, c: Math.max(0.06, c), l: clamp(lightness, 0.28, 0.88) });
      const distance = Math.min(...colors.map(previous => difference(color, previous)));
      const score = distance - 6 * Math.abs(lightness - l);
      if (score > separation) { best = color; separation = score; }
    }
  }
  return best;
}

function sampleBin(colors: readonly string[], kind: Exclude<PaletteKind, 'qualitative'>, index: number, count: number) {
  const last = colors.length - 1;
  const position = (index + 0.5) * colors.length / count - 0.5;
  if (kind === 'cyclic') return interpolateRamp(colors, position / colors.length, kind);
  if (position >= 0 && position <= last) return interpolateRamp(colors, position / last, kind);
  // Extend the end segment in cube-root luminance, retaining its boundary hue.
  const edge = position < 0 ? 0 : last;
  const neighbor = position < 0 ? 1 : last - 1;
  const lightness = (i: number) => Math.cbrt(relativeLuminance(colors[i]));
  const current = lightness(edge);
  const delta = Math.abs(position - edge) * (current - lightness(neighbor));
  const room = delta > 0 ? 1 - current : current;
  // Ease toward black / white instead of clipping multiple bins to the same limit.
  const extrapolated = room > 0 ? current + delta / (1 + Math.abs(delta) / room) : current;
  return colorAtLuminance(perceptual(colors[edge]), extrapolated ** 3);
}

export function resizePalette(input: EngineInput, count: number): ResizeResult {
  const { colors, kind, anchorIndex, relation = 'equal' } = input;
  const groups = fillGroups(input.groups, colors.length, relation, anchorIndex);
  const locks = colors.map((_, i) => Boolean(input.locks[i]));
  const stopped = (notice: string): ResizeResult => ({ ...reject(input, notice), groups, locks, anchorIndex });
  const min = minColors(kind);
  if (!Number.isInteger(count) || count < min || count > 12) return stopped(`该色板需要 ${min}–12 色。`);
  if (count === colors.length) return { colors: [...colors], locks, groups, anchorIndex, applied: true, notice: '' };
  if (kind !== 'qualitative') {
    const discrete = input.continuous === false;
    const denominator = discrete || kind === 'cyclic' ? count : count - 1;
    const source = discrete || kind === 'cyclic' ? colors.length : colors.length - 1;
    // Discrete labels refer to bin midpoints. Align locked values on that grid, not the endpoints.
    const position = (i: number) => discrete ? ((2*i + 1)*denominator - source)/(2*source) : i*denominator/source;
    const next = Array.from({ length: count }, (_, i) => discrete ? sampleBin(colors, kind, i, count)
      : interpolateRamp(colors, i / (kind === 'cyclic' ? count : count-1), kind));
    const nextLocks = next.map(() => false);
    for (let i = 0; i < locks.length; i++) {
      if (!locks[i]) continue;
      const newIndex = position(i);
      if (!Number.isInteger(newIndex)) return stopped(`锁定的第 ${i + 1} 色与新色阶的取样位置不重合。请调整阶数或先解锁。`);
      nextLocks[newIndex] = true;
      next[newIndex] = colors[i];
    }
    const newAnchor = Math.round(position(anchorIndex)) % count;
    // Only continuous endpoints stay at fixed coordinates when the count changes.
    const retained = nextLocks.map((lock, i) => lock || (!discrete && (i === 0 || i === count - 1)));
    let fitted = next;
    if (kind !== 'cyclic') {
      const reverse = relativeLuminance(colors[0]) > relativeLuminance(colors.at(-1)!);
      const fit = () => orderRamp(next, retained, kind, next.map(perceptual), next.map(relativeLuminance), -1, '', reverse);
      let result = fit();
      if (!result.blocked && discrete && kind === 'diverging' && count > colors.length && result.colors[0] === result.colors.at(-1)) {
        // Balancing the two arms plus enforcing the minimum spacing can push
        // both tails down to black. Constrain those extrapolated bins only,
        // retaining at least half the original Y and the two distinct hues.
        for (const i of [0, count - 1]) {
          if (nextLocks[i]) continue;
          const edge = colors[i === 0 ? 0 : colors.length - 1];
          const y = Math.max(relativeLuminance(next[i]), relativeLuminance(edge) / 2);
          next[i] = colorAtLuminance(perceptual(edge), y);
          retained[i] = true;
        }
        result = fit();
      }
      if (result.blocked) return stopped(result.notice);
      fitted = result.colors;
    }
    if (new Set(fitted).size !== count) return stopped('新色阶存在重色。请调整控制点、减少阶数或解锁相邻颜色。');
    return { colors: fitted, applied: true, notice: '', groups: fillGroups(groups, count, 'equal', newAnchor), locks: nextLocks, anchorIndex: newAnchor };
  }
  if (count < colors.length) {
    const leader = roleLeader(groups, relation, anchorIndex);
    const keep = new Set(locks.flatMap((locked, i) => locked ? [i] : []));
    if (keep.size > count) return stopped('锁定组已超过目标数量，请先解锁需要移除的组。');
    for (const i of [leader, anchorIndex, ...colors.keys()]) if (keep.size < count) keep.add(i);
    const remaining = [...keep].sort((a, b) => a - b);
    if (!keep.has(leader) && ['control', 'primary', 'focus'].includes(relation)) return stopped('当前数量不足以保留锁定组和实验主组，请先解锁一个组。');
    return {
      colors: remaining.map(i => colors[i]), groups: remaining.map(i => groups[i]), locks: remaining.map(i => locks[i]),
      anchorIndex: Math.max(0, remaining.indexOf(anchorIndex)), applied: true, notice: '',
    };
  }
  const expanded = [...colors];
  const nextGroups = fillGroups(groups, count, relation, anchorIndex);
  while (expanded.length < count) expanded.push(candidateForGroup(expanded, anchorIndex));
  const existing = expanded.map((_, i) => i < colors.length);
  const nextLocks = expanded.map((_, i) => Boolean(locks[i]));
  const result = editPalette({ ...input, groups: nextGroups, locks: existing, colors: expanded }, colors[anchorIndex], true);
  if (!result.applied) return stopped(result.notice);
  return { ...result, groups: nextGroups, locks: nextLocks, anchorIndex };
}
