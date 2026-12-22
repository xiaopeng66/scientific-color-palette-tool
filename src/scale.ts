import type { PaletteKind } from './palette-library';
import { isFieldChart, type ChartKind } from './chart-settings';
import { interpolateRamp } from './studio-engine';
import type { ScaleSettings } from './studio-types';

export function defaultScale(kind: PaletteKind, center = 0): ScaleSettings {
  const diverging = kind === 'diverging';
  return {
    min: diverging ? center - 5 : 0, max: diverging ? center + 12 : kind === 'cyclic' ? 360 : 100,
    center, scale: 'linear', symmetric: false, continuous: true, ticks: [], ramp: 'multi',
  };
}

/** Pearson's r has a fixed physical domain. Preserve the other field's domain for switching back. */
export function chartScale(chart: ChartKind | undefined, scale: ScaleSettings): ScaleSettings {
  return chart === 'correlation'
    ? { ...scale, min: -1, max: 1, center: 0, scale: 'linear', symmetric: true, ticks: [] }
    : scale;
}

export function validateScale(kind: PaletteKind, s: ScaleSettings): string {
  if (![s.min, s.max, s.center, s.max - s.min].every(Number.isFinite) || s.min >= s.max) return '请填写有限数值，并使上限大于下限。';
  if (kind === 'diverging' && !(s.min < s.center && s.center < s.max)) return '中心必须在上下限之间。';
  if (s.scale === 'log' && (kind !== 'sequential' || s.min <= 0)) return '对数映射适用于大于零的连续数据。';
  if (s.ticks.length > 12 || s.ticks.some((t, i) => !Number.isFinite(t) || t < s.min || t > s.max || (i > 0 && t <= s.ticks[i-1]))) return '自定义刻度需在范围内按升序排列，最多 12 个。';
  return '';
}

// Mirroring decimal endpoints can move the lower tick just outside the range.
// Allow one ULP at the scale's magnitude, capped for narrow ranges at large offsets.
export function symmetricMinimum(min: number, center: number, max: number): number {
  const mirrored = center - (max - center);
  if (min === mirrored || !(min < center && center < max)) return mirrored;
  const exponent = Math.floor(Math.log2(Math.max(Math.abs(min), Math.abs(max))));
  const ulp = 2 ** (Math.min(1023, exponent) - 52);
  return Math.abs(min - mirrored) <= Math.min(ulp, Math.sqrt(Number.EPSILON) * (max - center)) ? min : mirrored;
}

export function parseScale(kind: PaletteKind, value: unknown, center = 0): ScaleSettings {
  const defaults = defaultScale(kind, center);
  const fallback = validateScale(kind, defaults) ? defaultScale(kind) : defaults;
  if (!value || typeof value !== 'object') return fallback;
  const raw = value as Partial<ScaleSettings>;
  // Explicit bounds can make a legacy centre valid even when centre ± a few units rounds to itself.
  const s: ScaleSettings = {
    min: raw.min ?? defaults.min, max: raw.max ?? defaults.max, center: raw.center ?? defaults.center,
    scale: raw.scale === 'log' ? 'log' : 'linear', continuous: raw.continuous !== false,
    symmetric: kind === 'diverging' && raw.symmetric === true,
    ticks: Array.isArray(raw.ticks) ? [...raw.ticks] : [],
    ramp: raw.ramp === 'mono' || raw.ramp === 'duo' ? raw.ramp : 'multi',
  };
  if (s.symmetric) s.min = symmetricMinimum(s.min, s.center, s.max);
  return validateScale(kind, s) ? fallback : s;
}

const clamp = (n: number) => Math.max(0, Math.min(n, 1));

