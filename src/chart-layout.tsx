import { getReadableTextColor } from './accessibility';
import { bars, seriesStyle, showsMarkers, textureStyle } from './chart-encoding';
import type { ChartKind, ChartSettings } from './chart-settings';
import type { Point } from './preview-data';
import { textHeightUnits, textUnits } from './text-metrics';

export { textUnits } from './text-metrics';

export type Series = { id: string; name: string; sample: number; color: string; observationCount?: number };
export type Frame = {
  series: Series[];
  settings: ChartSettings;
  redundant: boolean;
  uid: string;
  ink: string;
};
export type Bounds = { left: number; right: number; top: number; bottom: number };

export function insetPlot(bounds: Bounds, settings: ChartSettings, markers = false): Bounds {
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  const footprint = Math.max(settings.lineWidth / 2, markers ? settings.pointSize * 0.675 + 0.5 : 0);
  const clearance = Math.max(3, settings.fontSize * 0.65) + settings.axisWidth / 2 + footprint;
  const fraction = Math.min(0.24, Math.max(0.035, clearance / Math.min(width, height)));
  return {
    left: bounds.left + width * fraction, right: bounds.right - width * fraction,
    top: bounds.top + height * fraction, bottom: bounds.bottom - height * fraction,
  };
}

// Keep equal physical units equal on paper regardless of the available space.
export function matchUnits(rect: Bounds, ratio: number): Bounds {
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  const dx = Math.max(0, width - height * ratio) / 2;
  const dy = Math.max(0, height - width / ratio) / 2;
  return { left: rect.left + dx, right: rect.right - dx, top: rect.top + dy, bottom: rect.bottom - dy };
}

type LabelPart = string | { exponent: number };
export type AxisLabel = string | LabelPart[];
export type Axes = {
  xLabel: AxisLabel; yLabel: AxisLabel;
  xTicks: number[]; yTicks: number[];
  categories?: string[];
  rowNames?: string[];
};
export const round = (v: number) => Math.round(v * 100) / 100;
export function path(points: Point[]) {
  return points.map(([x, y], i) => `${i ? 'L' : 'M'}${round(x)},${round(y)}`).join('');
}

const signed = (value: string | number) => String(value).replace(/^-/, '−');

export function labelUnits(label: AxisLabel) {
  return typeof label === 'string' ? textUnits(label) : label.reduce((sum, part) =>
    sum + (typeof part === 'string' ? textUnits(part) : 0.75 * textUnits(signed(part.exponent))), 0);
}

function AxisTitle({ label }: { label: AxisLabel }) {
  return typeof label === 'string' ? label : label.map((part, i) => typeof part === 'string' ? part :
    <tspan key={i} baselineShift="super" fontSize="72%">{signed(part.exponent)}</tspan>);
}

// Allow long XY expressions to use the whole sheet, then wrap instead of
// shrinking below 6 pt. The plot and the exported page share this layout.
export function xTitleLayout(label: AxisLabel, left: number, right: number, f: number, numeric: boolean) {
  const units = Math.max(1, labelUnits(label));
  const available = right - 0.45 * f;
  const width = numeric ? Math.min(available, Math.max(right - left, units * 6)) : right - left;
  const font = Math.min(f, Math.max(numeric ? 6 : 0, width / units));
  const x = Math.min((left + right) / 2, right + f * 0.55 - width / 2);
  const lines = numeric && units * 6 > available ? wrapLabel(label, available / 6) : [label];
  const spacing = font * 1.42;
  return { x, font, lines, spacing, extra: (lines.length - 1) * spacing };
}

function tickLabels(ticks: number[], numeric: boolean) {
  if (!numeric) return ticks.map(String);
  const places = Math.max(...ticks.map(tick => String(tick).split('.')[1]?.length ?? 0));
  return ticks.map(tick => signed(tick.toFixed(places)));
}

export function projection(bounds: Bounds, axes: Axes) {
  const { left, right, top, bottom } = bounds;
  const { xTicks, yTicks } = axes;
  const x = (value: number) => left + (right - left) * (value - xTicks[0]) / (xTicks.at(-1)! - xTicks[0]);
  const y = (value: number) => bottom - (bottom - top) * (value - yTicks[0]) / (yTicks.at(-1)! - yTicks[0]);
  return { x, y };
}

// Allow even two-digit group numbers to remain legible at print size.
// Use the same offset for reserving page height and drawing the second row.
export function categoryRowGap(count: number, width: number, font: number) {
  return width / count < (count >= 10 ? 12 : 7) ? 1.35 * font : 0;
}

