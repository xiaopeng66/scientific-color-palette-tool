import { useMemo } from 'react';
import { getReadableTextColor, simulateColor, type VisionMode } from './accessibility';
import { ChartAxes, insetPlot, matchUnits, path, round, textUnits, type Axes, type Bounds, type Frame } from './chart-layout';
import type { ChartKind } from './chart-settings';
import type { PaletteKind } from './palette-library';
import { correlationMatrix, type Point } from './preview-data';
import { linearFraction, scaleBin, scaleColors, scalePosition, scaleSampleIndex, scaleTicks } from './scale';
import { contourSegments, fieldAspect, sampleField } from './scientific-fields';
import type { ScaleSettings } from './studio-types';

type FieldProps = {
  frame: Frame; bounds: Bounds; kind: ChartKind; paletteKind: PaletteKind;
  scale: ScaleSettings; colors: readonly string[]; visionMode: VisionMode;
};

const metric = (value: number) => String(Number(value.toPrecision(4)));
const axesTicks = [0, 2, 4, 6, 8, 10];
const names = correlationMatrix.map((_, i) => `X${i + 1}`);
const matrixAxes: Axes = { xTicks: [0, names.length], yTicks: [names.length, 0], categories: names, rowNames: names, xLabel: '', yLabel: '' };
const fieldAxes: Axes = { xTicks: axesTicks, yTicks: [0, 2, 4, 6], xLabel: 'x (mm)', yLabel: 'y (mm)' };
const scaleUnit = (kind: ChartKind, cyclic: boolean) => {
  if (kind === 'correlation') return 'r';
  if (cyclic) return 'φ (°)';
  if (kind === 'temperature') return 'T (°C)';
  if (kind === 'stress') return 'σ (MPa)';
  if (kind === 'displacement') return 'u (mm)';
  return 'a.u.';
};

export function colorbarLayout({ frame, kind, paletteKind, scale, bounds }: Omit<FieldProps, 'colors' | 'visionMode'>) {
  const labelSize = frame.settings.fontSize * 0.88;
  const unit = scaleUnit(kind, paletteKind === 'cyclic');
  const left = Math.max(bounds.left + labelSize * 1.7, labelSize * (textUnits(unit) + 1.2));
  const width = bounds.right - left - labelSize * 1.9;
  const height = labelSize * 0.98;
  const ticks = scaleTicks(paletteKind, scale);
  const positions = ticks.map(tick => left + width * scalePosition(tick, paletteKind, scale));
  const labels = ticks.map(String);
  const rows = [-Infinity, -Infinity];
  const textSize = Math.min(labelSize, width * 1.4 / Math.max(1, labels.reduce((sum, t) => sum + textUnits(t) + 0.5, 0)));
  const labelPositions = positions.map((x, i) => {
    const half = textUnits(labels[i]) * textSize / 2;
    const px = Math.max(left - labelSize + half, Math.min(x, left + width + labelSize * 3.3 - half));
    const row = rows.findIndex(end => px - half > end);
    if (row !== -1) rows[row] = px + half + textSize * 0.38;
    return { x: px, row };
  });
  const bar = { left, width, height, labelSize, unit, ticks, positions };
  if (!frame.settings.showTicks || (textSize >= 5.25 && labelPositions.every(p => p.row >= 0))) {
    return { ...bar, labels, labelPositions, textSize, indexed: false };
  }
  // Use letters instead of numbers so the key cannot be mistaken for the
  // measured value. Spread only colliding keys and keep each tick in place.
  const gap = Math.min(labelSize * 1.35, width / Math.max(1, ticks.length - 1));
  let next = left;
  const keys = positions.map((x, i) => {
    const px = Math.min(Math.max(next, x), left + width - gap * (ticks.length - 1 - i));
    next = px + gap;
    return { x: px, row: 0 };
  });
  return { ...bar, labels: ticks.map((_, i) => String.fromCharCode(97 + i)), labelPositions: keys,
    textSize: Math.min(labelSize, gap), indexed: true };
}

type ColorbarLayout = ReturnType<typeof colorbarLayout>;
function Colorbar({ frame, scale, table, y, layout }: {
  frame: Frame; scale: ScaleSettings; table: string[]; y: number; layout: ColorbarLayout;
}) {
  const { settings, ink } = frame;
  const { left, width, height, labelSize, unit, ticks, positions, labels, labelPositions, textSize, indexed } = layout;
  const id = `${frame.uid}-scale`;
  return <g data-layer="colorbar" fontSize={labelSize}>
    <text x={left - labelSize * 0.85} y={y + labelSize * 0.85} textAnchor="end">{unit}</text>
    {scale.continuous ? <>
      <defs><linearGradient id={id}>{table.map((color, i) => <stop key={i} offset={i / (table.length - 1)} stopColor={color} />)}</linearGradient></defs>
      <rect x={left} y={y} width={width} height={height} fill={`url(#${id})`} />
    </> : <g shapeRendering="crispEdges">{frame.series.map((row, i) => <rect key={row.id} fill={row.color}
      x={left + width * i / frame.series.length} y={y} width={width / frame.series.length} height={height} />)}</g>}
    <rect x={left} y={y} width={width} height={height} fill="none" stroke={ink} strokeOpacity={0.5} strokeWidth={0.35} />
    {settings.showTicks && positions.map((x, i) => <g key={i} data-value={ticks[i]}>
      <title>{String(ticks[i])}</title>
      <path d={`M${x},${y + height}v${labelSize * 0.35}`} stroke={ink} strokeWidth={settings.axisWidth} />
      {indexed && <path d={`M${x},${y + height + labelSize * 0.35}L${labelPositions[i].x},${y + height + labelSize * 1.1}`}
        stroke={ink} strokeWidth={0.4} opacity={0.7} />}
      <text x={labelPositions[i].x} y={y + height + (indexed ? labelSize * 2.1 : textSize * (1.25 + labelPositions[i].row * 1.28))}
        fontSize={textSize} textAnchor="middle">{labels[i]}</text>
    </g>)}
  </g>;
}