// Position is measured along the colour bar. Unequal domains share equal visual space.
export function scalePosition(value: number, kind: PaletteKind, s: ScaleSettings): number {
  if (value <= s.min) return 0;
  if (value >= s.max) return 1;
  if (kind === 'diverging') return value < s.center ? .5 * ((value - s.min) / (s.center - s.min)) : .5 + .5 * ((value - s.center) / (s.max - s.center));
  if (s.scale === 'log') {
    // Nearby values can have identical Math.log results. For wide ranges the
    // ratio itself can overflow, so subtract logarithms only in that case.
    const span = s.max - s.min;
    return span <= s.min ? Math.log1p((value - s.min) / s.min) / Math.log1p(span / s.min)
      : (Math.log(value) - Math.log(s.min)) / (Math.log(s.max) - Math.log(s.min));
  }
  return (value - s.min) / (s.max - s.min);
}

export function scaleValue(t: number, kind: PaletteKind, s: ScaleSettings): number {
  if (t <= 0) return s.min;
  if (t >= 1) return s.max;
  if (kind === 'diverging') return t < .5 ? s.min + t * 2 * (s.center - s.min) : s.center + (2 * t - 1) * (s.max - s.center);
  if (s.scale === 'log') {
    const span = s.max - s.min;
    const value = span <= s.min ? s.min + s.min * Math.expm1(t * Math.log1p(span / s.min))
      : Math.exp((1 - t) * Math.log(s.min) + t * Math.log(s.max));
    return Math.min(s.max, Math.max(s.min, value));
  }
  return s.min + t * (s.max - s.min);
}

function decimalParts(value: number) {
  const [digits, power = '0'] = String(value).split('e');
  const point = digits.indexOf('.');
  return { coefficient: BigInt(digits.replace('.', '')), exponent: Number(power) - (point < 0 ? 0 : digits.length - point - 1) };
}

// Align the exact decimal representations on a common grid before doing
// subtraction, interpolation or modular arithmetic.
function decimalGrid(...values: number[]) {
  const parts = values.map(decimalParts);
  const power = Math.min(...parts.map(part => part.exponent));
  const integers = parts.map(part => part.coefficient * 10n ** BigInt(part.exponent - power));
  return { integers, power };
}

export function wrapPhase(value: number, s: ScaleSettings): number {
  if (value >= s.min && value < s.max) return value;
  const { integers: [min, max, input], power } = decimalGrid(s.min, s.max, value);
  const period = max - min;
  const offset = ((input - min) % period + period) % period;
  const wrapped = Number(`${min + offset}e${power}`);
  return wrapped === s.max ? s.min : wrapped;
}

// Round a repeating decimal to the nearest binary64 only once. Count the
// binary digits to find one ULP, then resolve ties to the even significand.
function roundedRatio(numerator: bigint, denominator: bigint) {
  const sign = numerator < 0n ? -1 : 1;
  const magnitude = numerator < 0n ? -numerator : numerator;
  let power = magnitude.toString(2).length - denominator.toString(2).length;
  if ((magnitude << BigInt(-power)) < denominator) power--;
  const ulp = Math.max(-1074, power - 52);
  const dividend = magnitude << BigInt(Math.max(0, -ulp));
  const divisor = denominator << BigInt(Math.max(0, ulp));
  let significand = dividend / divisor;
  const remainder = 2n * (dividend % divisor);
  if (remainder > divisor || (remainder === divisor && significand % 2n)) significand++;
  return sign * Number(significand) * 2 ** ulp;
}

// Treat entered decimal endpoints as exact. Prematurely rounding either
// the position or the span can shift even a zero edge into a different bin.
export function linearFraction(min: number, max: number, i: number, count: number): number {
  if (i <= 0) return min;
  if (i >= count) return max;
  const { integers: [a, b], power } = decimalGrid(min, max);
  const sum = a * BigInt(count - i) + b * BigInt(i);
  const divisor = BigInt(count);
  if (sum % divisor === 0n) return Number(`${sum / divisor}e${power}`);
  return roundedRatio(sum * 10n ** BigInt(Math.max(0, power)), divisor * 10n ** BigInt(Math.max(0, -power)));
}

