import { differenceCiede2000 } from 'culori';
import { describe, expect, it } from 'vitest';
import { optimizePalette } from '../src/palette-optimizer';
import type { EngineInput } from '../src/studio-engine';

const difference = differenceCiede2000();

describe('pair preservation during automatic improvement', () => {
  it.each([
    { name: 'three gray groups', colors: ['#777777', '#777777', '#888888'] },
    { name: 'four gray groups', colors: ['#777777', '#777777', '#999999', '#444444'] },
    { name: 'blue groups', colors: ['#336699', '#336699', '#4477AA'] },
    { name: 'green groups', colors: ['#1B9E77', '#1B9E77', '#44AA88'] },
  ])('keeps established pairs distinguishable when a protected duplicate masks the minimum ($name)', async ({ colors }) => {
    const input: EngineInput = { colors, locks: [false, true], kind: 'qualitative', anchorIndex: 0, chartKind: 'line' };
    const result = await optimizePalette(input, 'paper');
    expect(result.colors.slice(0, 2)).toEqual(colors.slice(0, 2));
    for (let index = 1; index < colors.length; index++) {
      for (let previous = 0; previous < index; previous++) {
        const floor = Math.min(difference(colors[index], colors[previous]), 7) * .8;
        expect(difference(result.colors[index], result.colors[previous])).toBeGreaterThanOrEqual(floor);
      }
    }
  });

  it.each([0, 50])('still proposes an improvement with protected duplicate colors and %i%% retention', async retention => {
    const colors = ['#777777', '#777777', '#888888'];
    const input: EngineInput = { colors, locks: [false, true], kind: 'qualitative', anchorIndex: 0, chartKind: 'line', retention };
    const result = await optimizePalette(input, 'paper');
    expect(result.applied).toBe(true);
    expect(result.colors.slice(0, 2)).toEqual(colors.slice(0, 2));
    expect(difference(result.colors[0], result.colors[2])).toBeGreaterThanOrEqual(.8 * difference(colors[0], colors[2]));
    expect(result.after.contrast).toBeGreaterThan(result.before.contrast);
  });
});