function fieldGeometry(kind: ChartKind, cyclic: boolean, bounds: Bounds, min: number, max: number) {
  const values = kind === 'correlation' ? correlationMatrix : sampleField(kind, cyclic);
  const dx = (bounds.right - bounds.left) / values[0].length;
  const dy = (bounds.bottom - bounds.top) / values.length;
  const cells = values.flatMap((row, j) => row.flatMap((value, i) => {
    if (value === null) return [];
    const x = bounds.left + i * dx;
    const y = bounds.top + j * dy;
    return [{ x, y, value, i, j, rect: `M${round(x)},${round(y)}H${round(x + dx)}V${round(y + dy)}H${round(x)}Z` }];
  }));
  const project = ([x, y]: Point): Point => [bounds.left + x * dx, bounds.top + y * dy];
  // Each line must have its own representable magnitude inside the domain.
  // Derive the crossing from that value so the path agrees with the label.
  const levels = kind === 'contour' ? Array.from({ length: 11 }, (_, i) => linearFraction(min, max, i + 1, 12)) : [];
  const contours = [...new Set(levels)].filter(v => v > min && v < max).map(value => {
    const t = (value - min) / (max - min);
    const d = contourSegments(values, t, cyclic).map(pair => path(pair.map(project))).join('');
    return { value, d };
  });
  return { cells, dx, dy, contours };
}

export function FieldPanel({ frame, bounds, kind, paletteKind, colors, scale, visionMode, colorbar }: FieldProps & { colorbar?: ColorbarLayout }) {
  const { settings } = frame;
  const correlation = kind === 'correlation';
  const cyclic = paletteKind === 'cyclic';
  const f = settings.fontSize;
  const colorbarHeight = settings.showColorbar ? (settings.showTicks ? 3.5 : 1.48) * f : 0;
  const above = settings.colorbarPosition === 'top';
  const barTop = above ? bounds.top - 0.46 * f : bounds.bottom + 3.62 * f - colorbarHeight;
  const plotTop = bounds.top + (above ? colorbarHeight : 0);
  const plotBottom = bounds.bottom - (above ? 0 : colorbarHeight) + (correlation ? f : 0);
  const shift = correlation ? 1.4 * f : 0;
  const plot = useMemo(() => matchUnits({ top: plotTop, bottom: plotBottom, left: bounds.left - shift, right: bounds.right - shift },
    correlation ? 1 : fieldAspect), [plotTop, plotBottom, bounds.left, bounds.right, shift, correlation]);
  const dataBounds = insetPlot(plot, settings);
  const geometry = useMemo(() => fieldGeometry(kind, cyclic, dataBounds, scale.min, scale.max),
    [kind, cyclic, dataBounds.left, dataBounds.right, dataBounds.top, dataBounds.bottom, scale.min, scale.max]);
  const { dx, dy, cells, contours } = geometry;
  const table = useMemo(() => scale.continuous ? scaleColors(colors, paletteKind, scale).map(color => simulateColor(color, visionMode)) : [],
    [colors, paletteKind, scale, visionMode]);
  // Interpolate physical values from the nearer end. For [-1e16, 1] the
  // rounded span loses the upper endpoint if added back to the lower one.
  const span = scale.max - scale.min;
  const fieldValue = (fraction: number) => fraction <= 0.5
    ? scale.min + fraction * span : scale.max - (1 - fraction) * span;
  const bin = !scale.continuous && scaleBin(colors.length, paletteKind, scale);
  const colorAt = (value: number) => bin ? frame.series[bin(value)].color
    : table[scaleSampleIndex(scalePosition(value, paletteKind, scale), table.length)];
  const paths = new Map<string, string>();
  if (!correlation && kind !== 'contour') for (const cell of cells) {
    const color = colorAt(fieldValue(cell.value));
    paths.set(color, (paths.get(color) ?? '') + cell.rect);
  }
  const axes = correlation ? matrixAxes : fieldAxes;
  return <g data-panel={kind}>
    <g shapeRendering="crispEdges">{[...paths].map(([fill, d]) => <path key={fill} fill={fill} d={d} />)}</g>
    {contours.map(({ value, d }) => <path key={value} fill="none" stroke={colorAt(value)} strokeWidth={settings.lineWidth}
      strokeLinecap="round" d={d}><title>{value}</title></path>)}
    {kind === 'contour' && !contours.length && <text textAnchor="middle" x={(plot.left + plot.right) / 2} y={(plot.top + plot.bottom) / 2}
      fontSize={Math.min(f, (plot.right - plot.left) / 12)}>区间内无可用等值线</text>}
    {correlation && cells.map(({ x, y, i, j, value }) => {
      const color = colorAt(value);
      return <g key={`${i}-${j}`}>
        <title>{`${names[i]} × ${names[j]} · r = ${metric(value)}`}</title>
        <rect x={x} y={y} width={dx} height={dy} fill={color} stroke={settings.background} strokeWidth={0.38} />
        <text x={x + dx / 2} y={y + 0.58 * dy} textAnchor="middle" fontSize={Math.min(dx / 3.2, f)} fill={getReadableTextColor(color)}>
          {i === j ? '1' : value.toFixed(2)}
        </text>
      </g>;
    })}
    <ChartAxes frame={frame} bounds={plot} axes={axes} dataBounds={dataBounds} field />
    {colorbar && <Colorbar frame={frame} scale={scale} table={table} y={barTop} layout={colorbar} />}
  </g>;
}
