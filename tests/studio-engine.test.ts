import { describe, expect, it } from 'vitest';
import { converter, differenceCiede2000 } from 'culori';
import { contrastRatio, getLuminanceStructure, getMinimumPairwiseDifference, relativeLuminance, simulateColor } from '../src/accessibility';
import { getPaletteInterpolation } from '../src/color-engine';
import { getPaletteColors } from '../src/palette-library';
import { hasFixedSpan } from '../src/palette-linking';
import {
  adjustStudio, editPalette, groupRoles, interpolateRamp, optimizeAsync, resizePalette, setRampEndpoint, studioMetrics,
  type EngineInput, type Group, type Relation,
} from '../src/studio-engine';

const oklch = converter('oklch');
const categories: EngineInput = { colors: getPaletteColors('dark2', 5)!, locks: [], kind: 'qualitative', anchorIndex: 0 };
const sequential: EngineInput = { ...categories, kind: 'sequential', colors: getPaletteColors('viridis', 5)! };
const groups: Group[] = ['标准', '材料 A', '材料 B', '材料 C', '材料 D'].map((name, i) => ({ name, role: '等权组', id: `sample-${i}` }));
const arc = (a: string, b: string) => ((oklch(b)!.h! - oklch(a)!.h! + 540) % 360) - 180;

describe('linked gestures on established colour relationships', () => {
  it.each(['complementary', 'triadic', 'split', 'analogous', 'monochromatic', 'distinct'] as const)('keeps each %s branch when editing the second group', rule => {
    const input = { ...categories, rule };
    const colors = editPalette(input, input.colors[0], true).colors;
    const start = { ...input, colors, anchorIndex: 1, locks: [false, false, false, true] };
    const small = `#${(parseInt(colors[1].slice(1), 16) + 1).toString(16).padStart(6, '0').toUpperCase()}`;
    const fine = editPalette(start, small);
    expect(fine.colors[1]).toBe(small);
    colors.forEach((c, i) => expect(Math.abs(arc(c, fine.colors[i]))).toBeLessThan(3));
    const target = '#4979CA';
    const move = editPalette(start, target);
    expect(move.colors[1]).toBe(target);
    expect(move.colors[3]).toBe(colors[3]);
    colors.forEach((c, i) => {
      if (i === 3) return;
      expect(move.colors[i]).not.toBe(c);
      expect(Math.abs(arc(c, move.colors[i]) - arc(colors[1], target))).toBeLessThan(2);
    });
    expect(editPalette(start, colors[1]).colors).toEqual(colors);
  });

  it.each(['complementary', 'triadic', 'split', 'monochromatic'] as const)('holds the %s span fixed while allowing rotation around a locked reference', rule => {
    const input = { ...categories, rule, locks: [true] };
    const colors = editPalette(input, input.colors[0], true).colors;
    const start = { ...input, colors };
    expect(hasFixedSpan(input.kind, rule)).toBe(true);
    expect(adjustStudio(start, { span: 80 }).colors).toEqual(colors);
    const moved = adjustStudio(start, { hue: 68, span: 80, warmth: 25 }).colors;
    expect(moved[0]).toBe(colors[0]);
    colors.slice(1).forEach((c, i) => {
      expect(moved[i + 1]).not.toBe(c);
      expect(Math.abs(arc(c, moved[i + 1]) - arc(colors[1], moved[1]))).toBeLessThan(2);
    });
  });

  it('spreads free hues without splitting neighbours across the 180° boundary', () => {
    const colors = ['#1B9E77', '#CE77A7', '#DA8DB6', '#B05D31'];
    const spread = adjustStudio({ ...categories, colors }, { span: 80 }).colors;
    expect(Math.abs(arc(spread[1], spread[2]))).toBeLessThan(2);
    expect(Math.abs(arc(spread[0], spread[3]))).toBeGreaterThan(Math.abs(arc(colors[0], colors[3])));
  });
});