export function ChartAxes({ frame, bounds, axes, dataBounds = bounds, field = false, numeric = false }: {
  frame: Frame; bounds: Bounds; axes: Axes; dataBounds?: Bounds; field?: boolean; numeric?: boolean;
}) {
  const { left, right, top, bottom } = bounds;
  const { xLabel, yLabel, xTicks, yTicks, categories, rowNames } = axes;
  const { settings, ink } = frame;
  const f = settings.fontSize;
  const { x, y } = projection(dataBounds, axes);
  const title = xTitleLayout(xLabel, left, right, f, numeric);
  const yFont = Math.min(f, (bottom - top) / Math.max(1, labelUnits(yLabel)));
  const xText = tickLabels(xTicks, numeric);
  const yText = tickLabels(yTicks, numeric);
  const widestY = Math.max(...yText.map(textUnits));
  const labelSize = numeric ? Math.min(f * 0.91, f * 2.8 / widestY) : f * 0.91;
  const widestX = Math.max(...xText.map(textUnits));
  // Reserve both halves of the final tick around its mark, including the
  // 1.55 em right margin. Spacing must use the same anchor as the SVG text.
  const xSize = numeric ? Math.min(f * 0.91, f * 2.8 / widestX) : labelSize;
  const xStep = Math.max(1, Math.ceil((xTicks.length - 1) * xSize * (widestX + 1) / (dataBounds.right - dataBounds.left)));
  const yStep = Math.max(1, Math.ceil((yTicks.length - 1) * labelSize * 1.16 / (dataBounds.bottom - dataBounds.top)));
  const show = (index: number, total: number, step: number) => index === 0 || index === total - 1 || (index % step === 0 && total - index > step);
  const labelsX = categories?.map((name, index) => [name, x(index + 0.5)] as const)
    ?? xTicks.map((tick, index) => [show(index, xTicks.length, xStep) ? xText[index] : '', x(tick)] as const);
  const labelsY = rowNames?.map((name, index) => [name, y(index + 0.5)] as const)
    ?? yTicks.map((tick, index) => [show(index, yTicks.length, yStep) ? yText[index] : '', y(tick)] as const);
  const rowGap = categories && !rowNames ? categoryRowGap(categories.length, right - left, f) : 0;
  const categorySize = categories ? Math.min(Math.max(6, labelSize), (right - left) * (rowGap ? 2 : 1)
    / categories.length / Math.max(...categories.map(c => textUnits(c) + 0.5))) : xSize;
  const tickY = bottom + f * 1.65;
  const titleY = tickY + f * 1.42 + rowGap;
  return <g data-layer="axes" fontSize={labelSize}>
    {settings.grid && !field && yTicks.map(tick => <path key={tick} d={`M${dataBounds.left},${y(tick)}H${dataBounds.right}`}
      stroke={ink} strokeWidth={0.35} strokeOpacity={0.15} />)}
    <path d={field ? `M${left},${top}H${right}V${bottom}H${left}Z` : `M${left},${top}V${bottom}H${right}`}
      stroke={ink} strokeWidth={settings.axisWidth} fill="none" />
    {labelsX.map(([label, px], index) => <g key={index}>
      <path d={`M${px},${bottom}v${f * 0.35}`} stroke={ink} strokeWidth={settings.axisWidth} />
      <text x={px} y={tickY + index % 2 * rowGap} textAnchor="middle" fontSize={categorySize}>{label}</text>
    </g>)}
    {labelsY.map(([label, py], index) => <g key={index}>
      <path d={`M${left},${py}h${-f * 0.35}`} stroke={ink} strokeWidth={settings.axisWidth} />
      <text x={left - f * 0.71} y={py + 0.33 * labelSize} textAnchor="end">{label}</text>
    </g>)}
    <text x={title.x} y={titleY} fontSize={title.font} textAnchor="middle">{title.lines.length === 1
      ? <AxisTitle label={xLabel}/> : title.lines.map((line, i) => <tspan key={i} x={title.x} y={titleY + i * title.spacing}>
        <AxisTitle label={line}/></tspan>)}</text>
    <text transform={`translate(${left - f * (numeric ? 3.84 : 3.15)},${(top + bottom) / 2}) rotate(-90)`} fontSize={yFont} textAnchor="middle"><AxisTitle label={yLabel}/></text>
  </g>;
}

