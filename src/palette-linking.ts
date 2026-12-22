import { clampChroma, converter, differenceCiede2000, formatHex, type Oklch } from 'culori';
import { contrastRatio, relativeLuminance, simulateColor, visionModes } from './accessibility';
import { interpolateRamp } from './perceptual-ramp';
import { normalizeHexColor, type HarmonyMode } from './palette-editor';
import { minColors, type PaletteKind } from './palette-library';

export type PaletteEditMode = 'linked' | 'single';
export type LinkRule = 'preserve' | HarmonyMode;
export const linkRuleOptions: { id: LinkRule; name: string; description: string }[] = [
  { id: 'preserve', name: '保持当前搭配', description: '共同旋转色相，保留原有色相间隔与明暗层次。' },
  { id: 'distinct', name: '优先拉开色差', description: '围绕基准色，综合感知色差与搭配偏移选择其余颜色。' },
  { id: 'analogous', name: '邻近色搭配', description: '围绕基准色向两侧展开，保持相近色调。' },
  { id: 'complementary', name: '互补色搭配', description: '以两个相对的色相方向组织整套配色。' },
  { id: 'split', name: '分裂互补', description: '以基准色和对侧两个方向组织整套配色。' },
  { id: 'triadic', name: '三角色搭配', description: '以间隔 120° 的三个色相方向组织配色。' },
  { id: 'monochromatic', name: '同色系搭配', description: '统一色相，以明暗和彩度差别区分组别。' },
];

export function hasFixedSpan(kind: PaletteKind, rule?: LinkRule): boolean {
  return kind === 'qualitative' && (rule === 'complementary' || rule === 'triadic' || rule === 'split' || rule === 'monochromatic');
}

type LinkOptions = {
  colors: readonly string[];
  locks: readonly boolean[];
  anchorIndex: number;
  target: string;
  kind: PaletteKind;
  rule?: LinkRule;
  rebuild?: boolean;
  background?: string;
};
export type LinkedPaletteResult = { colors: string[]; notice: string; blocked?: boolean };

const toOklch = converter('oklch');
const toRgb = converter('rgb');
const toLinear = converter('lrgb');
const difference = differenceCiede2000();
// Leave room for the largest neutral sRGB step near white before HEX quantization.
const luminanceGap = 0.009;
const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const hue = (value: number) => ((value % 360) + 360) % 360;

export function perceptual(color: string): Oklch {
  const value = toOklch(color)!;
  return { ...value, h: value.h ?? 0 };
}

function mappedColor(color: Oklch) {
  return clampChroma({ ...color, l: clamp(color.l), c: Math.max(0, color.c), h: hue(color.h ?? 0) }, 'oklch');
}

export function asHex(color: Oklch): string {
  return formatHex(mappedColor(color))!.toUpperCase();
}

/** A continuous, monotone tone curve through the edited anchor and black/white. */
function tone(value: number, from: number, to: number): number {
  if (value <= from && from > 0.000001) return value * to / from;
  if (from < 0.999999) return to + (value - from) * (1 - to) / (1 - from);
  return to;
}

export function colorAtLuminance(color: Oklch, luminance: number): string {
  let low = 0;
  let high = 1;
  // Search in unquantized linear RGB, then round once for the exported HEX.
  for (let step = 0; step < 19; step += 1) {
    const lightness = (low + high) / 2;
    const rgb = toLinear(mappedColor({ ...color, l: lightness }))!;
    const y = 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
    if (y < luminance) low = lightness;
    else high = lightness;
  }
  return asHex({ ...color, l: (low + high) / 2 });
}

/** Least-squares nondecreasing projection; colors stay in their data positions. */
function isotonic(values: readonly number[]): number[] {
  const blocks: { sum: number; count: number }[] = [];
  for (const value of values) {
    blocks.push({ sum: value, count: 1 });
    while (blocks.length > 1) {
      const right = blocks[blocks.length - 1];
      const left = blocks[blocks.length - 2];
      if (left.sum / left.count <= right.sum / right.count) break;
      blocks.splice(-2, 2, { sum: left.sum + right.sum, count: left.count + right.count });
    }
  }
  return blocks.flatMap(block => Array(block.count).fill(block.sum / block.count) as number[]);
}