describe('stable experimental groups', () => {
  it.each([['equal', 5], ['control', 8]] as const)('adds distinct monochromatic groups through twelve in the %s relationship', (relation, count) => {
    const source: EngineInput = { ...categories, rule: 'monochromatic', relation, colors: getPaletteColors('dark2', count)! };
    const built = editPalette(source, source.colors[0], true);
    expect(new Set(built.colors).size).toBe(count);
    let current: EngineInput = { ...source, colors: built.colors, locks: [false, true] };
    for (let size = count + 1; size <= 12; size++) {
      const next = resizePalette(current, size);
      expect(next.applied).toBe(true);
      expect(next.colors.slice(0, size - 1)).toEqual(current.colors);
      expect(next.locks[1]).toBe(true);
      expect(getMinimumPairwiseDifference(next.colors)).toBeGreaterThan(3);
      expect(Math.abs(arc(source.colors[0], next.colors.at(-1)!))).toBeLessThan(3);
      current = { ...current, ...next };
    }
  });

  it('retains two identical protected colors and identifies the remaining collision', () => {
    const source = { ...categories, colors: ['#336699', '#336699', '#112233'], rule: 'monochromatic' as const, locks: [false, true] };
    const rebuilt = editPalette(source, source.colors[0], true);
    expect(rebuilt.colors.slice(0, 2)).toEqual(source.colors.slice(0, 2));
    expect(rebuilt.notice).toContain('重色');
  });

  it('protects previously distinct pairs without treating existing duplicates as new conflicts', () => {
    const source = { ...categories, colors: ['#336699', '#336699', '#112233'], locks: [false, false, true] };
    const shifted = adjustStudio(source, { hue: 60 });
    expect(shifted.applied).toBe(true);
    expect(shifted.colors[0]).toBe(shifted.colors[1]);
    expect(shifted.colors[0]).not.toBe(source.colors[0]);
    const blocked = editPalette(source, source.colors[2]);
    expect(blocked.applied).toBe(false);
    expect(blocked.notice).toContain('重色');
    expect(blocked.colors).toEqual(source.colors);
  });

  it.each([['set2', { lightness: 100 }], ['dark2', { lightness: -100, chroma: -100 }]] as const)('limits a %s adjustment before originally distinct groups become indistinguishable', (id, changes) => {
    const colors = getPaletteColors(id, 8)!;
    const result = adjustStudio({ ...categories, colors }, changes);
    expect(result.applied).toBe(true);
    expect(result.colors).not.toEqual(colors);
    expect(getMinimumPairwiseDifference(result.colors)).toBeGreaterThanOrEqual(3);
    expect(result.notice).toMatch(/第 \d+、\d+ 色.*整套调整幅度.*%/);
    const near = ['#767676', '#777777', ...colors];
    const locked = adjustStudio({ ...categories, colors: near, locks: [true, true] }, changes);
    expect(locked.applied).toBe(true);
    expect(locked.colors.slice(0, 2)).toEqual(near.slice(0, 2));
    expect(getMinimumPairwiseDifference(locked.colors.slice(2))).toBeGreaterThanOrEqual(3);
  });

  it('protects the brightness direction of locked pairs after group reordering', () => {
    const source = { ...categories, relation: 'paired' as const, colors: getPaletteColors('dark2', 6)! };
    const built = editPalette(source, source.colors[0], true);
    const order = [0, 2, 4, 3, 1, 5];
    const roles = groupRoles('paired', order.length, 0);
    const input = { ...source, locks: order.map(i => i === 1), colors: order.map(i => built.colors[i]),
      groups: order.map(i => ({ name: String(i), id: String(i), role: roles[i] })) };
    const result = adjustStudio(input, { lightness: -100 });
    expect(result.applied).toBe(true);
    expect(result.colors[0]).not.toBe(input.colors[0]);
    expect(result.colors[4]).toBe(input.colors[4]);
    expect(relativeLuminance(result.colors[0])).toBeGreaterThan(relativeLuminance(result.colors[4]));
    expect(result.notice).toContain('配对明暗');
    const invalid = editPalette(input, '#000000');
    expect(invalid.applied).toBe(false);
    expect(invalid.colors).toEqual(input.colors);
  });

  it.each(['dark2', 'rd-bu', 'twilight'])('limits an extreme %s adjustment as a family before any HEX collision', id => {
    const kind = id === 'dark2' ? 'qualitative' : id === 'rd-bu' ? 'diverging' : 'cyclic';
    const input: EngineInput = { ...categories, kind, colors: getPaletteColors(id, id === 'dark2' ? 5 : 6)!, relation: 'control' };
    if (kind === 'qualitative') input.colors = editPalette(input, input.colors[0], true).colors;
    const lightness = id === 'dark2' ? 90 : 100;
    const brighter = adjustStudio(input, { lightness });
    expect(brighter.applied).toBe(true);
    expect(brighter.notice).toContain('重色');
    expect(new Set(brighter.colors).size).toBe(input.colors.length);
    expect(brighter.colors).not.toEqual(input.colors);
    expect(adjustStudio(input, { lightness, retention: 100 }).colors).toEqual(input.colors);
    expect(adjustStudio(input, { lightness: 0 }).colors).toEqual(input.colors);
    const locked = adjustStudio({ ...input, locks: [false, false, false, true] }, { lightness });
    expect(locked.colors[3]).toBe(input.colors[3]);
    expect(new Set(locked.colors).size).toBe(input.colors.length);
  });

  it('keeps relative luminance strictly ordered through twelve layers and when refilling an interleaved gap', () => {
    const source: EngineInput = { ...categories, relation: 'layered' };
    let current: EngineInput = { ...source, ...editPalette(source, source.colors[0], true) };
    for (let size = 6; size <= 12; size++) {
      const next = resizePalette(current, size);
      expect(next.applied).toBe(true);
      expect(next.colors.slice(0, -1)).toEqual(current.colors);
      expect(relativeLuminance(next.colors.at(-1)!)).toBeGreaterThan(relativeLuminance(next.colors.at(-2)!));
      current = { ...current, ...next };
    }
    const order = [5, 4, 1, 0, 3];
    const partial = { ...source, colors: order.map(i => current.colors[i]), groups: order.map(i => current.groups![i]), anchorIndex: 3 };
    const inserted = resizePalette(partial, 6);
    expect(inserted.colors.slice(0, -1)).toEqual(partial.colors);
    expect(inserted.groups[5].role).toBe('层级 3');
    expect(relativeLuminance(inserted.colors[5])).toBeGreaterThan(relativeLuminance(current.colors[1]));
    expect(relativeLuminance(inserted.colors[5])).toBeLessThan(relativeLuminance(current.colors[3]));
  });

  it('refuses an additional layer above white without changing any slot', () => {
    const source: EngineInput = { ...categories, relation: 'layered', colors: ['#333333', '#FFFFFF'] };
    const next = resizePalette(source, 3);
    expect(next.applied).toBe(false);
    expect(next.colors).toEqual(source.colors);
    expect(next.notice).toContain('亮度间隔');
  });

  it('keeps all twelve layers distinct after brightening and restores the exact baseline on reset', () => {
    const source: EngineInput = { ...categories, relation: 'layered' };
    let current: EngineInput = { ...source, ...editPalette(source, source.colors[0], true) };
    for (let size = 6; size <= 12; size++) current = { ...current, ...resizePalette(current, size) };
    expect(current.colors).toHaveLength(12);
    const original = [...current.colors];
    for (const locks of [[], [false, false, true]]) {
      const input = { ...current, locks };
      const brighter = adjustStudio(input, { lightness: 10 });
      expect(brighter.applied).toBe(true);
      expect(brighter.notice).toContain('层级');
      const y = brighter.colors.map(relativeLuminance);
      expect(y[0]).toBeGreaterThan(relativeLuminance(original[0]));
      y.slice(1).forEach((value, i) => expect(value).toBeGreaterThan(y[i]));
      if (locks[2]) expect(brighter.colors[2]).toBe(original[2]);
      expect(adjustStudio(input, { lightness: 0 }).colors).toEqual(original);
      expect(adjustStudio(input, { lightness: 10, retention: 100 }).colors).toEqual(original);
    }
  });

  it('honours layer IDs after reordering during a linked edit and rejects conflicts with locks', () => {
    const source: EngineInput = { ...categories, relation: 'layered' };
    const built = editPalette(source, source.colors[0], true);
    const roles = groupRoles('layered', 5, 0);
    const order = [3, 0, 4, 2, 1];
    const input = { ...source, colors: order.map(i => built.colors[i]), anchorIndex: 1,
      groups: order.map(i => ({ ...groups[i], role: roles[i] })) };
    const linked = editPalette(input, '#00FFFF');
    expect(linked.applied).toBe(true);
    expect(linked.colors[1]).toBe('#00FFFF');
    const y = roles.map((_, i) => relativeLuminance(linked.colors[order.indexOf(i)]));
    y.slice(1).forEach((value, i) => expect(value).toBeGreaterThan(y[i]));
    const blocked = editPalette({ ...input, locks: [true] }, '#00FFFF');
    expect(blocked.applied).toBe(false);
    expect(blocked.notice).toContain('亮度间隔');
    expect(blocked.colors).toEqual(input.colors);
  });

  it('keeps locked and selected identities through shrinking and extending', () => {
    const source = { ...categories, groups, locks: [false, false, false, false, true], anchorIndex: 2 };
    const fewer = resizePalette(source, 2);
    expect(fewer.groups).toEqual([groups[2], groups[4]]);
    expect(fewer.colors).toEqual([source.colors[2], source.colors[4]]);
    expect(fewer.locks).toEqual([false, true]);
    expect(fewer.anchorIndex).toBe(0);
    const more = resizePalette({ ...source, ...fewer }, 6);
    expect(more.colors.slice(0, 2)).toEqual(fewer.colors);
    expect(new Set(more.groups.map(g => g.id)).size).toBe(6);
    expect(new Set(more.colors).size).toBe(6);
    const refused = resizePalette({ ...source, locks: [true, true, true] }, 2);
    expect(refused.applied).toBe(false);
    expect(refused.colors).toEqual(source.colors);
    expect(refused.groups).toEqual(groups);
  });

  it('allows a locked reference to guide a rule but refuses edits to the reference', () => {
    const source = { ...categories, locks: [true], rule: 'triadic' as const };
    const next = editPalette(source, source.colors[0], true);
    expect(next.applied).toBe(true);
    expect(next.colors[0]).toBe(source.colors[0]);
    const arc = (oklch(next.colors[1])!.h! - oklch(next.colors[0])!.h! + 360) % 360;
    expect(Math.abs(arc - 120)).toBeLessThan(2);
    expect(editPalette(source, '#457ABC').applied).toBe(false);
    expect(editPalette({ ...source, locks: [true, true, true, true, true] }, source.colors[0], true).applied).toBe(false);
  });

  it.each<Relation>(['control', 'focus', 'paired', 'layered', 'primary'])('keeps %s roles through a different anchor', relation => {
    const roles = groupRoles(relation, 5, 2);
    const input = { ...categories, anchorIndex: 2, groups: groups.map((g, i) => ({ ...g, role: roles[i] })), relation };
    const rebuilt = editPalette(input, input.colors[2], true);
    expect(rebuilt.colors[2]).toBe(input.colors[2]);
    expect(rebuilt.colors).not.toEqual(input.colors);
    const next = resizePalette({ ...input, colors: rebuilt.colors, anchorIndex: 1 }, 6);
    expect(next.groups.slice(0, 5)).toEqual(input.groups);
    expect(next.colors.slice(0, 5)).toEqual(rebuilt.colors);
  });

  it('adjusts the complete unlocked palette and exactly restores a zero-delta or fully retained gesture', () => {
    const input = { ...categories, locks: [false, true] };
    const changes = { hue: 70, lightness: 15, chroma: -20, span: -25, lightnessSpan: 70, warmth: -55, emphasis: 44 };
    const moved = adjustStudio(input, changes);
    expect(moved.colors[1]).toBe(input.colors[1]);
    expect(moved.colors.filter((c, i) => c !== input.colors[i])).toHaveLength(4);
    expect(adjustStudio(input, { ...changes, retention: 100 }).colors).toEqual(input.colors);
    expect(adjustStudio(input, { hue: 0 }).colors).toEqual(input.colors);
  });

  it('does not collapse other groups when the reference is achromatic', () => {
    const source = { ...categories, colors: getPaletteColors('paired', 12)! };
    for (const rule of ['preserve', 'monochromatic', 'triadic', 'split'] as const) {
      for (const target of ['#FFFFFF', '#000000']) {
        const result = editPalette({ ...source, rule }, target);
        expect(result.colors[0]).toBe(target);
        expect(new Set(result.colors).size).toBe(12);
      }
    }
  });
});