export function Marker({ x, y, style, frame, color }: {
  x: number; y: number; style: ReturnType<typeof seriesStyle>; frame: Frame; color: string;
}) {
  const r = frame.settings.pointSize / 2;
  const { shape, hollow } = style;
  const stroke = hollow ? color : frame.settings.outline ? frame.ink : frame.settings.background;
  const fill = hollow ? frame.settings.background : color;
  const strokeWidth = hollow ? Math.min(0.95, r * 0.48) : Math.min(0.35, r * 0.22);
  const props = { fill, stroke, strokeWidth };
  if (shape === 'circle') return <circle cx={x} cy={y} r={r} {...props} />;
  if (shape === 'square') return <rect x={x - r} y={y - r} width={r * 2} height={r * 2} {...props} />;
  const line = shape === 'diamond' ? 'M0,-1.35L1.15,0L0,1.35L-1.15,0Z'
    : shape === 'cross' ? 'M-.43,-1.2H.43V-.43H1.2V.43H.43V1.2H-.43V.43H-1.2V-.43H-.43Z'
    : 'M0,-1.3L1.24,.94H-1.24Z';
  return <path d={line} fill={fill} stroke={stroke} strokeWidth={strokeWidth / r}
    transform={`translate(${round(x)},${round(y)}) scale(${r},${shape === 'inverted' ? -r : r})`} />;
}

export function textureId(frame: Frame, series: Series) { return `${frame.uid}-hatch-${series.sample}`; }
export function filledStyle(frame: Frame, series: Series, kind: ChartKind) {
  const style = kind === 'bar' || kind === 'errorbar' ? frame.settings.barFill : 'solid';
  const hollow = style === 'hollow';
  const texture = frame.settings.texture ? `url(#${textureId(frame, series)})` : undefined;
  return {
    fill: texture ?? (hollow ? 'none' : series.color),
    fillOpacity: style === 'soft' ? 0.5 : undefined,
    stroke: hollow ? series.color : frame.settings.outline ? frame.ink : 'none',
    strokeWidth: hollow ? Math.max(frame.settings.axisWidth, 0.85) : frame.settings.axisWidth,
  };
}

export function TextureDefinitions({ frame, kind }: { frame: Frame; kind: ChartKind }) {
  const hollow = ['bar', 'errorbar', 'multipanel'].includes(kind) && frame.settings.barFill === 'hollow';
  return <defs>{frame.series.map(series => {
    const { sample, color, id } = series;
    const { angle, spacing } = textureStyle(sample);
    return <pattern key={id} id={textureId(frame, series)} width={spacing} height={spacing}
      patternTransform={`rotate(${angle})`} patternUnits="userSpaceOnUse">
      {!hollow && <rect width={spacing} height={spacing} fill={color} />}
      <path d={`M1,0V${spacing}`} stroke={hollow ? color : getReadableTextColor(color)} strokeOpacity={0.62} strokeWidth={0.54} />
    </pattern>;
  })}</defs>;
}

export function legendName(series: Series) {
  return series.observationCount === undefined ? series.name : `${series.name} (n = ${series.observationCount})`;
}

function wrapLabel(label: AxisLabel, capacity: number) {
  const words: LabelPart[][] = [];
  for (const part of typeof label === 'string' ? [label] : label) {
    // A power and its base must stay on the same line.
    if (typeof part !== 'string') words.at(-1)!.push(part);
    else for (const token of part.match(/\(n = \d+\)|[\w.-]+\p{Mark}*|.\p{Mark}*/gu) ?? []) {
      if (textUnits(token) <= capacity) words.push([token]);
      else for (const char of token.match(/.\p{Mark}*/gu) ?? []) words.push([char]);
    }
  }
  const lines: LabelPart[][] = [[]];
  let used = 0;
  for (const word of words) {
    const units = labelUnits(word);
    if (used && used + units > capacity) {
      lines.push([]);
      used = 0;
    }
    lines.at(-1)!.push(...word);
    used += units;
  }
  return lines;
}

export function indexLayout(names: string[], width: number, f: number) {
  const font = Math.max(6, 0.92 * f);
  const lineHeight = Math.max(1.4 * f, 1.5 * font, ...names.map(name => textHeightUnits(name) * f));
  const leadingMark = names.some(name => /^\p{Mark}/u.test(name));
  const keyWidth = (leadingMark ? 2.6 : 2.1) * f;
  const keyGap = (leadingMark ? 1 : 0.5) * f;
  const maxColumns = Math.max(1, Math.min(names.length, 4, Math.floor(width / (12 * f))));
  const choices = Array.from({ length: maxColumns }, (_, i) => {
    const columns = i + 1;
    const stride = (width - f) / columns;
    const capacity = (stride - keyWidth - f) / font;
    const labels = names.map(name => wrapLabel(name, capacity).map(line => line.join('')));
    let height = 0.63 * f + Math.max(0, lineHeight - 1.22 * f);
    const entries = labels.map((lines, index) => {
      const x = f / 2 + index % columns * stride + keyWidth;
      const y = height + font;
      if (index % columns === columns - 1 || index === labels.length - 1) {
        const row = labels.slice(index - index % columns, index + 1);
        height += Math.max(...row.map(label => label.length)) * lineHeight + 0.23 * f;
      }
      return { x, y, lines };
    });
    return { height, entries, font, lineHeight, keyGap };
  });
  return choices.reduce((best, next) => next.height < best.height ? next : best);
}