export function scaleFraction(i: number, count: number, kind: PaletteKind, s: ScaleSettings): number {
  if (kind === 'diverging') return 2 * i <= count ? linearFraction(s.min, s.center, 2 * i, count)
    : linearFraction(s.center, s.max, 2 * i - count, count);
  if (s.scale === 'log') return scaleValue(i / count, kind, s);
  return linearFraction(s.min, s.max, i, count);
}

/** Matplotlib and MATLAB both select one of count equal-width colour intervals. */
export function scaleSampleIndex(t: number, count = 257): number {
  return Math.min(count - 1, Math.floor(clamp(t) * count));
}

// Compare in data units. Inverting a printed edge can put it one ULP below
// its own bin, while a tolerance would pull a real lower observation across.
export function scaleBin(count: number, kind: PaletteKind, s: ScaleSettings) {
  const edges = Array.from({ length: count - 1 }, (_, i) => scaleFraction(i + 1, count, kind, s));
  return (value: number) => {
    if (value <= s.min || (kind === 'cyclic' && value === s.max)) return 0;
    const next = edges.findIndex(edge => value < edge);
    return next < 0 ? count - 1 : next;
  };
}

// Keep normal labels short, but never move a value by more than 1% of its nearest interval.
export function compactScaleValues(values: number[], digits: number): number[] {
  return values.map((value, i) => {
    const gap = Math.min(value - (values[i - 1] ?? -Infinity), (values[i + 1] ?? Infinity) - value);
    for (let precision = digits; precision <= 16; precision++) {
      const rounded = Number(value.toPrecision(precision));
      if (Number.isFinite(rounded) && Math.abs(value - rounded) <= gap / 100) return rounded;
    }
    return value;
  });
}

export function scaleTicks(kind: PaletteKind, s: ScaleSettings): number[] {
  if (s.ticks.length) return [...s.ticks];
  const values = Array.from({ length: 5 }, (_, i) => scaleFraction(i, 4, kind, s));
  const ticks = s.scale === 'log' ? compactScaleValues(values, 10) : values;
  ticks[0] = s.min;
  ticks[4] = s.max;
  // Some valid domains contain fewer than five representable numbers.
  return [...new Set(ticks.filter(tick => tick >= s.min && tick <= s.max))].sort((a, b) => a - b);
}

export function pointValues(count: number, kind: PaletteKind, s: ScaleSettings): number[] {
  return Array.from({ length: count }, (_, i) => s.continuous
    ? scaleFraction(i, kind === 'cyclic' ? count : count - 1, kind, s)
    : scaleFraction(2 * i + 1, 2 * count, kind, s));
}

export function pointLabel(index: number, count: number, kind: PaletteKind, s: ScaleSettings): string {
  const values = pointValues(count, kind, s);
  const value = values[index];
  const fixed = value === s.min || value === s.max || (kind === 'diverging' && value === s.center);
  const label = fixed ? value : compactScaleValues(values, 5)[index];
  return `${label === value ? '' : '≈'}${label}${kind === 'cyclic' ? '°' : ''}`;
}

export function mappedColor(colors: readonly string[], kind: PaletteKind, s: ScaleSettings, t: number) {
  const position = kind === 'cyclic' && t === 1 ? 0 : clamp(t);
  return s.continuous && kind !== 'qualitative' ? interpolateRamp(colors, position, kind)
    : colors[scaleSampleIndex(position, colors.length)];
}

export function scaleColors(colors: readonly string[], kind: PaletteKind, s: ScaleSettings, count = 257): string[] {
  return Array.from({ length: count }, (_, i) => mappedColor(colors, kind, s, i / Math.max(1, count - 1)));
}

// Series plots use the group colors directly, even when the palette can interpolate.
export function figureRamp(chart: ChartKind, colors: readonly string[], kind: PaletteKind, scale: ScaleSettings) {
  return isFieldChart(chart) && kind !== 'qualitative' && scale.continuous
    ? scaleColors(colors, kind, chartScale(chart, scale)) : undefined;
}
