import { useMemo } from 'react';
import { seriesStyle } from './chart-encoding';
import { ChartAxes, insetPlot, path, projection, round, type AxisLabel, type Bounds, type Frame } from './chart-layout';
import { chartLimits } from './chart-settings';
import type { Point } from './preview-data';
import { decimalDifference, decimalSpan, exactDecimal, type XYAxisValues, type XYSession } from './xy-data';

function axisTitle(title: string, unit: string, origin: string, exponent: number): AxisLabel {
  if (origin === '0' && !exponent) return unit ? `${title} (${unit})` : title;
  const label: AxisLabel = [];
  const suffix = unit ? ` ${unit}` : '';
  if (origin !== '0') {
    label.push(`(${title} ${origin.startsWith('-') ? '+' : '−'} `);
    const [digits, power] = origin.replace(/^-/, '').split('e');
    const decimalPoint = digits.length + Number(power);
    if (decimalPoint < 0 || decimalPoint > 3) {
      const coefficient = digits.length === 1 ? digits : `${digits[0]}.${digits.slice(1)}`;
      label.push(coefficient === '1' ? '10' : `${coefficient} × 10`, { exponent: decimalPoint - 1 });
    } else if (decimalPoint === 0) label.push(`0.${digits}`);
    else if (decimalPoint >= digits.length) label.push(digits.padEnd(decimalPoint, '0'));
    else label.push(`${digits.slice(0, decimalPoint)}.${digits.slice(decimalPoint)}`);
    label.push(`${suffix})`);
  } else label.push(title);
  if (exponent) {
    label.push(unit ? ' / (10' : ' / 10', { exponent });
    if (unit) label.push(`${suffix})`);
  } else if (unit) label.push(` / (${unit})`);
  return label;
}

function numericAxis(min: number, max: number, title: string, unit: string, values: XYAxisValues) {
  const magnitude = Math.max(Math.abs(min), Math.abs(max));
  const span = max - min;
  let origin = '0';
  let exponent = magnitude && (magnitude < 0.1 || magnitude >= 1000) ? Math.max(-323, Math.floor(Math.log10(magnitude))) : 0;
  if (span > 0 && (span < magnitude / 100 || span < 1e-308)) {
    const first = values.get(min)!.canonical;
    const measured = decimalSpan(values.get(max)!.canonical, first);
    if (measured.value / span < 1 / 16) {
      // Inputs straddling a binary rounding boundary can be arbitrarily close.
      // Keep the exact first decimal in the title and scale before rounding.
      origin = first;
      exponent = measured.exponent;
    } else if (span < magnitude / 100) {
      const digits = Math.max(1, Math.min(17, Math.floor(Math.log10(magnitude)) - measured.exponent));
      const anchor = Number(min.toPrecision(digits));
      origin = exactDecimal(String(Number.isFinite(anchor) ? anchor : min));
      exponent = measured.exponent < -1 || measured.exponent >= 3 ? measured.exponent : 0;
    }
  }
  const coordinates = new Map<number, number>();
  const convert = (value: number) => {
    if (origin === '0' && exponent === 0) return value;
    // Subtract the decimal printed on the axis, not its binary approximation.
    // Shifting the power here also avoids rounding subnormal scale factors.
    const cached = coordinates.get(value);
    if (cached !== undefined) return cached;
    const result = decimalDifference(values.get(value)!.canonical, origin, exponent);
    coordinates.set(value, result);
    return result;
  };
  let low = convert(min);
  let high = convert(max);
  if (high === low) {
    const margin = low === 0 ? 1 : Math.abs(low) * 0.1;
    low -= margin;
    high += margin;
  }
  const raw = (high - low) / 4;
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find(size => size * base >= raw) ?? 10) * base;
  // Compare against the tick actually drawn. A quotient such as 0.3 / 0.1
  // rounds down, but an observation just below 0.3 still needs an extra tick.
  const tickAt = (index: number) => Number((index * step).toPrecision(6));
  let start = Math.round(low / step);
  let end = Math.round(high / step);
  if (tickAt(start) > low) start--;
  if (tickAt(end) < high) end++;
  const ticks = Array.from({ length: end - start + 1 }, (_, i) => tickAt(start + i));
  return { convert, ticks, label: axisTitle(title, unit, origin, exponent) };
}