export function legendLayout(frame: Frame, width: number, numbered: boolean, kind: ChartKind) {
  const f = frame.settings.fontSize;
  const n = frame.series.length;
  const names = frame.series.map(legendName);
  const barSpace = kind === 'multipanel' ? 1.9 : 0;
  const columns = Math.max(2, Math.floor((width - f) / (f * (6.35 + barSpace))));
  const rows = Math.ceil(n / columns);
  const perRow = Math.ceil(n / rows);
  const markerHeight = showsMarkers(kind, frame.settings.marker) ? frame.settings.pointSize * 1.35 + 2.5 : 0;
  const rowHeight = Math.max(f * 1.52, markerHeight);
  const maxCell = (width - f) / perRow;
  const direct = names.map((name, i) => numbered ? `${i + 1} ${name}` : name);
  const needsIndex = names.some(name => textHeightUnits(name) > 1.22) || new Set(frame.series.map(row => row.name)).size !== n ||
    direct.some(label => textUnits(label) * 0.95 + 2.75 + barSpace > maxCell / f);
  const labels = needsIndex ? names.map((_, i) => String(i + 1)) : direct;
  const cell = Math.min(maxCell, f * (barSpace + Math.max(needsIndex ? 4.8 : 6.2, ...labels.map(label => textUnits(label) + 3.4))));
  const index = needsIndex ? indexLayout(names, width, f) : undefined;
  return { perRow, cell, rowHeight, labels, height: rows * rowHeight, index, barWidth: barSpace * f };
}

// Leave the start of the next dash visible even in a short legend key.
function legendDash(pattern: string | undefined, length: number) {
  if (!pattern) return;
  const parts = pattern.split(' ').map(Number);
  const period = parts.reduce((a, b) => a + b, 0);
  const ratio = length * 0.9 / period;
  return ratio < 1 ? parts.map(part => Number((part * ratio).toFixed(3))).join(' ') : pattern;
}

export function Legend({ frame, kind, width, top, layout }: {
  frame: Frame; kind: ChartKind; width: number; top: number; layout: ReturnType<typeof legendLayout>;
}) {
  const f = frame.settings.fontSize;
  const { perRow, cell, rowHeight, labels, barWidth } = layout;
  const keyLength = f * 1.88;
  return <g data-layer="legend" fontSize={f * 0.95}>{frame.series.map((row, i) => {
    const style = seriesStyle(frame, kind, row.sample);
    const y = top + rowHeight * (0.5 + Math.floor(i / perRow));
    const count = Math.min(frame.series.length - Math.floor(i / perRow) * perRow, perRow);
    const first = (width - cell * count) / 2 + i % perRow * cell + f;
    const x = first + barWidth;
    return <g key={row.id} data-group-index={i}>
      <title>{legendName(row)}</title>
      {(bars(kind) || kind === 'multipanel') && <rect x={first - 0.63 * f} y={y - 0.4 * f} width={1.26 * f} height={0.8 * f}
        {...filledStyle(frame, row, kind === 'multipanel' ? 'errorbar' : kind)} />}
      {style.line && <path d={`M${x - keyLength / 2},${y}h${keyLength}`} stroke={row.color} strokeWidth={frame.settings.lineWidth}
        strokeDasharray={legendDash(style.strokeDasharray, keyLength)} />}
      {style.showPoints && <Marker x={x} y={y} style={style} color={row.color} frame={frame} />}
      <text x={x + f * 1.28} y={y + f * 0.35}>{labels[i]}</text>
    </g>;
  })}</g>;
}

export function LabelIndex({ frame, layer, width, top, index, keys }: {
  frame: Frame; layer: 'category-index' | 'legend-index' | 'colorbar-index'; width: number; top: number;
  index: ReturnType<typeof indexLayout>; keys?: string[];
}) {
  const f = frame.settings.fontSize;
  return <g data-layer={layer} fontSize={index.font}>
    <path d={`M${f},${top + f * 0.25}H${width - f}`} stroke={frame.ink} strokeWidth={0.4} strokeOpacity={0.32} />
    {index.entries.map(({ x, y, lines }, i) => <g key={i} data-group-index={layer === 'colorbar-index' ? undefined : i}>
      <text x={x - index.keyGap} y={top + y} textAnchor="end" fontWeight="bold">{keys?.[i] ?? i + 1}</text>
      <text x={x} y={top + y} xmlSpace="preserve">{lines.map((line, j) =>
        <tspan key={j} x={x} y={top + y + j * index.lineHeight}>{line}</tspan>)}</text>
    </g>)}
  </g>;
}