describe('physical scale interpolation', () => {
  it.each(['duo', 'mono', 'multi'] as const)('limits one-code shadow changes on either %s endpoint', ramp => {
    const distance = differenceCiede2000();
    for (const side of ['start', 'end'] as const) {
      const colors = getPaletteColors('viridis', 7)!;
      if (side === 'end') colors.reverse();
      const input = { ...sequential, colors, ramp, locks: [false, false, false, true] };
      const baseline = setRampEndpoint(input, side, '#000000');
      expect(baseline.applied).toBe(true);
      for (const target of ['#000001', '#010000', '#000100']) {
        const moved = setRampEndpoint(input, side, target);
        expect(moved.applied).toBe(true);
        expect(moved.colors[side === 'start' ? 0 : 6]).toBe(target);
        expect(moved.colors[3]).toBe(colors[3]);
        moved.colors.forEach((color, i) => expect(distance(baseline.colors[i], color)).toBeLessThan(3));
      }
    }
  });

  it('limits hue swings at nearly black pivots and avoids cumulative fading on separate mono edits', () => {
    const distance = differenceCiede2000();
    const source = { ...sequential, ramp: 'mono' as const, colors: getPaletteColors('viridis', 7)! };
    const black = setRampEndpoint(source, 'start', '#000000');
    const near = setRampEndpoint(source, 'start', '#000100');
    expect(black.applied && near.applied).toBe(true);
    near.colors.forEach((color, i) => expect(distance(black.colors[i], color)).toBeLessThan(3));
    const blue = { ...source, colors: getPaletteColors('blues', 7)! };
    const first = setRampEndpoint(blue, 'start', '#EFF3FF');
    let current = first;
    for (let step = 0; step < 8; step++) {
      const target = step % 2 ? '#EFF3FF' : '#EFF3FE';
      current = setRampEndpoint({ ...blue, colors: current.colors }, 'start', target);
      expect(current.colors[0]).toBe(target);
      current.colors.forEach((color, i) => expect(distance(first.colors[i], color)).toBeLessThan(1.5));
    }
  });

  it.each([['viridis', '#7F817F', '#80817F'], ['blues', '#80807F', '#81807F']])('keeps a %s endpoint nudge smooth near the grey axis', (id, a, b) => {
    const input = { ...sequential, colors: getPaletteColors(id, 7)! };
    const distance = differenceCiede2000();
    for (const ramp of ['multi', 'mono', 'duo'] as const) {
      const first = setRampEndpoint({ ...input, ramp }, 'start', a);
      const next = setRampEndpoint({ ...input, ramp }, 'start', b);
      expect(first.applied && next.applied).toBe(true);
      expect(next.colors[0]).toBe(b);
      if (ramp !== 'mono') expect(next.colors.at(-1)).toBe(input.colors.at(-1));
      next.colors.forEach((color, i) => expect(distance(first.colors[i], color)).toBeLessThan(3));
    }
    expect(setRampEndpoint(input, 'start', input.colors[0]).colors).toEqual(input.colors);
    const locked = setRampEndpoint({ ...input, locks: [false, false, false, false, true] }, 'start', b);
    expect(locked.applied).toBe(true);
    expect(locked.colors[4]).toBe(input.colors[4]);
  });

  it('preserves all control points in a periodic map and exactly closes the circular seam', () => {
    const colors = getPaletteInterpolation('twilight', 8);
    expect(colors[7]).not.toBe(colors[0]);
    colors.forEach((c, i) => expect(interpolateRamp(colors, i / 8, 'cyclic')).toBe(c));
    expect(interpolateRamp(colors, 1, 'cyclic')).toBe(colors[0]);
    expect(interpolateRamp(colors, -0.125, 'cyclic')).toBe(colors[7]);
    expect(interpolateRamp(colors, -1e-22, 'cyclic')).toBe(colors[0]);
    const moved = editPalette({ ...categories, colors, kind: 'cyclic' }, '#785733');
    expect(moved.colors[0]).toBe('#785733');
    expect(interpolateRamp(moved.colors, 1, 'cyclic')).toBe('#785733');
  });

  it('mirrors all samples across the same physical coordinate, including near-equal Y and half-step ties', () => {
    for (const [kind, colors] of [
      ['sequential', ['#000000', '#FF0000', '#009500', '#FFFFFF']],
      ['sequential', getPaletteColors('viridis', 7)!],
      ['diverging', getPaletteColors('vik', 6)!],
      ['cyclic', getPaletteColors('twilight', 7)!],
    ] as const) {
      const backward = [...colors].reverse();
      const offset = kind === 'cyclic' ? 1 - 1 / colors.length : 1;
      const points = Array.from({ length: 513 }, (_, i) => i / 512);
      expect(points.map(t => interpolateRamp(colors, t, kind))).toEqual(points.map(t => interpolateRamp(backward, offset - t, kind)));
    }
  });

  it.each(['viridis', 'blues', 'cividis'])('preserves the %s direction across the interpolated samples after a global hue rotation', id => {
    const input = { ...sequential, colors: getPaletteColors(id, 8)! };
    const adjusted = adjustStudio(input, { hue: 156, lightnessSpan: 21, warmth: -67 });
    const dense = Array.from({ length: 1025 }, (_, i) => interpolateRamp(adjusted.colors, i / 1024, 'sequential'));
    const structure = (colors: readonly string[]) => getLuminanceStructure(colors.map(relativeLuminance), 'sequential');
    expect(structure(dense)).toBe(structure(input.colors));
  });

  it('keeps a locked data position and refuses off-grid resizing', () => {
    const input = { ...sequential, locks: [false, false, true] };
    const odd = resizePalette(input, 7);
    expect(odd.applied).toBe(true);
    expect(odd.colors[3]).toBe(input.colors[2]);
    expect(odd.locks[3]).toBe(true);
    const even = resizePalette(input, 6);
    expect(even.applied).toBe(false);
    expect(even.colors).toEqual(input.colors);
    expect(even.notice).toContain('取样位置');
  });

  it('keeps locked bin midpoints, including a discrete cyclic map, instead of pinning them to endpoints', () => {
    for (const kind of ['sequential','cyclic'] as const) {
      const input = { ...sequential, kind, continuous: false, colors: getPaletteColors(kind === 'cyclic' ? 'twilight' : 'viridis', 3)!, locks: [true] };
      expect(resizePalette(input, 6).applied).toBe(false);
      const finer = resizePalette(input, 9);
      expect(finer.applied).toBe(true);
      expect(finer.locks.indexOf(true)).toBe(1);
      expect(finer.colors[1]).toBe(input.colors[0]);
      if (kind === 'cyclic') expect(finer.colors[0]).toBe(interpolateRamp(input.colors, -1 / 9, 'cyclic'));
    }
  });

  it.each(['viridis', 'blues'])('extends the discrete %s bins strictly beyond both protected midpoints', id => {
    const input = { ...sequential, continuous: false, colors: getPaletteColors(id, 3)!, locks: [true, false, true] };
    const finer = resizePalette(input, 9);
    expect(finer.applied).toBe(true);
    expect(finer.locks.flatMap((lock, i) => lock ? [i] : [])).toEqual([1, 7]);
    expect([finer.colors[1], finer.colors[7]]).toEqual([input.colors[0], input.colors[2]]);
    expect(finer.colors[2]).toBe(interpolateRamp(input.colors, 1 / 6, 'sequential'));
    const y = finer.colors.map(relativeLuminance);
    const sign = id === 'viridis' ? 1 : -1;
    y.slice(1).forEach((v, i) => expect(sign * (v - y[i])).toBeGreaterThan(0));
  });

  it('rejects an extra discrete bin outside locked pure black and white instead of silently repeating a color', () => {
    const input = { ...sequential, continuous: false, colors: ['#000000', '#777777', '#FFFFFF'], locks: [true, false, true] };
    const finer = resizePalette(input, 9);
    expect(finer.applied).toBe(false);
    expect(finer.notice).toContain('亮度区间');
    expect(finer.colors).toEqual(input.colors);
    expect(finer.locks).toEqual(input.locks);
  });

  it('keeps black and white endpoints exact even when neither one was locked', () => {
    const result = resizePalette({ ...sequential, colors: ['#000000', '#666666', '#FFFFFF'] }, 8);
    expect(result.colors[0]).toBe('#000000');
    expect(result.colors.at(-1)).toBe('#FFFFFF');
    expect(result.locks.some(Boolean)).toBe(false);
  });

  it('keeps the negative and positive Vik tails distinct when adding dark outer bins', () => {
    const distance = differenceCiede2000();
    for (const [n, m] of [[3, 9], [3, 10], [3, 11], [3, 12], [4, 11], [4, 12]]) {
      const colors = getPaletteColors('vik', n)!;
      const result = resizePalette({ ...sequential, kind: 'diverging', colors, continuous: false }, m);
      expect(result.applied).toBe(true);
      expect(new Set(result.colors).size).toBe(m);
      expect(distance(result.colors[0], result.colors[m - 1])).toBeGreaterThan(10);
      expect(getLuminanceStructure(result.colors.map(relativeLuminance), 'diverging')).toBe('diverging');
      expect(result.locks.some(Boolean)).toBe(false);
    }
  });

  it.each([5, 6])('changes a diverging arm without tinting the opposite side in a %i-step map', count => {
    const input = { ...categories, kind: 'diverging' as const, colors: getPaletteColors('rd-bu', count)! };
    const moved = setRampEndpoint(input, 'end', '#295387');
    expect(moved.colors.slice(0, Math.floor(count / 2))).toEqual(input.colors.slice(0, Math.floor(count / 2)));
    expect(moved.colors.at(-1)).toBe('#295387');
    const dense = Array.from({ length: 257 }, (_, i) => interpolateRamp(moved.colors, i / 256, 'diverging'));
    expect(oklch(dense[128])!.c).toBeLessThan(0.005);
    expect(getLuminanceStructure(dense.map(relativeLuminance), 'diverging')).toBe('diverging');
  });

  it('supports rebuilding one hue or a perceptual two-endpoint ramp', () => {
    const mono = editPalette({ ...sequential, ramp: 'mono' }, sequential.colors[0], true);
    const duo = editPalette({ ...sequential, ramp: 'duo' }, sequential.colors[0], true);
    const hue = (c: string) => oklch(c)!.h!;
    for (const color of mono.colors) expect(Math.abs(hue(color) - hue(mono.colors[0]))).toBeLessThan(3);
    expect(duo.colors[2]).not.toBe(sequential.colors[2]);
    expect(duo.colors[0]).toBe(sequential.colors[0]);
    expect(duo.colors.at(-1)).toBe(sequential.colors.at(-1));
  });
});