function orderedLuminances(targets: readonly number[], fixed: Map<number, number>): number[] | null {
  const stops = [[-1, 0], ...[...fixed].sort((a, b) => a[0] - b[0]), [targets.length, 1]];
  const result = [...targets];
  for (let stop = 1; stop < stops.length; stop += 1) {
    const [start, lower] = stops[stop - 1];
    const [end, upper] = stops[stop];
    if (upper < lower) return null;
    // Only actual adjacent stops need a gap. The endpoints may be pure black or white.
    const first = Math.max(0, start);
    const last = Math.min(targets.length - 1, end);
    const gap = Math.min(luminanceGap, (upper - lower) / Math.max(1, last - first));
    const gapAt = (i: number) => (start + 1 + i - first) * gap;
    const projected = isotonic(targets.slice(start + 1, end).map((value, index) => value - gapAt(index)));
    projected.forEach((value, index) => { result[start + 1 + index] = clamp(value, lower, upper - (last - first) * gap) + gapAt(index); });
    if (end < targets.length) result[end] = upper;
  }
  return result;
}

function fitOrdered(targets: readonly number[], locks: readonly boolean[], originals: readonly number[], anchor: number, anchorValue: number, extraFixed = new Map<number, number>()) {
  const fixed = new Map(extraFixed);
  originals.forEach((value, index) => { if (locks[index]) fixed.set(index, value); });
  // Detect incompatible fixed colors before changing anything.
  if (!orderedLuminances(targets, fixed)) return null;
  if (!fixed.has(anchor)) {
    const previous = [...fixed].filter(([index]) => index < anchor).sort((a, b) => b[0] - a[0])[0];
    const next = [...fixed].filter(([index]) => index > anchor).sort((a, b) => a[0] - b[0])[0];
    const low = previous ? previous[1] : 0;
    const high = next ? next[1] : 1;
    const first = previous?.[0] ?? 0;
    const last = next?.[0] ?? targets.length - 1;
    const gap = Math.min(luminanceGap, (high - low) / Math.max(1, last - first));
    fixed.set(anchor, clamp(anchorValue, low + gap * (anchor - first), high - gap * (last - anchor)));
  }
  return orderedLuminances(targets, fixed);
}

function distinctColors(desired: readonly string[], locks: readonly boolean[], anchor: number, background: string): string[] {
  const result = [...desired];
  const fixed = desired.filter((_, index) => locks[index] || index === anchor);
  const views = (color: string) => visionModes.map(mode => simulateColor(color, mode.id));
  const selected = fixed.map(views);
  for (let index = 0; index < desired.length; index += 1) {
    if (locks[index] || index === anchor) continue;
    const base = perceptual(desired[index]);
    let best = desired[index];
    let bestScore = -Infinity;
    for (const angle of [0, -15, 15, -30, 30, -60, 60, -90, 90, 180]) {
      for (const lightness of [0, -0.06, 0.06]) {
        const candidate = asHex({ ...base, h: (base.h ?? 0) + angle, l: clamp(base.l + lightness, 0.32, 0.85), c: Math.max(0.06, base.c) });
        const distances = views(candidate).map((view, i) => Math.min(...selected.map(other => difference(view, other[i]))));
        const score = Math.min(30, distances[0]) + 0.35 * Math.min(20, ...distances.slice(2))
          + 0.18 * Math.min(12, distances[1]) + Math.min(4, contrastRatio(candidate, background))
          - 0.22 * difference(candidate, desired[index]);
        if (score > bestScore) { bestScore = score; best = candidate; }
      }
    }
    result[index] = best;
    selected.push(views(best));
  }
  return result;
}

