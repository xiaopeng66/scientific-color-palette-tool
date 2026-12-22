import { describe, expect, it } from 'vitest';
import { indexLayout, textUnits } from '../src/chart-layout';

describe('fallback glyph space in printed group indices', () => {
  it('reserves the observed width of emoji and wide numeral fallback glyphs', () => {
    const width = 65 * 72 / 25.4;
    const names = ['🧪'.repeat(12), 'Ⅷ'.repeat(24), '﷽'.repeat(22), '组 A'];
    const layout = indexLayout(names, width, 12);
    for (const [index, entry] of layout.entries.entries()) {
      expect(entry.lines.join('')).toBe(names[index]);
      for (const line of entry.lines) {
        const measured = [...line].reduce((sum, glyph) => sum + (glyph === '🧪' ? 1.27 : glyph === 'Ⅷ' ? 1.84 : glyph === '﷽' ? 7.09 : textUnits(glyph)) * layout.font, 0);
        expect(entry.x + measured).toBeLessThan(width);
      }
    }
  });

  it('keeps the measured emoji height apart on consecutive rows and wrapped lines', () => {
    const layout = indexLayout(['🧪'.repeat(12), '🧫'.repeat(12)], 180 * 72 / 25.4, 12);
    expect(layout.lineHeight).toBeGreaterThanOrEqual(layout.font * 2.42);
  });

  it('reserves space above and between labels containing stacked combining marks', () => {
    const name = 'x' + '\u030D'.repeat(21) + '01';
    const layout = indexLayout([name, name], 65 * 72 / 25.4, 12);
    expect(layout.entries[0].lines.join('')).toBe(name);
    expect(layout.entries[0].y).toBeGreaterThan(layout.font * 5.68);
    expect(layout.lineHeight).toBeGreaterThan(layout.font * 5.68);
  });

  it('keeps minimum-size wrapped fallback rows apart and leading marks clear of the index', () => {
    const regular = indexLayout(['Ⅷ'.repeat(24), '뷁'.repeat(24)], 65 * 72 / 25.4, 6);
    expect(regular.lineHeight).toBeGreaterThan(8.26);
    const leading = indexLayout(['\u0301'.repeat(22) + '01'], 65 * 72 / 25.4, 6);
    const plain = indexLayout(['01'], 65 * 72 / 25.4, 6);
    expect(leading.entries[0].x - plain.entries[0].x).toBeGreaterThan(1);
    expect(leading.keyGap - plain.keyGap).toBeGreaterThan(1);
  });
});
