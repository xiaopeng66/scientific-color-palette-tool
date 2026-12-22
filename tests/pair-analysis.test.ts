import { describe, it, expect } from 'vitest';
import { getPaletteProofs } from '../src/accessibility';
import { getPaletteColors } from '../src/palette-library';
import { readRecipe } from '../src/studio-model';
import { analyzePairs, describeEncoding, pairIds, pairIndices, trackedPair } from '../src/pair-analysis';

const recipe = readRecipe({ kind: 'qualitative', paletteId: 'dark2', count: 5 });
const candidate = ['#1B9E77', '#B15A29', '#675EB2', '#A41E61', '#7EA000'];

describe('experimental group pair inspection', () => {
  it('reports the true nearest groups under each viewing condition and follows the same two after optimization', () => {
    const [normal, gray, , green] = getPaletteProofs(recipe.colors);
    expect(analyzePairs(normal)[0]).toMatchObject({ indices: [0, 4], delta: expect.closeTo(19.33, 2) });
    expect(analyzePairs(gray)[0]).toMatchObject({ indices: [2, 3], delta: expect.closeTo(1.96, 2) });
    expect(analyzePairs(green)[0]).toMatchObject({ indices: [1, 4], delta: expect.closeTo(3.36, 2) });
    const focus = pairIds(recipe.groups, [2, 3]);
    const after = getPaletteProofs(candidate)[1];
    expect(analyzePairs(after)[0].indices).toEqual([0, 4]);
    const tracked = trackedPair(after, recipe.groups, focus);
    expect(tracked.indices).toEqual([2, 3]);
    expect(tracked.delta).toBeGreaterThan(after.minimumDifference);
    expect(pairIndices([...recipe.groups].reverse(), focus)).toEqual([2, 1]);
    expect(pairIndices(recipe.groups.slice(0, 3), focus)).toBeUndefined();
  });

  it('keeps all 66 unordered pairs and all ties sorted on unrounded data in each vision mode', () => {
    const colors = getPaletteColors('paired', 12)!;
    colors[2] = colors[1] = colors[0];
    for (const proof of getPaletteProofs(colors)) {
      const pairs = analyzePairs(proof);
      expect(pairs).toHaveLength(66);
      expect(new Set(pairs.map(p => p.indices.join(','))).size).toBe(66);
      expect(pairs.every(p => p.indices[0] < p.indices[1])).toBe(true);
      expect(pairs.filter(p => p.delta === 0).length).toBeGreaterThanOrEqual(3);
      expect(pairs.every((p, i) => !i || pairs[i - 1].delta <= p.delta)).toBe(true);
    }
  });

  it('detects overridden series styles even when the automatic encoding switch is on', () => {
    const r = readRecipe({ ...recipe, settings: { lineStyle: 'solid', marker: 'circle' }, redundantEncoding: true });
    const check = describeEncoding(r, [0, 4]);
    expect(check.different).toBe(false);
    expect(check.patch).toBeDefined();
    const next = { ...r, ...check.patch };
    expect(next.colors).toEqual(r.colors);
    expect(describeEncoding(next, [0, 4]).different).toBe(true);
    const scatter = readRecipe({ ...r, chartKind: 'scatter', settings: { lineStyle: 'auto', marker: 'square' } });
    expect(describeEncoding(scatter, [0, 1]).different).toBe(false);
  });

  it('offers an effective visual channel for every coinciding pair in a twelve-series plot', () => {
    for (const chartKind of ['line', 'xrd', 'scatter', 'bar', 'multipanel']) {
      const r = readRecipe({ kind: 'qualitative', paletteId: 'paired', count: 12, chartKind, redundantEncoding: false });
      const proof = getPaletteProofs(r.colors)[0];
      for (const { indices } of analyzePairs(proof)) {
        const advice = describeEncoding(r, indices);
        expect(advice.different).toBe(false);
        expect(describeEncoding({ ...r, ...advice.patch }, indices).different).toBe(true);
      }
    }
  });

  it('prefers texture on filled charts and uses the actual paired hatch spacing and angle', () => {
    const r = readRecipe({ ...recipe, chartKind: 'errorbar' });
    const check = describeEncoding(r, [0, 4]);
    expect(check.patch?.settings?.texture).toBe(true);
    const after = describeEncoding({ ...r, ...check.patch }, [0, 4]);
    expect(after.different).toBe(true);
    expect(after.labels[0]).not.toBe(after.labels[1]);
  });
});
