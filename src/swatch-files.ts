import type { PaletteKind } from './palette-library';
import { scaleColors, scalePosition, scaleTicks } from './scale';
import type { ScaleSettings } from './studio-types';
import { textHeightUnits, textUnits } from './text-metrics';

/** Adobe Swatch Exchange 1.0. Strings are NUL-terminated UTF-16BE. All numbers are big-endian. */
export function encodeAse(channels: number[][], labels: string[]): ArrayBuffer {
  const names = labels.map(name => name.replaceAll('\0', '').slice(0, 65534));
  // Each color block has a six-byte header, length + name, RGB tag, three floats and a type.
  const bytes = new ArrayBuffer(12 + names.reduce((size, name) => size + 26 + (name.length + 1) * 2, 0));
  const view = new DataView(bytes);
  let offset = 0;
  const uint16 = (n: number) => { view.setUint16(offset, n); offset += 2; };
  const uint32 = (n: number) => { view.setUint32(offset, n); offset += 4; };
  uint32(0x41534546); // ASEF
  uint16(1);
  uint16(0);
  uint32(channels.length);
  channels.forEach((rgb, i) => {
    const name = names[i];
    uint16(0x0001);
    uint32(20 + (name.length + 1) * 2);
    uint16(name.length + 1);
    for (let j = 0; j < name.length; j++) uint16(name.charCodeAt(j));
    uint16(0);
    uint32(0x52474220); // RGB + one space
    for (const value of rgb) { view.setFloat32(offset, value / 255); offset += 4; }
    uint16(2); // Normal swatch
  });
  return bytes;
}

function escapeXml(value: string) {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

const wrap = (title: string, w: number, h: number, content: string) => [
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img">`,
  `<title>${escapeXml(title)}</title>`,
  '<g font-family="Arial, Microsoft YaHei, sans-serif" font-size="13" fill="#1E293B">',
  content, '</g>', '</svg>',
].join('\n');

function estimatedWidth(s: string) {
  // W and @ in 13 px Arial exceed the usual 10 px budget for ASCII.
  const existing = Array.from(s).reduce((w, char) => w + (/[MWmw@%]|[^\x00-\x7F]/.test(char) ? 14 : 10), 0);
  return Math.max(existing, 13 * textUnits(s));
}

export function swatchesSvg(title: string, colors: string[], labels: string[], legend: boolean) {
  const cell = Math.max(112, ...labels.map(name => estimatedWidth(name) + 28));
  const heightUnits = Math.max(1.22, ...labels.map(textHeightUnits));
  const extra = Math.max(0, (heightUnits - 1.22) * 13);
  if (legend) {
    const step = 28 + extra * 1.5;
    return wrap(title, cell + 40, colors.length * step + 12 + extra * .5, colors.map((color, i) => [
      `<rect x="8" y="${12 + step * i + extra}" width="24" height="16" fill="${color}" stroke="#526176" stroke-width=".5"/>`,
      `<text x="42" y="${25 + step * i + extra}">${escapeXml(labels[i])}</text>`,
    ].join('\n')).join('\n'));
  }
  const labelY = 81 + extra;
  const hexY = extra ? Math.max(102, labelY + heightUnits * 6.5 + 16) : 102;
  return wrap(title, colors.length * cell, hexY + 10, colors.map((color, i) => [
    `<rect x="${i * cell}" width="${cell}" height="60" fill="${color}"/>`,
    `<text x="${i * cell + 10}" y="${labelY}">${escapeXml(labels[i])}</text>`,
    `<text x="${i * cell + 10}" y="${hexY}" font-family="monospace">${color}</text>`,
  ].join('\n')).join('\n'));
}

export function scaleLegendSvg(title: string, colors: string[], kind: PaletteKind, scale: ScaleSettings) {
  const ticks = scaleTicks(kind, scale);
  const width = Math.max(420, ticks.length * 60);
  const labels = ticks.map(value => `${value}${kind === 'cyclic' ? '°' : ''}`);
  const margin = Math.max(24, ...labels.map(label => estimatedWidth(label) / 2 + 5));
  const rows: number[] = [];
  const marks = ticks.map((value, index) => {
    const x = margin + width * scalePosition(value, kind, scale);
    const half = estimatedWidth(labels[index]) / 2;
    const empty = rows.findIndex(right => right < x - half - 6);
    const row = empty < 0 ? rows.length : empty;
    rows[row] = x + half;
    return `<path d="M${x} 31v5" stroke="#1E293B"/><text text-anchor="middle" x="${x}" y="${52 + row * 18}">${labels[index]}</text>`;
  });
  const steps = scale.continuous ? scaleColors(colors, kind, scale) : colors;
  const bar = scale.continuous
    ? [
      '<defs><linearGradient id="palette-scale">',
      ...steps.map((color, i) => `<stop offset="${i / (steps.length - 1)}" stop-color="${color}"/>`),
      '</linearGradient></defs>',
      `<rect x="${margin}" y="7" width="${width}" height="24" fill="url(#palette-scale)"/>`,
    ].join('\n')
    : steps.map((color, i) => `<rect x="${margin + width * i / steps.length}" y="7" width="${width / steps.length}" height="24" fill="${color}"/>`).join('\n');
  return wrap(title, width + 2 * margin, 42 + rows.length * 18, [bar, ...marks].join('\n'));
}