export function linkPalette({ colors, locks, anchorIndex, target, kind, rule = 'preserve', rebuild = false, background = '#FFFFFF' }: LinkOptions): LinkedPaletteResult {
  const original = colors.map(color => normalizeHexColor(color)!);
  const targetHex = normalizeHexColor(target);
  if (!targetHex || !original[anchorIndex]) throw new RangeError('联动需要有效的基准色与目标色。');
  if (locks[anchorIndex] && (!rebuild || original[anchorIndex] !== targetHex)) return { colors: original, notice: '基准色已锁定。请选择未锁定颜色再调整。', blocked: true };
  if (!rebuild && targetHex === original[anchorIndex]) return { colors: original, notice: '' };

  const base = original.map(perceptual);
  const from = base[anchorIndex];
  const to = perceptual(targetHex);
  const oddCenter = kind === 'diverging' && colors.length % 2 === 1 ? (colors.length - 1) / 2 : -1;
  const centerAnchor = anchorIndex === oddCenter;
  // Near grey a single RGB step can reverse the measured hue. Interpolate the
  // rotation in the OKLab a/b plane so that ±180° is also continuous.
  const confidence = (hex: string, c: number) => {
    // At black a one-code sRGB perturbation can already reach C ≈ 0.02.
    // Limit its influence by the actual spread of the encoded channels too.
    const { r, g, b } = toRgb(hex)!;
    const x = clamp(Math.min(c / 0.03, (Math.max(r, g, b) - Math.min(r, g, b)) / 0.06));
    return x * x * (3 - 2 * x);
  };
  const sourceWeight = centerAnchor ? 0 : confidence(original[anchorIndex], from.c);
  const weight = sourceWeight * confidence(targetHex, to.c);
  const radians = (to.h! - from.h!) * Math.PI / 180;
  const x = 1 - weight + weight * Math.cos(radians);
  const y = weight * Math.sin(radians);
  const hueShift = Math.atan2(y, x) * 180 / Math.PI;
  const chromaRatio = Math.hypot(x, y) * Math.max(0.25, 1 + sourceWeight * (to.c - from.c) / Math.max(0.03, from.c));
  // A pure black/white anchor has no useful hue. Keep the other series visible
  // instead of collapsing a whole half of the palette onto the neutral axis.
  const familyTone = kind === 'qualitative' || kind === 'cyclic' ? clamp(to.l, Math.min(from.l, 0.29), Math.max(from.l, 0.88)) : to.l;
  const shifted = base.map((color, index): Oklch => ({
    ...color,
    h: index === anchorIndex ? to.h : hue(color.h! + hueShift),
    c: index === anchorIndex && !centerAnchor ? to.c : color.c * chromaRatio,
    l: tone(color.l, from.l, familyTone),
  }));

  if (kind === 'cyclic') {
    return { colors: shifted.map((color, index) => locks[index] ? original[index] : index === anchorIndex ? targetHex : asHex(color)), notice: '' };
  }

  if (kind === 'qualitative') {
    // A rule assigns branches once. During a gesture the starting swatches carry
    // that assignment, including any reordering, manual edits and role contrast.
    if (rebuild && !['preserve', 'distinct'].includes(rule)) {
      const toneOnly = to.c < 0.006;
      const hueBase = toneOnly ? base.find(v => v.c > 0.006)?.h ?? 245 : to.h!;
      const familyChroma = toneOnly && rule !== 'monochromatic' ? 0.11 : to.c;
      const below = Math.round(clamp((to.l - 0.24) / 0.66) * (colors.length - 1));
      shifted.forEach((color, index) => {
        if (index === anchorIndex || locks[index]) return;
        const rank = (index - anchorIndex + colors.length) % colors.length;
        const offsets = rule === 'complementary' ? [0, 180] : rule === 'split' ? [0, 150, 210] : [0, 120, 240];
        const offset = rule === 'analogous' ? (rank % 2 ? -1 : 1) * Math.ceil(rank / 2) * 22 : rule === 'monochromatic' ? 0 : offsets[rank % offsets.length];
        color.h = hue(hueBase + offset);
        color.c = familyChroma * (1 - 0.13 * Math.floor(rank / (rule === 'analogous' ? colors.length : offsets.length)));
        if (rule === 'monochromatic') {
          color.l = rank <= below ? to.l - (to.l - 0.24) * rank / below
            : to.l + (0.9 - to.l) * (rank - below) / (colors.length - 1 - below);
        } else color.l = clamp(clamp(to.l, 0.46, 0.72) + (rank % 2 ? 0.055 : -0.055) * Math.ceil(rank / offsets.length), 0.3, 0.86);
      });
    }
    let next = shifted.map((color, index) => locks[index] ? original[index] : index === anchorIndex ? targetHex : asHex(color));
    if (rebuild && rule === 'distinct') next = distinctColors(next, locks, anchorIndex, background);
    return { colors: next, notice: '' };
  }

  const sourceY = original.map(relativeLuminance);
  const targetY = relativeLuminance(targetHex);
  return orderRamp(original, locks, kind, shifted, sourceY.map(value => tone(value, sourceY[anchorIndex], targetY)), anchorIndex, targetHex);
}

