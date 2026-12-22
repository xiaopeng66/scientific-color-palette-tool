import { converter, formatHex } from 'culori';
import { neutralBridge, relativeLuminance } from './accessibility';
import type { PaletteKind } from './palette-library';

const lab = converter('oklab');
const linear = converter('lrgb');
const resolution = 256;
const segments = new Map<string, string[]>();
// CIE L* uses a tangent below this point. The pure cube root would amplify
// a single sRGB code near black over the entire length of the segment.
const knee = 6 / 29;
const lightness = (y: number) => y < knee ** 3 ? y / (3 * knee ** 2) + 4 / 29 : Math.cbrt(y);
const luminance = (v: number) => v < knee ? 3 * knee ** 2 * (v - 4 / 29) : v ** 3;
const chromaScale = (l: number) => Math.min(1, (l / knee) ** 2);

/** Keep ordinary OKLab coordinates, softening their cube-root response in
 * shadows. Scale a and b by the local slope of the lightness mapping. */
export function rampCoordinates(hex: string) {
  const { l, a, b } = lab(hex)!;
  const scale = chromaScale(l);
  return { l: lightness(l ** 3), a: a * scale, b: b * scale };
}

/** Project a perceptual chord onto a specified Y plane inside the linear RGB cube.
 * Scaling the chromatic residual towards neutral preserves Y even at gamut edges. */
function segment(start: string, end: string) {
  const key = start + end;
  const cached = segments.get(key);
  if (cached) return cached;
  const a = rampCoordinates(start);
  const b = rampCoordinates(end);
  const y0 = relativeLuminance(start);
  const y1 = relativeLuminance(end);
  const l0 = lightness(y0), l1 = lightness(y1);
  const sign = Math.sign(y1 - y0);
  let previous = y0;
  const values = [start];
  for (let i = 1; i < resolution; i++) {
    const t = i / resolution;
    const y = luminance((1 - t) * l0 + t * l1);
    const l = Math.cbrt(luminance(a.l + (b.l - a.l) * t));
    const scale = chromaScale(l) || 1;
    const rgb = linear({ mode: 'oklab', l, a: (a.a + (b.a - a.a) * t) / scale, b: (a.b + (b.b - a.b) * t) / scale })!;
    const actual = 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
    const dr = rgb.r - actual;
    const dg = rgb.g - actual;
    const db = rgb.b - actual;
    const limit = (d: number) => d > 0 ? (1 - y) / d : d < 0 ? -y / d : 1;
    const c = Math.min(1, limit(dr), limit(dg), limit(db));
    const hex = formatHex({ mode: 'lrgb', r: y + c * dr, g: y + c * dg, b: y + c * db })!.toUpperCase();
    const rounded = relativeLuminance(hex);
    if (sign * (rounded - previous) < 0 || sign * (y1 - rounded) < 0) {
      values.push(values[i - 1]);
    } else {
      values.push(hex);
      previous = rounded;
    }
  }
  values.push(end);
  if (segments.size >= 96) segments.delete(segments.keys().next().value!);
  segments.set(key, values);
  return values;
}

function at(start: string, end: string, t: number) {
  if (start === end) return start;
  // Quantization rejects small reversals relative to the preceding sample.
  // Always generate the same ascending table and mirror its *index*, including
  // half-step ties, so reversing a map cannot change any colour at a given Y.
  const first = relativeLuminance(start), last = relativeLuminance(end);
  const reverse = first > last || (first === last && start > end);
  const step = Math.round((reverse ? 1 - t : t) * resolution + 1e-10);
  const low = reverse ? end : start, high = reverse ? start : end;
  if (step <= 0) return low;
  if (step >= resolution) return high;
  return segment(low, high)[step];
}

/** Physical values must be normalized by the caller, with a diverging center at 0.5. */
export function interpolateRamp(colors: readonly string[], t: number, kind: PaletteKind): string {
  if (!Number.isFinite(t) || !colors.length) throw new RangeError('需要有效的色阶和归一化位置。');
  const n = colors.length;
  const phase = kind === 'cyclic';
  // For tiny negative phases, subtraction can round up to exactly one.
  const position = phase ? (t - Math.floor(t)) % 1 : Math.min(1, Math.max(0, t));
  if (kind === 'qualitative') return colors[Math.min(n - 1, Math.floor(position * n))];
  const x = position * (phase ? n : n - 1);
  const i = Math.floor(x);
  const next = (i + 1) % n;
  const f = x - i;
  if (kind === 'diverging' && n % 2 === 0 && i === n / 2 - 1 && f > 0) {
    // Even scales have no middle stop. Insert an uncoloured, slightly brighter bridge.
    const neutral = neutralBridge(colors[i], colors[next]);
    return f < 0.5 ? at(colors[i], neutral, 2 * f) : at(neutral, colors[next], 2 * f - 1);
  }
  return at(colors[i], colors[next], f);
}