describe('evidence-based optimization', () => {
  it('evaluates both the original discrete RdBu and its improvement on the two visible arms', async () => {
    const input = { ...categories, kind: 'diverging' as const, colors: getPaletteColors('rd-bu', 4)!, chartKind: 'heatmap', continuous: false };
    const result = await optimizeAsync(input, 'paper');
    expect(result.before.balance).toBeCloseTo(.128117, 5);
    expect(result.before.warnings.join()).not.toContain('两臂的累计色差不平衡');
    expect(result.applied).toBe(true);
    const [a, b, c, d] = result.colors;
    const delta = differenceCiede2000();
    expect(result.after.balance).toBeCloseTo(Math.abs(delta(a, b) - delta(c, d)) / Math.max(delta(a, b), delta(c, d)), 8);
    expect(result.after.balance).toBeLessThanOrEqual(.15);
  });

  it.each(['distinction', 'vision', 'print', 'paper'] as const)('keeps every current HEX when retention is 100%% for %s', async goal => {
    const source = { ...categories, colors: ['#28669C', '#28669C', '#77AABB', '#E69934'], retention: 100 };
    const result = await optimizeAsync(source, goal);
    expect(result.applied).toBe(false);
    expect(result.colors).toEqual(source.colors);
    expect(result.notice).toContain('100%');
    expect(result.after).toEqual(result.before);
  });

  it('reduces perceptual travel and re-evaluates the quantized retained suggestion', async () => {
    const lab = converter('oklab');
    const source = { ...categories, chartKind: 'line' };
    const full = await optimizeAsync(source, 'paper');
    const partial = await optimizeAsync({ ...source, retention: 50 }, 'paper');
    expect(partial.applied).toBe(true);
    expect(partial.colors[0]).toBe(source.colors[0]);
    for (const [i, hex] of partial.colors.entries()) {
      const from = lab(source.colors[i])!;
      const to = lab(full.colors[i])!;
      const actual = lab(hex)!;
      for (const key of ['l', 'a', 'b'] as const) expect(Math.abs(actual[key] - (from[key] + to[key]) / 2)).toBeLessThan(0.003);
    }
    expect(partial.after).toEqual(studioMetrics(partial.colors, 'qualitative'));
    expect(partial.after).not.toEqual(full.after);
  });

  it.each(['control', 'focus', 'primary'] as const)('keeps the %s leader fixed after selecting another group for editing', async relation => {
    const assigned = groups.map((g, i) => ({ ...g, role: groupRoles(relation, 5, 2)[i] }));
    const source = { ...categories, groups: assigned, relation, anchorIndex: 2 };
    const rebuilt = editPalette(source, source.colors[2], true);
    const next = await optimizeAsync({ ...source, colors: rebuilt.colors, anchorIndex: 0, locks: [false, true] }, 'paper');
    expect(next.applied).toBe(true);
    expect(next.colors.slice(0, 3)).toEqual(rebuilt.colors.slice(0, 3));
    if (relation === 'control') {
      for (const i of [3, 4]) expect(Math.abs(oklch(next.colors[i])!.h! - oklch(rebuilt.colors[i])!.h!)).toBeLessThan(3);
    } else {
      const c = oklch(next.colors[2])!.c;
      for (const i of [3, 4]) {
        const originalGap = c - oklch(rebuilt.colors[i])!.c;
        const newGap = c - oklch(next.colors[i])!.c;
        if (originalGap > 0) expect(newGap).toBeGreaterThanOrEqual(originalGap / 2);
        else expect(newGap).toBeGreaterThanOrEqual(originalGap);
      }
    }
  });

  it('preserves the lightness direction of paired groups after interleaving their order', async () => {
    const source = { ...categories, groups: groups.map((g, i) => ({ ...g, role: groupRoles('paired', 5, 0)[i] })), relation: 'paired' as const };
    const rebuilt = editPalette(source, source.colors[0], true);
    const order = [0, 2, 4, 3, 1];
    const input = { ...source, colors: order.map(i => rebuilt.colors[i]), groups: order.map(i => source.groups[i]) };
    const result = await optimizeAsync(input, 'print');
    for (const [a, b] of [[0, 4], [1, 3]]) {
      const old = relativeLuminance(input.colors[a]) - relativeLuminance(input.colors[b]);
      const after = relativeLuminance(result.colors[a]) - relativeLuminance(result.colors[b]);
      expect(after * Math.sign(old)).toBeGreaterThanOrEqual(Math.abs(old) / 2);
    }
  });

  it('keeps explicit triadic hue directions through automated color vision improvement', async () => {
    const input = { ...categories, rule: 'triadic' as const };
    const rebuilt = editPalette(input, input.colors[0], true);
    const result = await optimizeAsync({ ...input, colors: rebuilt.colors }, 'vision');
    expect(result.applied).toBe(true);
    result.colors.forEach((color, i) => {
      const angle = oklch(color)!.h! - oklch(rebuilt.colors[i])!.h!;
      expect(Math.abs((angle + 540) % 360 - 180)).toBeLessThan(3);
    });
  });

  it('increases background contrast priority only for curves narrower than the default', async () => {
    const input = { ...categories, colors: getPaletteColors('set2', 5)!, chartKind: 'line' };
    const original = await optimizeAsync(input, 'paper');
    const thin = await optimizeAsync({ ...input, lineWidth: 0.3 }, 'paper');
    expect(thin.after.contrast).toBeGreaterThan(original.after.contrast);
    expect((await optimizeAsync({ ...input, lineWidth: 1.15, retention: 0 }, 'paper')).colors).toEqual(original.colors);
    const bar = { ...input, chartKind: 'bar' };
    expect((await optimizeAsync({ ...bar, lineWidth: 0.3 }, 'paper')).colors).toEqual((await optimizeAsync(bar, 'paper')).colors);
  });

  it('reports the weakest simulation and actual background contrast', () => {
    const m = studioMetrics(categories.colors, 'qualitative', categories.colors[0]);
    expect(m.contrast).toBe(1);
    expect(m.normal).toBeCloseTo(19.3, 1);
    expect(m.gray).toBeCloseTo(2, 1);
    expect(m.vision).toBeCloseTo(3.4, 1);
    expect(studioMetrics(['#112233', '#112233'], 'qualitative').warnings.join('')).toContain('重复');
  });

  it('improves simulated color separation without lowering simulated background contrast', async () => {
    const input: EngineInput = {
      ...categories,
      colors: getPaletteColors('set2', 5)!,
      background: '#213F7B',
      chartKind: 'line',
      locks: [false, true, false, false, false],
    };
    const result = await optimizeAsync(input, 'vision');
    const minimumVisionContrast = (colors: readonly string[]) => (['protanopia', 'deuteranopia', 'tritanopia'] as const)
      .map(mode => Math.min(...colors.map(color => contrastRatio(simulateColor(color, mode), simulateColor(input.background!, mode)))))
      .reduce((a, b) => Math.min(a, b));
    expect(result.applied).toBe(true);
    expect(result.colors[1]).toBe(input.colors[1]);
    expect(result.after.vision).toBeGreaterThan(result.before.vision);
    expect(minimumVisionContrast(result.colors)).toBeGreaterThanOrEqual(Math.min(minimumVisionContrast(input.colors), 3) - 0.001);
    expect(result.before.visionContrast).toBeCloseTo(minimumVisionContrast(input.colors));
    expect(result.after.visionContrast).toBeCloseTo(minimumVisionContrast(result.colors));
  });

  it('reports and protects actual soft-fill contrast independently from group color', async () => {
    const input: EngineInput = {
      ...categories,
      colors: getPaletteColors('set2', 5)!,
      background: '#213F7B',
      chartKind: 'bar',
      fillModel: { opacity: .5 },
    };
    const result = await optimizeAsync(input, 'vision');
    expect(result.before.fillContrast).toBeDefined();
    expect(result.before.visionFillContrast).toBeDefined();
    expect(result.after.fillContrast).toBeGreaterThanOrEqual(Math.min(result.before.fillContrast!, 3) - 0.001);
    expect(result.after.visionFillContrast).toBeGreaterThanOrEqual(Math.min(result.before.visionFillContrast!, 3) - 0.001);
    expect(result.after).toEqual(studioMetrics(result.colors, 'qualitative', input.background, input.fillModel));
  });

  it.each(['distinction', 'vision', 'print', 'paper'] as const)('improves a repeated category while respecting locked and selected colors for %s', async goal => {
    const source = { ...categories, colors: ['#28669C', '#28669C', '#77AABB', '#E69934'], locks: [false, false, true] };
    const result = await optimizeAsync(source, goal);
    expect(result.applied).toBe(true);
    expect(result.colors[0]).toBe(source.colors[0]);
    expect(result.colors[2]).toBe(source.colors[2]);
    expect(getMinimumPairwiseDifference(result.colors)).toBeGreaterThan(0);
    if (goal !== 'paper') {
      const metric = goal === 'distinction' ? 'normal' : goal === 'print' ? 'gray' : 'vision';
      expect(result.after[metric]).toBeGreaterThan(result.before[metric]);
    }
    expect(result.after).toEqual(studioMetrics(result.colors, 'qualitative'));
  });

  it('returns unchanged when an improvement is infeasible, and supports cancellation', async () => {
    const fixed = { ...categories, locks: [false, true, true, true, true] };
    const result = await optimizeAsync(fixed, 'vision');
    expect(result.applied).toBe(false);
    expect(result.colors).toEqual(fixed.colors);
    const controller = new AbortController();
    controller.abort();
    await expect(optimizeAsync(categories, 'paper', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('keeps the least visible tracing legible on white during a paper optimization', async () => {
    const result = await optimizeAsync({ ...categories, chartKind: 'line' }, 'paper');
    expect(result.applied).toBe(true);
    expect(result.after.contrast).toBeGreaterThanOrEqual(result.before.contrast - 0.001);
    expect(result.after.vision).toBeGreaterThan(result.before.vision);
    expect(result.after.normal).toBeGreaterThan(result.before.normal);
    expect(result.after.gray).toBeGreaterThan(result.before.gray);
  });

  it('avoids trading diverging balance away for a smoother sequence', async () => {
    const input = { ...categories, colors: getPaletteColors('rd-bu', 7)!, chartKind: 'heatmap', kind: 'diverging' as const };
    const result = await optimizeAsync(input, 'paper');
    expect(result.applied).toBe(true);
    expect(result.after.balance).toBeLessThan(result.before.balance);
    expect(result.after.uniformity).toBeLessThan(result.before.uniformity);
    expect(result.colors[0]).toBe(input.colors[0]);
    expect(getLuminanceStructure(result.colors.map(relativeLuminance), input.kind)).toBe('diverging');
  });
});
