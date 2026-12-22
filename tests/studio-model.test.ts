import { describe, expect, it } from 'vitest';
import { relativeLuminance } from '../src/accessibility';
import { getPaletteColors } from '../src/palette-library';
import { adjustStudio, resizePalette } from '../src/studio-engine';
import { groupNameKey, inputFor, neutralAdjustments, preset, presetCandidate, presetWithNotice, previewColors, protectedCandidate, readRecipe } from '../src/studio-model';

it('keeps complete Unicode characters and stable unique group IDs across repeated imports', () => {
  const id = 'A'.repeat(100);
  const name = `${'组'.repeat(19)}🔬样品`;
  const recipe = readRecipe({ name: `${'测'.repeat(39)}🔬`, count: 4, groups: [
    { id, name }, { id, name }, { id, name: `${'表'.repeat(23)}🔬` }, { id: 'a\u0001b', name: '\udfffX\ufffe' },
  ] });
  expect(recipe.name).toBe('测'.repeat(39));
  expect(recipe.groups.map(g => g.name)).toEqual([name, `${'组'.repeat(19)} (2)`, '表'.repeat(23), 'X']);
  expect(new Set(recipe.groups.map(g => g.id)).size).toBe(4);
  expect(recipe.groups.every(g => g.id.length <= 100)).toBe(true);
  expect(recipe.groups[3].id).toBe('a b');
  expect(readRecipe(recipe)).toEqual(recipe);
});

describe('saved adjustment compatibility', () => {
  const colors = ['#CB516B', '#40828E', '#EE7482'];
  const adjustmentBase = ['#AA4091', '#21867D', '#EC60A2'];
  const adjustments = { ...neutralAdjustments, hue: 21, chroma: 12, span: -50, retention: 23 };
  it.each([true, false])('keeps retention without an obsolete pivot, with saved baseline %s', withBaseline => {
    const saved = readRecipe({ colors, adjustmentBase: withBaseline ? colors : undefined, anchorIndex: 1, adjustmentAnchorIndex: 0, adjustments: { retention: 40 } });
    expect(saved.adjustments.retention).toBe(40);
    expect(saved.adjustmentAnchorIndex).toBeUndefined();
  });
  it.each(['complementary', 'triadic', 'split', 'monochromatic'])('starts the next %s edit at the saved HEX codes after a legacy span change', linkRule => {
    const recipe = readRecipe({ colors, adjustmentBase, adjustments, linkRule });
    expect(recipe.colors).toEqual(colors);
    expect(recipe.adjustments).toEqual({ ...neutralAdjustments, retention: 23 });
    expect(readRecipe(recipe)).toEqual(recipe);
    const input = inputFor(recipe);
    const edited = adjustStudio({ ...input, colors: recipe.adjustmentBase }, { ...recipe.adjustments, lightness: 1 });
    expect(edited.colors).toEqual(adjustStudio(input, { lightness: 1, retention: 23 }).colors);
  });

  it.each([['analogous', -50], ['triadic', 0]] as const)('keeps compatible %s controls and reset target', (linkRule, span) => {
    const saved = { colors, adjustmentBase, linkRule, adjustments: { ...adjustments, span } };
    expect(readRecipe(saved)).toMatchObject(saved);
  });
});