export function xyPlot(xy: XYSession) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const column of xy.series) for (const segment of column.segments) for (const [u, v] of segment) {
    minX = Math.min(minX, u); maxX = Math.max(maxX, u);
    minY = Math.min(minY, v); maxY = Math.max(maxY, v);
  }
  const horizontal = numericAxis(minX, maxX, xy.xTitle, xy.xUnit, xy.xValues);
  const vertical = numericAxis(minY, maxY, xy.yTitle, xy.yUnit, xy.yValues);
  return {
    xy, u: horizontal.convert, v: vertical.convert,
    axes: { xTicks: horizontal.ticks, yTicks: vertical.ticks, xLabel: horizontal.label, yLabel: vertical.label },
  };
}

type Style = ReturnType<typeof seriesStyle>;
function markerPath(shape: Style['shape'], size: number) {
  const r = size / 2;
  switch (shape) {
    case 'circle': return `m${-r},0a${r},${r} 0 1 0 ${size},0a${r},${r} 0 1 0 ${-size},0z`;
    case 'square': return `m${-r},${-r}h${size}v${size}h${-size}z`;
    case 'diamond': return `m0,${round(-1.35 * r)}l${round(1.15 * r)},${round(1.35 * r)} ${round(-1.15 * r)},${round(1.35 * r)} ${round(-1.15 * r)},${round(-1.35 * r)}z`;
    case 'cross': {
      const a = round(0.43 * r), b = round(1.2 * r), d = round(b - a);
      return `m${-a},${-b}h${2 * a}v${d}h${d}v${2 * a}h${-d}v${d}h${-2 * a}v${-d}h${-d}v${-2 * a}h${d}z`;
    }
    default: {
      const sign = shape === 'inverted' ? -1 : 1;
      return `m0,${round(-1.3 * r * sign)}l${round(1.24 * r)},${round(2.24 * r * sign)}h${round(-2.48 * r)}z`;
    }
  }
}

// One line path and one marker path per group. React can change the colour
// without recreating thousands of points, including in side-by-side proofs.
function XYSeries({ segments, style, frame, color, map }: {
  segments: Point[][]; style: Style; frame: Frame; color: string; map: (p: Point) => Point;
}) {
  const { lineWidth, pointSize, outline, background } = frame.settings;
  const { line, showPoints, hollow, shape } = style;
  const geometry = useMemo(() => {
    const marker = markerPath(shape, pointSize);
    const strokes: string[] = [];
    const marks: string[] = [];
    for (const segment of segments) {
      const points = segment.map(map);
      if (line) strokes.push(path(points));
      if (showPoints) {
        for (const [x, y] of points) marks.push(`M${round(x)},${round(y)}${marker}`);
      } else if (points.length) {
        // One visible mark for a run with no length at the SVG's resolution.
        const x = round(points[0][0]), y = round(points[0][1]);
        if (points.every(([u, v]) => round(u) === x && round(v) === y)) marks.push(`M${x},${y}${marker}`);
      }
    }
    return { stroke: strokes.join(''), marks: marks.join('') };
  }, [segments, map, line, showPoints, shape, pointSize]);
  return <>
    {line && <path d={geometry.stroke} stroke={color} fill="none" strokeWidth={lineWidth}
      strokeDasharray={style.strokeDasharray} strokeLinejoin="round" />}
    {geometry.marks && <path data-isolated={showPoints ? undefined : 'true'} d={geometry.marks} fill={hollow ? background : color}
      stroke={hollow ? color : outline ? frame.ink : background} strokeLinejoin="round"
      strokeWidth={hollow ? Math.min(0.95, pointSize * 0.24) : Math.min(0.35, pointSize * 0.11)} />}
  </>;
}

export function XYPanel({ frame, bounds, kind, plot }: { frame: Frame; bounds: Bounds; kind: 'line' | 'scatter'; plot: ReturnType<typeof xyPlot> }) {
  const dataBounds = insetPlot(bounds, { ...frame.settings, pointSize: chartLimits.pointSize[1] }, true);
  const { top, left, right, bottom } = dataBounds;
  const { xy, axes, u, v } = plot;
  const map = useMemo(() => {
    const { x, y } = projection({ top, left, right, bottom }, axes);
    return ([a, b]: Point): Point => [x(u(a)), y(v(b))];
  }, [top, left, right, bottom, axes, u, v]);
  return <g data-panel={kind}>
    <ChartAxes frame={frame} axes={axes} bounds={bounds} dataBounds={dataBounds} numeric />
    {frame.series.map((row, index) => {
      const column = xy.series.find(s => s.groupId === row.id)!;
      return <g key={row.id} data-group={row.id} data-group-index={index}>
        <title>{row.name}</title>
        <XYSeries frame={frame} map={map} color={row.color} style={seriesStyle(frame, kind, row.sample)} segments={column.segments} />
      </g>;
    })}
  </g>;
}
