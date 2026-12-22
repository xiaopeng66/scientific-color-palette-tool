import { converter, differenceCiede2000 } from 'culori';
import { describe, expect, it } from 'vitest';
import { relativeLuminance, getMinimumPairwiseDifference } from '../src/accessibility';
import { hexToHsb, hsbToHex } from '../src/palette-editor';
import { getPaletteColors } from '../src/palette-library';
import { linkPalette, linkRuleOptions, resampleRamp } from '../src/palette-linking';

const oklch = converter('oklch');
const rotate = (color: string, degrees: number) => hsbToHex({ ...hexToHsb(color), h: hexToHsb(color).h + degrees });
const increasing = (colors: readonly string[]) => {
  const y = colors.map(relativeLuminance);
  y.slice(1).forEach((value, index) => expect(value, `${colors.join(' → ')} at ${index + 1}`).toBeGreaterThanOrEqual(y[index] - 0.0001));
};

describe('whole-palette linked editing', () => {
  it('moves every category color and preserves perceptual hue intervals around an exact anchor', () => {
    const colors = getPaletteColors('dark2', 5)!;
    const target = '#2866A4';
    const linked = linkPalette({ colors, locks: [], anchorIndex: 0, target, kind: 'qualitative' }).colors;
    expect(linked[0]).toBe(target);
    expect(linked.every((color, index) => color !== colors[index])).toBe(true);
    const shift = oklch(target)!.h! - oklch(colors[0])!.h!;
    for (let index = 1; index < colors.length; index += 1) {
      const error = ((oklch(linked[index])!.h! - oklch(colors[index])!.h! - shift + 540) % 360) - 180;
      expect(Math.abs(error)).toBeLessThan(2);
    }
  });

  it('keeps locked colors exact and refuses to move a locked anchor', () => {
    const colors = getPaletteColors('dark2', 5)!;
    const result = linkPalette({ colors, locks: [false, true], anchorIndex: 0, target: '#2866A4', kind: 'qualitative' });
    expect(result.colors[1]).toBe(colors[1]);
    expect(result.colors[2]).not.toBe(colors[2]);
    const blocked = linkPalette({ colors, locks: [true], anchorIndex: 0, target: '#2866A4', kind: 'qualitative' });
    expect(blocked.colors).toEqual(colors);
    expect(blocked.notice).toContain('已锁定');
  });

  it('keeps near-grey RGB nudges smooth across weak hues and the antipode', () => {
    const colors = getPaletteColors('dark2', 5)!;
    const distance = differenceCiede2000();
    const move = (target: string) => linkPalette({ colors, target, kind: 'qualitative', locks: [false, false, true], anchorIndex: 0 }).colors;
    for (const [a, b] of [['#837F80', '#847F80'], ['#877D82', '#877D81'],
      ['#000000', '#000001'], ['#000000', '#010000'], ['#000000', '#000100']]) {
      const before = move(a), after = move(b);
      expect(after[0]).toBe(b);
      expect(after[2]).toBe(colors[2]);
      after.slice(1).forEach((color, i) => expect(distance(color, before[i + 1])).toBeLessThan(3));
    }
  });

  it('keeps a gesture path independent and restores the exact baseline when dragged back', () => {
    const colors = getPaletteColors('dark2', 5)!;
    const options = { colors, locks: [], anchorIndex: 2, kind: 'qualitative' as const };
    linkPalette({ ...options, target: '#2288AA' });
    linkPalette({ ...options, target: '#AABBCC' });
    expect(linkPalette({ ...options, target: '#CC6633' })).toEqual(linkPalette({ ...options, target: '#CC6633' }));
    expect(linkPalette({ ...options, target: colors[2] }).colors).toEqual(colors);
    expect(colors).toEqual(getPaletteColors('dark2', 5));
  });

  it('applies explicit triadic relationships in OKLCH, with the selected anchor in its original slot', () => {
    const colors = getPaletteColors('dark2', 3)!;
    const linked = linkPalette({ colors, locks: [], anchorIndex: 1, target: '#336699', kind: 'qualitative', rule: 'triadic', rebuild: true }).colors;
    expect(linked[1]).toBe('#336699');
    for (const [index, expected] of [[2, 120], [0, 240]]) {
      const offset = (oklch(linked[index])!.h! - oklch(linked[1])!.h! + 360) % 360;
      expect(offset).toBeCloseTo(expected, 0);
    }
  });

  it('pulls coincident categorical colors apart while keeping the anchor and locked constraints', () => {
    const colors = ['#336699', '#336699', '#336699', '#336699'];
    const linked = linkPalette({ colors, locks: [], anchorIndex: 0, target: colors[0], kind: 'qualitative', rule: 'distinct', rebuild: true }).colors;
    expect(linked[0]).toBe(colors[0]);
    expect(new Set(linked).size).toBe(4);
    expect(getMinimumPairwiseDifference(linked)).toBeGreaterThan(10);
  });

  it('produces valid deterministic colors for every rule at gamut and neutral boundaries', () => {
    for (const rule of linkRuleOptions) {
      for (const target of ['#000000', '#FFFFFF', '#808080', '#FF0000', '#00FF00', '#0000FF']) {
        const options = { colors: ['#336699', '#FFFFFF', '#000000', '#A78850'], locks: [false, false, true], anchorIndex: 0, target, kind: 'qualitative' as const, rule: rule.id };
        const linked = linkPalette(options).colors;
        linked.forEach(color => expect(color).toMatch(/^#[0-9A-F]{6}$/));
        expect(linked[0]).toBe(target);
        expect(linked[2]).toBe('#000000');
        expect(linkPalette(options).colors).toEqual(linked);
      }
    }
  });

  it('preserves increasing and decreasing numerical ramps across hues and extreme anchor luminances', () => {
    for (const id of ['viridis', 'cividis', 'blues', 'bu-gn', 'yl-gn-bu']) {
      for (const count of [3, 5, 12]) {
        const colors = getPaletteColors(id, count)!;
        const originalIncreasing = relativeLuminance(colors[0]) < relativeLuminance(colors[count - 1]);
        for (const anchorIndex of [0, Math.floor(count / 2), count - 1]) {
          for (const target of [rotate(colors[anchorIndex], 105), '#FADADD', '#100020', '#FFFFFF', '#000000']) {
            const linked = linkPalette({ colors, locks: [], anchorIndex, target, kind: 'sequential' }).colors;
            increasing(originalIncreasing ? linked : [...linked].reverse());
          }
        }
      }
    }
  });

  it('bounds an edited numerical anchor by locked neighbors instead of reversing the data scale', () => {
    const colors = ['#202020', '#606060', '#A0A0A0', '#E0E0E0'];
    const linked = linkPalette({ colors, locks: [true, false, true], anchorIndex: 1, target: '#FFFFFF', kind: 'sequential' });
    expect(linked.colors[0]).toBe(colors[0]);
    expect(linked.colors[2]).toBe(colors[2]);
    increasing(linked.colors);
    expect(linked.notice).toContain('限制明暗');
  });

  it('reports incompatible locked numerical colors without partially changing the palette', () => {
    const colors = ['#000000', '#CCCCCC', '#333333', '#FFFFFF'];
    const linked = linkPalette({ colors, locks: [false, true, true], anchorIndex: 0, target: '#112244', kind: 'sequential' });
    expect(linked.colors).toEqual(colors);
    expect(linked.notice).toContain('冲突');
  });

  it.each([false, true])('preserves strict 8-bit order within a near-black interval, reversed = %s', reverse => {
    const colors = ['#000000', '#010101', '#020202'];
    if (reverse) colors.reverse();
    const linked = linkPalette({ colors, locks: [true, false, true], anchorIndex: 1, target: '#000000', kind: 'sequential' });
    expect(linked.notice).not.toBe('');
    expect(linked.colors).toEqual(colors);
    const tight = ['#000000', '#000001', '#010101'];
    if (reverse) tight.reverse();
    const blocked = linkPalette({ colors: tight, locks: [true, false, true], anchorIndex: 1, target: '#FFFFFF', kind: 'sequential' });
    expect(blocked.blocked).toBe(true);
    expect(blocked.colors).toEqual(tight);
  });

  it('keeps both diverging sides ordered toward a neutral odd center or a pale even transition', () => {
    for (const id of ['rd-bu', 'br-bg', 'pu-or']) {
      for (const count of [3, 5, 6, 12]) {
        const colors = getPaletteColors(id, count)!;
        for (const anchorIndex of [0, count - 1]) {
          for (const target of [rotate(colors[anchorIndex], 80), '#EEEEEE', '#222233']) {
            const linked = linkPalette({ colors, locks: [], anchorIndex, target, kind: 'diverging' }).colors;
            increasing(linked.slice(0, Math.floor((count - 1) / 2) + 1));
            increasing(linked.slice(Math.ceil((count - 1) / 2)).reverse());
            if (count % 2) expect(oklch(linked[(count - 1) / 2])!.c).toBeLessThan(0.001);
            else for (const index of [count / 2 - 1, count / 2]) expect(oklch(linked[index])!.c).toBeLessThan(0.042);
          }
        }
      }
    }
  });

  it('changes overall diverging lightness from a center anchor without tinting the baseline', () => {
    const colors = getPaletteColors('rd-bu', 5)!;
    const linked = linkPalette({ colors, locks: [], anchorIndex: 2, target: '#CCCCCC', kind: 'diverging' });
    expect(oklch(linked.colors[2])!.c).toBeLessThan(0.001);
    expect(linked.colors[0]).not.toBe(colors[0]);
    expect(linked.colors[4]).not.toBe(colors[4]);
    expect(linked.notice).toContain('保持中性');
  });

  it.each([2, 3])('explains a constrained edit at even diverging center %i and shows the actual HEX', anchorIndex => {
    const colors = getPaletteColors('rd-bu', 6)!;
    const linked = linkPalette({ colors, locks: [], anchorIndex, target: '#FF0000', kind: 'diverging' });
    expect(linked.colors[anchorIndex]).not.toBe('#FF0000');
    expect(linked.notice).toContain('发散中心');
    expect(linked.notice).toContain(linked.colors[anchorIndex]);
  });

  it('resamples the full numerical ramp without appending categorical colors', () => {
    const colors = ['#123456', '#6688AA', '#CCDDEE'];
    for (const count of [2, 4, 12]) {
      const sampled = resampleRamp(colors, count);
      expect(sampled).toHaveLength(count);
      expect(sampled[0]).toBe(colors[0]);
      expect(sampled[count - 1]).toBe(colors[2]);
      increasing(sampled);
    }
  });

  it.each(['diverging', 'cyclic'] as const)('requires at least three stops when resampling %s data', kind => {
    const stops = ['#000000', '#888888', '#FFFFFF'];
    expect(() => resampleRamp(stops, 2, kind)).toThrow(/3–12/);
    expect(resampleRamp(stops, 3, kind)).toHaveLength(3);
  });

  it('keeps the diverging transition neutral and ordered when resizing between odd and even counts', () => {
    for (const sourceCount of [5, 6]) {
      const colors = linkPalette({ colors: getPaletteColors('rd-bu', sourceCount)!, locks: [], anchorIndex: 0, target: '#205477', kind: 'diverging' }).colors;
      for (const count of [3, 4, 5, 6, 11, 12]) {
        const sampled = resampleRamp(colors, count, 'diverging');
        expect(sampled).toHaveLength(count);
        expect(sampled[0]).toBe(colors[0]);
        increasing(sampled.slice(0, Math.floor((count - 1) / 2) + 1));
        increasing(sampled.slice(Math.ceil((count - 1) / 2)).reverse());
        if (count % 2) expect(oklch(sampled[(count - 1) / 2])!.c).toBeLessThan(0.001);
        else for (const index of [count / 2 - 1, count / 2]) expect(oklch(sampled[index])!.c).toBeLessThan(0.042);
      }
    }
  });
});