describe('protected palette candidates', () => {
  const pairedColors = ['#1B9E77', '#00533C', '#7570B3', '#BCBAF0', '#66A61E', '#345C00'];
  const pairDirections = (recipe: ReturnType<typeof readRecipe>, colors: string[]) => recipe.groups.flatMap((group, first) => {
    if (!group.role.endsWith('A')) return [];
    const second = recipe.groups.findIndex(entry => entry.role === `${group.role.slice(0, -1)}B`);
    return second < 0 ? [] : [Math.sign(relativeLuminance(colors[first]) - relativeLuminance(colors[second]))];
  });

  it.each([false, true])('fits preset pairs in their established directions with reordered groups %s', reverse => {
    const initial = readRecipe({ colors: pairedColors, relation: 'paired', locks: [false, true, false, false, true] });
    const current = reverse ? { ...initial, colors: [...initial.colors].reverse(), groups: [...initial.groups].reverse(), locks: [...initial.locks].reverse() } : initial;
    const snapshot = structuredClone(current);
    const result = presetCandidate('set3', current);
    expect(result.colors).not.toBeNull();
    expect(pairDirections(current, result.colors!)).toEqual(pairDirections(current, current.colors));
    expect(new Set(result.colors).size).toBe(current.colors.length);
    current.locks.forEach((locked, index) => { if (locked) expect(result.colors![index]).toBe(current.colors[index]); });
    expect(result.notice).toContain('配对方向');
    expect(current).toEqual(snapshot);
    expect(preset('set3', current)?.groups).toEqual(current.groups);
    expect(preset('set3', current)?.relation).toBe('paired');
  });

  it('refuses exact pair inversions while leaving a compatible source unchanged', () => {
    const current = readRecipe({ colors: pairedColors, relation: 'paired' });
    const source = getPaletteColors('set3', 6)!;
    const untouched = [...source];
    expect(protectedCandidate(source, current, 'exact')).toMatchObject({ colors: null, notice: expect.stringContaining('配对明暗方向冲突') });
    expect(source).toEqual(untouched);
    expect(protectedCandidate(pairedColors, current, 'exact').colors).toEqual(pairedColors);
  });

  it('leaves odd unpaired stops and originally equal pairs unconstrained', () => {
    const current = readRecipe({ colors: pairedColors.slice(0, 5), relation: 'paired' });
    const source = getPaletteColors('set3', 5)!;
    const result = protectedCandidate(source, current);
    expect(result.colors![4]).toBe(source[4]);
    expect(pairDirections(current, result.colors!)).toEqual(pairDirections(current, current.colors));
    const equal = readRecipe({ colors: ['#777777', '#777777', '#123456'], relation: 'paired' });
    expect(protectedCandidate(source.slice(0, 3), equal, 'exact').colors).toEqual(source.slice(0, 3));
  });

  it('reassigns displaced preset colors but rejects duplicate explicit matches', () => {
    const current = readRecipe({ colors: ['#D95F02','#000033','#557788'], locks: [true] });
    const candidate = presetCandidate('dark2', current);
    expect(candidate.colors).toEqual(['#D95F02','#1B9E77','#7570B3']);
    expect(preset('dark2', current)?.colors).toEqual(candidate.colors);
    expect(protectedCandidate(getPaletteColors('dark2', 3)!, current, 'exact').colors).toBeNull();
    const cyclic = readRecipe({ ...current, kind: 'cyclic' });
    expect(protectedCandidate(['#113355','#D95F02','#994400'], cyclic).colors).toBeNull();
  });

  it('preserves layer order when applying and extending a preset, even after a reversal', () => {
    const current = readRecipe({ relation: 'layered' });
    const next = preset('set2', current)!;
    expect(next.colors).toEqual(previewColors('set2', current));
    const y = next.colors.map(relativeLuminance);
    expect(y.slice(1).every((value,i) => value > y[i])).toBe(true);
    expect(resizePalette(inputFor(next), 6).colors).toHaveLength(6);
    const reversed = readRecipe({ ...next, colors: [...next.colors].reverse(), groups: [...next.groups].reverse(), locks: [false, false, true] });
    const result = preset('set2', reversed)!;
    expect(result.colors[2]).toBe(next.colors[2]);
    const z = result.colors.map(relativeLuminance);
    expect(z.slice(1).every((value,i) => value < z[i])).toBe(true);
    expect(protectedCandidate(next.colors, reversed, 'exact').colors).toBeNull();
  });

  it.each([0, 1, 4])('keeps Viridis stop %i and uses the original Blues direction, including at the endpoints', index => {
    const current = readRecipe({ kind: 'sequential', locks: Array.from({ length: 5 }, (_, i) => i === index) });
    const result = presetCandidate('blues', current);
    const colors = result.colors!;
    expect(colors[index]).toBe(current.colors[index]);
    const y = colors.map(relativeLuminance);
    y.slice(1).forEach((value, i) => expect(value).toBeLessThan(y[i]));
    expect(preset('blues', current)?.colors).toEqual(colors);
    expect(presetWithNotice('blues', current)).toMatchObject({ recipe: { colors }, notice: result.notice });
    expect(previewColors('blues', current)).toEqual(colors);
    expect(protectedCandidate(getPaletteColors('blues', 5)!, current)).toEqual(result);
  });

  it('rejects incompatible locked stops and preserves the working recipe', () => {
    const current = readRecipe({ kind: 'sequential', locks: [true, false, false, false, true] });
    const original = structuredClone(current);
    const result = presetCandidate('blues', current);
    expect(result.colors).toBeNull();
    expect(result.notice).toContain('锁定色');
    expect(previewColors('blues', current)).toBeNull();
    expect(preset('blues', current)).toBeUndefined();
    expect(presetWithNotice('blues', current)).toEqual({ recipe: undefined, notice: result.notice });
    expect(current).toEqual(original);
  });

  it('blocks a pure black start that would flatten a decreasing scale', () => {
    const current = readRecipe({ kind: 'sequential', colors: ['#000000', '#616161', '#FFFFFF'], locks: [true] });
    expect(presetCandidate('blues', current).colors).toBeNull();
  });

  it.each([5, 6])('orders both arms of a %i-stop diverging scale around a locked stop', count => {
    const colors = getPaletteColors('rd-bu', count)!;
    const left = Math.floor((count - 1) / 2);
    const right = Math.ceil((count - 1) / 2);
    colors[left] = '#888888';
    const locks = colors.map((_, i) => i === left);
    const current = readRecipe({ kind: 'diverging', colors, locks });
    const fit = presetCandidate('coolwarm', current).colors!;
    expect(fit[left]).toBe(colors[left]);
    const y = fit.map(relativeLuminance);
    for (let i = 0; i < left; i++) expect(y[i]).toBeLessThan(y[i + 1]);
    for (let i = right; i < count - 1; i++) expect(y[i]).toBeGreaterThan(y[i + 1]);
    const conflict = readRecipe({ ...current, colors: ['#DDDDDD', ...colors.slice(1)], locks: [true, ...locks.slice(1)] });
    expect(presetCandidate('coolwarm', conflict).colors).toBeNull();
  });

  it('leaves the source HEX codes intact when the protected stop already fits', () => {
    const target = getPaletteColors('viridis', 5)!;
    const current = readRecipe({ kind: 'sequential', colors: ['#000000', ...target.slice(1)], locks: [true] });
    expect(presetCandidate('viridis', current).colors).toEqual(current.colors);
    expect(presetCandidate('blues', { ...current, locks: [] }).colors).toEqual(getPaletteColors('blues', 5));
  });
});