type OrderedKind = 'sequential' | 'diverging';

/** Check the final 8-bit colours, excluding the bridge between two even arms. */
function ordered(y: readonly number[], kind: OrderedKind, reverse: boolean) {
  return y.slice(1).every((value, i) => {
    const sign = kind === 'sequential' ? (reverse ? -1 : 1) : Math.sign(y.length - 2 - 2 * i);
    return !sign || (value - y[i]) * sign > 0;
  });
}

/** Switching palettes takes its direction from the requested source, even if
 * an endpoint is locked. Leave already compatible published swatches exact. */
export function protectedRamp(target: readonly string[], current: readonly string[], locks: readonly boolean[], kind: OrderedKind): LinkedPaletteResult {
  const proposedY = target.map(relativeLuminance);
  const reverse = proposedY[0] > proposedY.at(-1)!;
  const merged = target.map((c, i) => locks[i] ? current[i] : c);
  if (ordered(merged.map(relativeLuminance), kind, reverse)) return { colors: merged, notice: '' };
  const fitted = orderRamp(current, locks, kind, target.map(perceptual), proposedY, -1, '', reverse);
  if (fitted.blocked) return fitted;
  return { colors: fitted.colors, notice: '已保留锁定色，并按目标色板的明暗方向调整其余色阶。' };
}

