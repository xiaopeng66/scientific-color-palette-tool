import { differenceCiede2000 } from 'culori';
import type { PaletteKind } from './palette-library';

export type VisionMode = 'normal' | 'grayscale' | 'protanopia' | 'deuteranopia' | 'tritanopia';
export type FillModel = { opacity: number };
export const visionModes: { id: VisionMode; label: string; shortLabel: string }[] = [
  { id: 'normal', label: '正常视图', shortLabel: '原色' },
  { id: 'grayscale', label: '灰度', shortLabel: '灰度' },
  { id: 'protanopia', label: '红色觉缺失模拟', shortLabel: '红色觉缺失' },
  { id: 'deuteranopia', label: '绿色觉缺失模拟', shortLabel: '绿色觉缺失' },
  { id: 'tritanopia', label: '蓝黄色觉缺失模拟', shortLabel: '蓝黄色觉缺失' },
];

type Matrix3 = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];

const machadoMatrices: Record<Exclude<VisionMode, 'normal' | 'grayscale'>, Matrix3> = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

const compareCiede2000 = differenceCiede2000();

function parseHex(color: string): [number, number, number] {
  const value = color.trim().replace(/^#/, '');
  const expanded = value.length === 3 ? [...value].map((channel) => `${channel}${channel}`).join('') : value;
  if (!/^[\da-fA-F]{6}$/.test(expanded)) {
    throw new RangeError(`无效的 HEX 颜色：${color}`);
  }

  return [0, 2, 4].map((offset) => Number.parseInt(expanded.slice(offset, offset + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
}

function toHex(rgb: readonly number[]): string {
  return `#${rgb
    .slice(0, 3)
    .map((channel) => Math.round(Math.max(0, Math.min(1, channel)) * 255).toString(16).padStart(2, '0'))
    .join('')}`.toUpperCase();
}

function srgbToLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(channel: number): number {
  const clipped = Math.max(0, Math.min(1, channel));
  return clipped <= 0.0031308 ? clipped * 12.92 : 1.055 * clipped ** (1 / 2.4) - 0.055;
}

function multiply(matrix: Matrix3, rgb: readonly number[]): [number, number, number] {
  return matrix.map((row) => row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2]) as [
    number,
    number,
    number,
  ];
}

export function relativeLuminance(color: string): number {
  const [red, green, blue] = parseHex(color).map(srgbToLinear);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** Virtual stop shared by the continuous map and its even-arm diagnostics. */
export function neutralBridge(first: string, second: string) {
  const value = Math.max(relativeLuminance(first), relativeLuminance(second));
  const encoded = linearToSrgb(Math.min(1, value + 0.04));
  return toHex([encoded, encoded, encoded]);
}

export function contrastRatio(first: string, second: string): number {
  const luminances = [relativeLuminance(first), relativeLuminance(second)].sort((a, b) => b - a);
  return (luminances[0] + 0.05) / (luminances[1] + 0.05);
}

/** SVG fill-opacity is composited over the encoded sRGB channels. */
export function compositeSrgb(foreground: string, background: string, opacity: number): string {
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw new RangeError('填充不透明度必须介于 0 和 1 之间。');
  const front = parseHex(foreground).map(channel => Math.round(channel * 255));
  const back = parseHex(background).map(channel => Math.round(channel * 255));
  return `#${front.map((channel, index) => Math.round(opacity * channel + (1 - opacity) * back[index]).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

function diagnoseVisibleColors(visible: readonly string[]) {
  let closestPair: [number, number] | null = null;
  let minimumDifference = Number.POSITIVE_INFINITY;
  for (let first = 0; first < visible.length; first += 1) {
    for (let second = first + 1; second < visible.length; second += 1) {
      const difference = compareCiede2000(visible[first], visible[second]);
      if (difference < minimumDifference) { minimumDifference = difference; closestPair = [first, second]; }
    }
  }
  const luminances = visible.map(relativeLuminance);
  const luminanceOrder = getLuminanceStructure(luminances, 'sequential');
  return {
    closestPair,
    minimumDifference,
    minimumWhiteContrast: visible.length ? Math.min(...visible.map(color => contrastRatio(color, '#FFFFFF'))) : 1,
    luminances,
    luminanceOrder,
  };
}

function diagnoseVisiblePalette(visible: readonly string[], visibleBackground: string, fillModel?: FillModel) {
  const contrasts = visible.map(color => contrastRatio(color, visibleBackground));
  const fillColors = fillModel ? visible.map(color => compositeSrgb(color, visibleBackground, fillModel.opacity)) : undefined;
  const fillContrasts = fillColors?.map(color => contrastRatio(color, visibleBackground));
  return {
    ...diagnoseVisibleColors(visible),
    contrast: contrasts.length ? Math.min(...contrasts) : 1,
    weakestContrastIndex: contrasts.length ? contrasts.indexOf(Math.min(...contrasts)) : -1,
    ...(fillColors && fillContrasts && {
      fillColors,
      fillContrast: fillContrasts.length ? Math.min(...fillContrasts) : 1,
      weakestFillIndex: fillContrasts.length ? fillContrasts.indexOf(Math.min(...fillContrasts)) : -1,
    }),
  };
}

export function getPaletteDiagnostics(colors: readonly string[], mode: VisionMode = 'normal', background = '#FFFFFF', fillModel?: FillModel) {
  const visible = colors.map(color => simulateColor(color, mode));
  const visibleBackground = simulateColor(background, mode);
  return diagnoseVisiblePalette(visible, visibleBackground, fillModel);
}

export function getReadableTextColor(background: string): '#18313D' | '#FFFFFF' | '#000000' {
  const darkText = '#18313D';
  const lightText = '#FFFFFF';
  const dark = contrastRatio(background, darkText);
  const light = contrastRatio(background, lightText);
  if (Math.max(dark, light) < 4.5) return '#000000';
  return dark >= light ? darkText : lightText;
}

/** Shared calculations for side-by-side proofing and the current-view metrics. */
export function getPaletteProofs(colors: readonly string[], background = '#FFFFFF', fillModel?: FillModel) {
  return visionModes.map(({ id, label, shortLabel }) => {
    const visible = colors.map(color => simulateColor(color, id));
    const visibleBackground = simulateColor(background, id);
    return {
      mode: id, label, shortLabel, colors: visible, ...diagnoseVisiblePalette(visible, visibleBackground, fillModel),
    };
  });
}

export type PaletteProof = ReturnType<typeof getPaletteProofs>[number];

export function getLuminanceStructure(luminances: readonly number[], kind: PaletteKind) {
  if (kind === 'qualitative') return 'unordered';
  if (kind === 'cyclic') return 'cyclic';
  const rises = (values: readonly number[]) => {
    // Exact plateaus are possible on a quantized LUT. Even the smallest
    // nonzero step, however, counts toward its actual direction.
    return values.length > 1 && values.at(-1)! > values[0] && values.every((v, i) => !i || v >= values[i - 1]);
  };
  if (kind === 'sequential') {
    if (rises(luminances)) return 'increasing';
    if (rises([...luminances].reverse())) return 'decreasing';
    return 'mixed';
  }
  if (luminances.length < 3) return 'mixed';
  // Odd ramps share one center; even ramps have an independent center on each arm.
  const left = luminances.slice(0, Math.ceil(luminances.length / 2));
  const right = luminances.slice(Math.floor(luminances.length / 2)).reverse();
  return rises(left) && rises(right) ? 'diverging' : 'mixed';
}

/**
 * Approximate full-severity color-vision simulation using Machado et al. matrices.
 * This is a visualization aid, not a medical assessment or accessibility guarantee.
 */
export function simulateColor(color: string, mode: VisionMode): string {
  const srgb = parseHex(color);
  if (mode === 'normal') return toHex(srgb);

  const linear = srgb.map(srgbToLinear);
  if (mode === 'grayscale') {
    const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    const gray = linearToSrgb(luminance);
    return toHex([gray, gray, gray]);
  }

  const transformedLinear = multiply(machadoMatrices[mode], linear);
  return toHex(transformedLinear.map(linearToSrgb));
}

export function getMinimumPairwiseDifference(colors: readonly string[], mode: VisionMode = 'normal'): number {
  if (colors.length < 2) return Number.POSITIVE_INFINITY;
  const transformed = colors.map((color) => simulateColor(color, mode));
  let minimum = Number.POSITIVE_INFINITY;

  for (let first = 0; first < transformed.length; first += 1) {
    for (let second = first + 1; second < transformed.length; second += 1) {
      minimum = Math.min(minimum, compareCiede2000(transformed[first], transformed[second]));
    }
  }

  return minimum;
}

/** A close pair across the two arms of a diverging map need not indicate a
 * small step. Check the two cases independently, including the phase seam. */
function discreteVisionWarnings(proofs: readonly PaletteProof[], kind: PaletteKind): string[] {
  const closest = new Map<boolean, { delta: number; label: string; first: number; second: number }>();
  for (const { colors, shortLabel, minimumDifference } of proofs) {
    if (minimumDifference >= 3) continue;
    for (let i = 0; i < colors.length; i++) {
      for (let j = i + 1; j < colors.length; j++) {
        const adjacent = j === i + 1 || (kind === 'cyclic' && i === 0 && j === colors.length - 1);
        const delta = compareCiede2000(colors[i], colors[j]);
        if (delta < (closest.get(adjacent)?.delta ?? 3)) {
          closest.set(adjacent, { delta, label: shortLabel, first: i + 1, second: j + 1 });
        }
      }
    }
  }
  return [...closest].map(([adjacent, { delta, label, first, second }]) =>
    `${label}模拟中，${adjacent ? '相邻' : '非相邻'}色阶 ${first} 与 ${second} 较难区分（ΔE₀₀ ${delta.toFixed(2)}），可增加等值线或数值标注。`);
}

export function getPaletteWarnings(colors: readonly string[], kind: PaletteKind, proofs?: readonly PaletteProof[], background = '#FFFFFF', fillModel?: FillModel, rampViews?: Partial<Record<VisionMode, readonly string[]>>, continuous = Boolean(rampViews)): string[] {
  const warnings: string[] = [];
  if (kind === 'qualitative' && colors.length > 8) {
    warnings.push('类别超过 8 组时，建议同时使用点形、线型、标签或分面。');
  }

  const allProofs = proofs ?? getPaletteProofs(colors, background, fillModel);
  const colorVisionModes: VisionMode[] = ['protanopia', 'deuteranopia', 'tritanopia'];
  const proofFor = (mode: VisionMode) => allProofs.find(proof => proof.mode === mode)!;
  const minimumFor = (mode: VisionMode) => proofFor(mode).minimumDifference;
  if (minimumFor('normal') < 3) warnings.push(kind === 'qualitative'
    ? '存在重复或近似的颜色，请检查最近色对和对应数据。'
    : '存在重复或近似的控制点颜色，请检查最近色对和对应数值。');
  const contrast = proofFor('normal').contrast;
  if (contrast < 3 && kind === 'qualitative') warnings.push('部分颜色与图表背景对比偏低。可调整明暗，或为点和柱形加描边。');
  if (fillModel && kind === 'qualitative' && Math.min(...allProofs.map(proof => proof.fillContrast ?? 1)) < 3) {
    warnings.push('至少一种视图下的半透明填充与背景对比偏低；请复核填充主体，并保留组色、描边或纹理等冗余编码。');
  }
  if (kind !== 'qualitative') {
    const structure = getLuminanceStructure((rampViews?.normal ?? colors).map(relativeLuminance), kind);
    if (structure === 'mixed') warnings.push(kind === 'diverging' ? '两侧未同时向中心变亮，请检查两侧亮度顺序。' : '色阶存在亮度反转或层次不足，请检查控制点。');
    const { uniformity: controlUniformity, balance } = rampStatistics(colors, kind, 'normal', continuous);
    const actualUniformity = rampViews
      ? Math.max(...visionModes.flatMap(view => {
        const samples = rampViews[view.id];
        return samples ? [rampStepStatistics(samples, kind).uniformity] : [];
      }))
      : controlUniformity;
    if (actualUniformity > 0.35) warnings.push(kind === 'cyclic' ? '含首尾衔接处的相邻色差不均匀，请核对环形过渡。' : '相邻色阶的感知步长不均匀，相同数值变化可能产生不同视觉反差。');
    if (balance > 0.2) warnings.push('发散色两臂的累计色差不平衡，请核对正负偏差的视觉权重。');
    if (kind === 'diverging' && colors.length % 2 && compareCiede2000(colors[(colors.length - 1) / 2], simulateColor(colors[(colors.length - 1) / 2], 'grayscale')) > 5) {
      warnings.push('中心偏色可能使基准被误读为正向或负向变化。');
    }
    if (!continuous) warnings.push(...discreteVisionWarnings(colorVisionModes.map(proofFor), kind));
    else if (rampViews && colorVisionModes.some(mode => (rampViews[mode] && rampStepStatistics(rampViews[mode]!, kind).uniformity > 0.35))) {
      warnings.push('模拟视图中相邻色阶变化不均，可增加等值线或数值标注。');
    }
    return warnings;
  }
  if (colorVisionModes.some((mode) => minimumFor(mode) < 10)) {
    warnings.push('色觉差异模拟中有些颜色较接近；请在预览中核对，并考虑增加形状或线型编码。');
  }

  if (minimumFor('grayscale') < 8) {
    warnings.push('转为灰度后有些类别不易区分；可增加明暗差异或使用非颜色标记。');
  }

  return warnings;
}

/** Population CV of adjacent steps, including the closing edge on a phase map. */
export function rampStatistics(original: readonly string[], kind: PaletteKind, mode: VisionMode = 'normal', continuous = true) {
  if (kind === 'qualitative' || original.length < 2) return { uniformity: 0, balance: 0 };
  const colors = mode === 'normal' ? original : original.map(c => simulateColor(c, mode));
  const steps = colors.slice(1).map((color, i) => compareCiede2000(colors[i], color));
  if (kind === 'cyclic') steps.push(compareCiede2000(colors[colors.length - 1], colors[0]));
  const total = steps.reduce((sum, step) => sum + step, 0);
  const mean = total / steps.length;
  const uniformity = mean > 0 ? Math.sqrt(steps.reduce((sum, step) => sum + (step - mean) ** 2, 0) / steps.length) / mean : 1;
  if (kind !== 'diverging') return { uniformity, balance: 0 };
  const mid = Math.floor(steps.length / 2);
  const even = steps.length % 2 === 1;
  // A discrete even ramp ends each arm at its inner swatch. The cross-arm step
  // belongs to neither side. Only continuous rendering inserts a neutral stop.
  const center = even && continuous ? simulateColor(neutralBridge(original[mid], original[mid + 1]), mode) : undefined;
  const left = steps.slice(0, mid).reduce((sum, step) => sum + step, 0) + (center ? compareCiede2000(colors[mid], center) : 0);
  const right = steps.slice(mid + Number(even)).reduce((sum, step) => sum + step, 0) + (center ? compareCiede2000(colors[mid + 1], center) : 0);
  const balance = left + right > 0 ? Math.abs(left - right) / Math.max(left, right) : 1;
  return { uniformity, balance };
}

/** Adjacent perceptual step distribution on the rendered ramp lookup table.
 * Exact repeated HEX samples report 8-bit quantization plateaus; they are not
 * treated as pairwise colour discrimination failures. */
export function rampStepStatistics(colors: readonly string[], kind: PaletteKind) {
  if (colors.length < 2) return { median: 0, p95: 0, repeated: 0, longest: 0, uniformity: 0 };
  const samples = kind === 'cyclic' && colors.length > 2 && colors[0] === colors.at(-1) ? colors.slice(0, -1) : [...colors];
  const steps = samples.slice(1).map((color, index) => ({ difference: compareCiede2000(samples[index], color), repeated: samples[index] === color }));
  if (kind === 'cyclic' && samples.length > 1) steps.push({ difference: compareCiede2000(samples.at(-1)!, samples[0]), repeated: samples.at(-1) === samples[0] });
  if (!steps.length) return { median: 0, p95: 0, repeated: 0, longest: 0, uniformity: 0 };
  const sorted = steps.map(step => step.difference).sort((a, b) => a - b);
  const quantile = (p: number) => {
    const position = (sorted.length - 1) * p;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
  };
  let longest = 0;
  let run = 0;
  for (const step of steps) {
    run = step.repeated ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  if (kind === 'cyclic' && steps.every(step => step.repeated)) longest = steps.length;
  else if (kind === 'cyclic' && steps[0]?.repeated && steps.at(-1)?.repeated) {
    let head = 0;
    let tail = 0;
    while (head < steps.length && steps[head].repeated) head += 1;
    while (tail < steps.length && steps[steps.length - 1 - tail].repeated) tail += 1;
    longest = Math.max(longest, head + tail);
  }
  const mean = steps.reduce((sum, step) => sum + step.difference, 0) / steps.length;
  const uniformity = mean > 0 ? Math.sqrt(steps.reduce((sum, step) => sum + (step.difference - mean) ** 2, 0) / steps.length) / mean : 1;
  return { median: quantile(.5), p95: quantile(.95), repeated: steps.filter(step => step.repeated).length, longest, uniformity };
}
