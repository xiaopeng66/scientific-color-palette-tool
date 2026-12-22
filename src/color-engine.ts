import { clampGamut, differenceCiede2000, formatHex } from 'culori';
import { getPaletteColors, getPaletteDefinition, minColors, sampleInterpolator } from './palette-library';

const compareCiede2000 = differenceCiede2000();
const clipToSrgb = clampGamut('rgb');
const lightnessSteps = [0.5, 0.57, 0.64, 0.71];
const chromaSteps = [0.12, 0.16, 0.2, 0.24];

function normalizeHue(hue: number): number {
  return ((hue % 360) + 360) % 360;
}

function oklchHex(lightness: number, chroma: number, hue: number): string {
  const clipped = clipToSrgb({ mode: 'oklch', l: lightness, c: chroma, h: hue });
  const hex = formatHex(clipped);
  if (!hex) throw new Error('无法把候选颜色转换为 sRGB。');
  return hex.toUpperCase();
}

function candidateColors(seedHue: number): string[] {
  const colors = new Set<string>([oklchHex(0.64, 0.16, seedHue)]);

  for (const lightness of lightnessSteps) {
    for (const chroma of chromaSteps) {
      for (let hue = 0; hue < 360; hue += 5) {
        colors.add(oklchHex(lightness, chroma, hue));
      }
    }
  }

  return [...colors];
}

function minimumDistance(color: string, selected: readonly string[]): number {
  return Math.min(...selected.map((previous) => compareCiede2000(previous, color)));
}

function validateCount(count: number): void {
  if (!Number.isInteger(count) || count < 2 || count > 12) {
    throw new RangeError('自定义类别色数量应为 2 到 12。');
  }
}

/**
 * Creates a reproducible qualitative palette by greedily maximizing its
 * minimum pairwise CIEDE2000 distance over a gamut-clipped OKLCH candidate set.
 */
export function generateQualitative(count: number, seedHue = 222): string[] {
  validateCount(count);
  if (!Number.isFinite(seedHue)) throw new RangeError('起始色相必须是有限数字。');

  const hue = normalizeHue(seedHue);
  const selected = [oklchHex(0.64, 0.16, hue)];
  const candidates = candidateColors(hue);

  while (selected.length < count) {
    let bestColor: string | undefined;
    let bestDistance = Number.NEGATIVE_INFINITY;

    for (const candidate of candidates) {
      if (selected.includes(candidate)) continue;
      const distance = minimumDistance(candidate, selected);
      if (distance > bestDistance) {
        bestDistance = distance;
        bestColor = candidate;
      }
    }

    if (!bestColor) throw new Error('候选色不足，无法生成所需数量。');
    selected.push(bestColor);
  }

  return selected;
}

export function sampleSequential(paletteId: string, count: number): string[] {
  const definition = getPaletteDefinition(paletteId);
  if (definition?.kind !== 'sequential' || !definition.interpolate) return [];
  return sampleInterpolator(definition.interpolate, count);
}

export function sampleDiverging(paletteId: string, count: number): string[] {
  const definition = getPaletteDefinition(paletteId);
  if (definition?.kind !== 'diverging') return [];
  return getPaletteColors(paletteId, count) ?? [];
}

export function getCustomPalette(count: number, seedHue = 222): string[] {
  return generateQualitative(count, seedHue);
}

export function getPaletteInterpolation(paletteId: string, count: number): string[] {
  const definition = getPaletteDefinition(paletteId);
  if (!definition?.interpolate || count < minColors(definition.kind)) return [];
  if (definition.kind === 'cyclic') return getPaletteColors(paletteId, count) ?? [];
  return sampleInterpolator(definition.interpolate, count);
}