/** Project arbitrary OKLCH changes on the original direction, retaining each fixed stop. */
export function orderRamp(original: readonly string[], locks: readonly boolean[], kind: OrderedKind, shifted: Oklch[], proposedY: number[], anchorIndex = -1, targetHex = '', reverse = relativeLuminance(original[0]) > relativeLuminance(original.at(-1)!)): LinkedPaletteResult {
  const colors = original;
  const originalY = original.map(relativeLuminance);
  const targetY = anchorIndex < 0 ? 0 : relativeLuminance(targetHex);
  const oddCenter = kind === 'diverging' && colors.length % 2 === 1 ? (colors.length - 1) / 2 : -1;
  const centerAnchor = anchorIndex >= 0 && anchorIndex === oddCenter;
  let fittedY: number[] | null;
  if (kind === 'sequential') {
    const orient = (value: number) => reverse ? 1 - value : value;
    const targets = proposedY.map(orient);
    const sources = originalY.map(orient);
    fittedY = (anchorIndex >= 0 ? fitOrdered(targets, locks, sources, anchorIndex, orient(targetY))
      : orderedLuminances(targets, new Map(sources.flatMap((value, i) => locks[i] ? [[i, value] as const] : []))))?.map(orient) ?? null;
  } else {
    const leftCenter = Math.floor((colors.length - 1) / 2);
    const rightCenter = Math.ceil((colors.length - 1) / 2);
    const centers = [leftCenter, rightCenter];
    // A bright protected outer stop still needs headroom up to the centre.
    const fixedPeaks = originalY.flatMap((y, i) => locks[i] ? [y + Math.min(Math.abs(i - leftCenter), Math.abs(i - rightCenter)) * luminanceGap] : []);
    let peak = Math.max(...centers.map(index => proposedY[index]), ...fixedPeaks);
    peak = clamp(peak);
    // Pull corresponding stops together without moving an edited anchor or a lock.
    const balanced = proposedY.map((value, index) => {
      const opposite = colors.length - 1 - index;
      return index === anchorIndex || locks[index] ? value : value * 0.5 + proposedY[opposite] * 0.5;
    });
    fittedY = [...balanced];
    for (const indices of [Array.from({ length: leftCenter + 1 }, (_, index) => index), Array.from({ length: colors.length - rightCenter }, (_, index) => colors.length - 1 - index)]) {
      const center = indices[indices.length - 1];
      const localAnchor = indices.indexOf(anchorIndex);
      const fixed = new Map([[indices.length - 1, locks[center] ? originalY[center] : peak]]);
      const fitted = fitOrdered(indices.map(index => balanced[index]), indices.map(index => Boolean(locks[index])), indices.map(index => originalY[index]), localAnchor >= 0 ? localAnchor : indices.length - 1, localAnchor >= 0 ? targetY : peak, fixed);
      if (!fitted) { fittedY = null; break; }
      indices.forEach((index, local) => { fittedY![index] = fitted[local]; });
    }
    centers.forEach(index => { if (index === oddCenter) shifted[index].c = 0; else shifted[index].c = Math.min(0.04, shifted[index].c); });
  }
  if (!fittedY) return { colors: [...original], notice: '锁定色的明暗顺序存在冲突。请先解锁相关颜色，再联动调整。', blocked: true };
  // Only allow arithmetic noise from reversing Y twice. A single blue step
  // near black is already significant when two nearby anchors are locked.
  const constrained = anchorIndex >= 0 && Math.abs(fittedY[anchorIndex] - targetY) > Number.EPSILON;
  const nearCenter = kind === 'diverging' && Math.abs(anchorIndex - (colors.length - 1) / 2) < 1;
  const next = shifted.map((color, index) => {
    if (locks[index]) return original[index];
    if (index === anchorIndex && !nearCenter && !constrained) return targetHex;
    return colorAtLuminance(color, fittedY[index]);
  });
  if (!ordered(next.map(relativeLuminance), kind, reverse)) return { colors: [...original], notice: '可用亮度区间过窄，量化后存在顺序冲突。可减少色阶或解锁相邻颜色。', blocked: true };
  const notice = centerAnchor ? '发散中心保持中性，可调节明暗。调整色相请选择两侧颜色。'
    : nearCenter && next[anchorIndex] !== targetHex ? `为保持发散中心的浅色过渡，已限制彩度和明暗，实际采用 ${next[anchorIndex]}。`
      : constrained ? '已按锁定色与色阶顺序限制明暗，保留数据的大小关系。' : '';
  return { colors: next, notice };
}

/** Resample the complete numerical scale; diverging scales retain a neutral transition. */
export function resampleRamp(colors: readonly string[], count: number, kind: 'sequential' | 'diverging' | 'cyclic' = 'sequential'): string[] {
  const min = minColors(kind);
  if (count < min || count > 12 || !Number.isInteger(count)) throw new RangeError(`色阶需要 ${min}–12 种颜色。`);
  const sampled = Array.from({ length: count }, (_, i) => interpolateRamp(colors, i / (kind === 'cyclic' ? count : count - 1), kind));
  return kind === 'diverging'
    ? linkPalette({ colors: sampled, locks: [], anchorIndex: 0, target: sampled[0], kind, rebuild: true }).colors
    : sampled;
}
