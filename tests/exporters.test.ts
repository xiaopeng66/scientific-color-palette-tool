import { describe, expect, it } from 'vitest';
import { exportPalette } from '../src/exporters';

const colors = ['#E69F00', '#56B4E9'];

describe('palette export formats', () => {
  it('exports standard HEX and RGB values', () => {
    expect(exportPalette(colors, 'hex')).toBe('#E69F00\n#56B4E9');
    expect(exportPalette(colors, 'rgb')).toBe('230, 159, 0\n86, 180, 233');
  });

  it('exports structured JSON and tabular CSV', () => {
    expect(JSON.parse(exportPalette(colors, 'json', { name: 'Example', kind: 'qualitative' }))).toEqual({
      name: 'Example',
      kind: 'qualitative',
      colors,
    });
    expect(exportPalette(colors, 'csv')).toBe('index,hex,red,green,blue\n1,#E69F00,230,159,0\n2,#56B4E9,86,180,233');
  });

  it('generates copyable Python, R, and MATLAB snippets', () => {
    expect(exportPalette(colors, 'python')).toBe('palette = ["#E69F00", "#56B4E9"]');
    expect(exportPalette(colors, 'r')).toBe('palette <- c("#E69F00", "#56B4E9")');
    expect(exportPalette(colors, 'matlab')).toBe('colororder([230 159 0; 86 180 233] / 255)');
  });

  it('rejects malformed colors before emitting code', () => {
    expect(() => exportPalette(['not-a-color'], 'python')).toThrow(RangeError);
  });
});