it('uses the import matching rules while extending and reopening experimental groups', () => {
  const recipe = readRecipe({ groups: [{ name: '组  F' }, { name: '组\u3000G' }] });
  const expanded = resizePalette(inputFor(recipe), 7);
  expect(expanded.groups.slice(0, 5)).toEqual(recipe.groups);
  expect(new Set(expanded.groups.map(g => groupNameKey(g.name))).size).toBe(7);
  expect(readRecipe({ ...recipe, ...expanded }).groups).toEqual(expanded.groups);
});

describe('chart-aware color input', () => {
  it.each(['bar', 'errorbar'])('models the visible fill for a soft, untextured %s chart', chartKind => {
    const recipe = readRecipe({ chartKind, settings: { barFill: 'soft', texture: false } });
    expect(inputFor(recipe).fillModel).toEqual({ opacity: 0.5 });
  });

  it.each([
    { chartKind: 'bar', settings: { barFill: 'soft', texture: true } },
    { chartKind: 'bar', settings: { barFill: 'solid', texture: false } },
    { chartKind: 'line', settings: { barFill: 'soft', texture: false } },
    { chartKind: 'errorbar', settings: { barFill: 'hollow', texture: false } },
  ])('leaves complex or opaque chart layers on the nominal color model (%o)', input => {
    expect(inputFor(readRecipe(input)).fillModel).toBeUndefined();
  });
});
