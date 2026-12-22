import type { PaletteKind } from './palette-library';
import { scaleBin, scaleColors, scaleFraction, scalePosition, scaleSampleIndex, wrapPhase } from './scale';
import type { ScaleSettings } from './studio-types';

type ValueKind = Exclude<PaletteKind, 'qualitative'>;
type Reading = { error: string } | { value: number; color: string; position: number; detail: string };

/** One colour table per scale. Changing a reading does not regenerate the ramp. */
export function createScaleLookup(colors: string[], kind: ValueKind, scale: ScaleSettings) {
  const { min, max, continuous } = scale;
  const cyclic = kind === 'cyclic';
  const unit = cyclic ? '°' : '';
  const samples = continuous ? scaleColors(colors, kind, scale) : colors;
  const edges = continuous ? [] : Array.from({ length: colors.length + 1 }, (_, i) => scaleFraction(i, colors.length, kind, scale));
  const collapsed = edges.some((edge, i) => i > 0 && edge <= edges[i - 1]);
  const bin = continuous ? undefined : scaleBin(colors.length, kind, scale);

  function read(raw: string): Reading {
    const text = raw.trim().replace(/^−/, '-');
    const input = Number(text);
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(input)
        || (input === 0 && /[1-9]/.test(text.split(/e/i)[0]))) return { error: '请输入有效数值，可用科学计数法。' };
    if (scale.scale === 'log' && input <= 0) return { error: '对数色标只接受正数。' };
    if (!cyclic && (input < min || input > max)) return { error: `超出量程，请输入 ${min} 至 ${max} 之间的数值。` };
    if (collapsed) return { error: '分级边界重合，请减少色阶或扩大量程。' };
    const value = cyclic ? wrapPhase(input, scale) : input;
    const position = scalePosition(value, kind, scale);
    const i = bin ? bin(value) : scaleSampleIndex(position, samples.length);
    const interval = bin ? `[${edges[i]}${unit}, ${edges[i + 1]}${unit}${!cyclic && i === colors.length - 1 ? ']' : ')'}` : '';
    const detail = bin ? `第 ${i + 1} 阶 · ${interval}` : `连续映射 · 第 ${i + 1} / ${samples.length} 色`;
    return { value, color: samples[i], position, detail: cyclic ? `${value}° · ${detail}` : detail };
  }
  return { samples, read };
}
