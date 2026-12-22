import { describe, expect, it } from 'vitest';
import { adjustPalette, generateHarmony, hexToHsb, hsbToHex, normalizeHexColor, parsePaletteColors, preserveLockedColors } from '../src/palette-editor';

describe('interactive palette editing', () => {
  it('uses HSV brightness and standard primary hue angles', () => {
    expect(hexToHsb('#FF0000')).toEqual({ h: 0, s: 100, b: 100 });
    expect(hexToHsb('#00FF00')).toEqual({ h: 120, s: 100, b: 100 });
    expect(hexToHsb('#0000FF')).toEqual({ h: 240, s: 100, b: 100 });
    expect(hsbToHex({ h: 60, s: 100, b: 100 })).toBe('#FFFF00');
    expect(hsbToHex({ h: 0, s: 0, b: 50 })).toBe('#808080');
    expect(hsbToHex({ h: -120, s: 100, b: 100 })).toBe('#0000FF');
  });

  it('round-trips colors without channel loss, including gray and black', () => {
    for (const color of ['#000000', '#FFFFFF', '#808080', '#1B9E77', '#CA0020', '#56B4E9']) {
      expect(hsbToHex(hexToHsb(color))).toBe(color);
    }
    expect(() => hsbToHex({ h: Number.NaN, s: 50, b: 50 })).toThrow(RangeError);
  });

  it('normalizes valid editable HEX values and rejects unfinished input', () => {
    expect(normalizeHexColor(' #AbC ')).toBe('#AABBCC');
    expect(normalizeHexColor('ff8000')).toBe('#FF8000');
    expect(normalizeHexColor('#1234')).toBeNull();
    expect(normalizeHexColor('bad-value')).toBeNull();
  });

  it('keeps the anchor and places complementary and triadic colors at their expected angles', () => {
    const complementary = generateHarmony('#CC3333', 2, 'complementary');
    expect(complementary[0]).toBe('#CC3333');
    expect(hexToHsb(complementary[1]).h).toBeCloseTo(180, 0);
    const triadic = generateHarmony('#CC3333', 3, 'triadic').map(color => hexToHsb(color).h);
    expect(triadic).toEqual([0, 120, 240]);
    expect(generateHarmony('#CC3333', 12, 'distinct')).toHaveLength(12);
  });

  it('keeps locked colors through generation and whole-palette adjustments', () => {
    const original = ['#CC3333', '#336699', '#22AA88'];
    expect(preserveLockedColors(original, ['#FFFFFF', '#000000', '#888888'], [true, false, true])).toEqual(['#CC3333', '#000000', '#22AA88']);
    const softened = adjustPalette(original, [true, false, false], 'soften');
    expect(softened[0]).toBe(original[0]);
    expect(hexToHsb(softened[1]).s).toBeLessThan(hexToHsb(original[1]).s);
    expect(hexToHsb(adjustPalette(original, [], 'darken')[1]).b).toBeLessThan(hexToHsb(original[1]).b);
  });

  it('imports actual color lists and refuses out-of-range or malformed palettes', () => {
    expect(parsePaletteColors('["#abc", "#336699"]')).toEqual(['#AABBCC', '#336699']);
    expect(parsePaletteColors('{"name":"#FF0000 experiment","colors":["#abc","#336699"]}')).toEqual(['#AABBCC', '#336699']);
    expect(() => parsePaletteColors('#1234 #aabbcc')).toThrow(RangeError);
    expect(() => parsePaletteColors(Array(13).fill('#123456').join(', '))).toThrow(RangeError);
    expect(() => generateHarmony('#FF0000', 1, 'analogous')).toThrow(RangeError);
  });

  it('rejects an oversized palette before parsing even when padding contains valid whitespace', () => {
    const prefix = '["#123456","#ABCDEF"]';
    expect(parsePaletteColors(prefix.padEnd(1024 * 1024, ' '))).toEqual(['#123456', '#ABCDEF']);
    expect(() => parsePaletteColors(prefix.padEnd(1024 * 1024 + 1, ' '))).toThrow(/1 MiB/);
  });

  it('keeps group positions when pasting and rejects partial colors or broken JSON', () => {
    expect(parsePaletteColors(' #123 ,\n#abc，#456； #78A\t#DEF ')).toEqual(['#112233', '#AABBCC', '#445566', '#7788AA', '#DDEEFF']);
    expect(parsePaletteColors('["abc", "123456"]')).toEqual(['#AABBCC', '#123456']);
    for (const text of ['#123 #ggg #456', '#123 #ABCZ #456', '#123,,#456', '#123 456 #789']) {
      expect(() => parsePaletteColors(text)).toThrow(/第 2 个色值/);
    }
    expect(() => parsePaletteColors('["#123", "#456"')).toThrow(RangeError);
  });
});
