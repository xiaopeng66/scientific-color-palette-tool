import { describe, expect, it } from 'vitest';
import { converter } from 'culori';
import { generateQualitative, sampleDiverging, sampleSequential } from '../src/color-engine';
import { getPaletteColors, listPalettes } from '../src/palette-library';

describe('scientific palette behavior', () => {
  it('keeps the canonical eight-color Okabe–Ito palette intact', () => {
    expect(getPaletteColors('okabe-ito', 8)).toEqual([
      '#E69F00',
      '#56B4E9',
      '#009E73',
      '#F0E442',
      '#0072B2',
      '#D55E00',
      '#CC79A7',
      '#000000',
    ]);
  });

  it('samples viridis from its canonical endpoints', () => {
    const colors = sampleSequential('viridis', 5);

    expect(colors).toHaveLength(5);
    expect(colors[0]).toBe('#440154');
    expect(colors[4]).toBe('#FDE725');
  });

  it('keeps viridis lightness ordered across equal data steps', () => {
    const toLab = converter('lab65');
    const lightness = sampleSequential('viridis', 7).map((color) => toLab(color)?.l ?? -1);

    expect(lightness.every((value, index) => index === 0 || value > lightness[index - 1])).toBe(true);
  });

  it('keeps the neutral center when sampling an odd diverging palette', () => {
    expect(sampleDiverging('rd-bu', 5)[2]).toBe('#F7F7F7');
  });

  it('generates a stable set of distinct custom category colors', () => {
    const first = generateQualitative(6, 222);
    const second = generateQualitative(6, 222);

    expect(first).toHaveLength(6);
    expect(second).toEqual(first);
    expect(new Set(first).size).toBe(6);
    expect(first.every((color) => /^#[0-9A-F]{6}$/.test(color))).toBe(true);
  });

  it('limits classic qualitative palettes to their published color count', () => {
    expect(getPaletteColors('set2', 8)).toHaveLength(8);
    expect(getPaletteColors('set2', 9)).toBeNull();
    expect(getPaletteColors('okabe-ito', 9)).toBeNull();
  });

  it('carries source and attribution metadata with curated palettes', () => {
    const palette = listPalettes('qualitative').find(({ id }) => id === 'okabe-ito');

    expect(palette?.sourceUrl).toBe('https://jfly.uni-koeln.de/color/');
    expect(palette?.attribution).toContain('Okabe');
    expect(palette?.license).toContain('Source attribution');
  });

  it('rejects unsupported custom category counts', () => {
    expect(() => generateQualitative(1)).toThrow(RangeError);
    expect(() => generateQualitative(13)).toThrow(RangeError);
  });
});
