import { memo, useId, useImperativeHandle, useMemo, useRef, type Ref } from 'react';
import { getReadableTextColor, simulateColor, visionModes, type VisionMode } from './accessibility';
import { colorbarLayout, FieldPanel } from './chart-field';
import { XYPanel, xyPlot } from './chart-xy';
import type { XYSession } from './xy-data';
import { assignSamples } from './chart-encoding';
import { categoryRowGap, indexLayout, LabelIndex, labelUnits, Legend, legendLayout, legendName, round, textUnits, TextureDefinitions, xTitleLayout, type Bounds, type Frame } from './chart-layout';
import { needsCategoryNumbers, SeriesPanel, StatisticsPanel } from './chart-series';
import { chartOptions, defaultChartSettings, isFieldChart, type ChartKind, type ChartSettings } from './chart-settings';
import type { PaletteKind } from './palette-library';
import { samples } from './preview-data';
import { isOffsetChart } from './scientific-series';
import { chartScale, defaultScale } from './scale';
import type { Group, ScaleSettings } from './studio-types';
import './chart-studio.css';

export type { ChartKind } from './chart-settings';
export type ChartPreviewHandle = { getSvg: () => string };

export type ChartPreviewProps = {
  chartKind: ChartKind;
  colors: readonly string[];
  visionMode: VisionMode;
  centerValue: number;
  paletteKind: PaletteKind;
  compact?: boolean;
  redundantEncoding?: boolean;
  groups?: readonly Group[];
  scale?: ScaleSettings;
  settings?: ChartSettings;
  xy?: XYSession;
  showXYCounts?: boolean;
  ref?: Ref<ChartPreviewHandle>;
};

function caption(kind: ChartKind, settings: ChartSettings, paletteKind: PaletteKind) {
  const n = `n = ${samples[0].summary.n}`;
  if (kind === 'errorbar' || kind === 'multipanel') return `均值 ± ${settings.error.toUpperCase()}，${n} / 组`;
  if (kind === 'boxplot') return `中位数、IQR，须线 1.5 × IQR，${n} / 组`;
  if (kind === 'violin') return `高斯核密度、中位数与 IQR，${n} / 组`;
  if (kind === 'correlation') return `Pearson r，${n}，范围 −1 至 1`;
  if (isFieldChart(kind) && paletteKind === 'cyclic') return '周期映射 · 相位角';
  if (isOffsetChart(kind)) return `${kind === 'dsc' ? '吸热向上；' : ''}曲线等距纵向平移，纵轴含偏移`;
  if (kind === 'prediction') return '虚线 y = x，n = 13 / 组';
  if (kind === 'residual') return '虚线 y = 0，n = 13 / 组';
  return '';
}

function MultiPanel({ frame, bounds, stacked }: { frame: Frame; bounds: Bounds; stacked: boolean }) {
  const f = frame.settings.fontSize;
  const mid = stacked ? (bounds.top + bounds.bottom) / 2 : (bounds.left + bounds.right) / 2;
  const a = stacked ? { ...bounds, bottom: mid - 2.8 * f } : { ...bounds, right: mid - 2.75 * f };
  const b = stacked ? { ...bounds, top: mid + 2.8 * f } : { ...bounds, left: mid + 2.75 * f };
  return <g data-panel="multipanel">
    <text x={a.left - 3.6 * f} y={a.top - 0.65 * f} fontWeight="700">(a)</text>
    <text x={b.left - 3.6 * f} y={b.top - 0.65 * f} fontWeight="700">(b)</text>
    <SeriesPanel frame={frame} bounds={a} kind="line" />
    <StatisticsPanel frame={frame} bounds={b} kind="errorbar" />
  </g>;
}

export const ChartPreview = memo(function ChartPreview({
  chartKind, colors, visionMode, centerValue, paletteKind, compact = false, redundantEncoding = true,
  groups, scale, settings = defaultChartSettings, xy, showXYCounts = xy?.showXYCounts ?? false, ref,
}: ChartPreviewProps) {
  const svg = useRef<SVGSVGElement>(null);
  const uid = `figure-${useId().replace(/[^a-zA-Z0-9-]/g, '')}`;
  const field = isFieldChart(chartKind);
  const actualScale = useMemo(() => chartScale(chartKind, scale ?? defaultScale(paletteKind, centerValue)),
    [chartKind, scale, paletteKind, centerValue]);
  const sampleIndex = useMemo(() => assignSamples(groups ?? []), [groups]);
  const plot = useMemo(() => xy && xyPlot(xy), [xy]);
  const paper = simulateColor(settings.background, visionMode);
  const ink = getReadableTextColor(paper);
  const showLegend = !field && !compact && settings.legend !== 'none';
  const counts = showLegend && showXYCounts && xy ? new Map(xy.series.map(s => [s.groupId, s.count])) : undefined;
  const frame: Frame = {
    settings: { ...settings, background: paper }, redundant: redundantEncoding, uid, ink,
    series: colors.map((color, i) => {
      const group = groups?.[i];
      const id = group?.id ?? `group-${i + 1}`;
      return {
        id, name: group?.name ?? `组 ${String.fromCharCode(65 + i)}`,
        color: simulateColor(color, visionMode), sample: sampleIndex.get(id) ?? i,
        observationCount: counts?.get(id),
      };
    }),
  };
  const label = chartOptions.find(option => option.id === chartKind)!.name;
  const mode = visionModes.find(option => option.id === visionMode)!.label;
  const note = counts ? 'n 为有效观测点数' : caption(chartKind, settings, paletteKind);
  const footnote = [xy ? '本机数据' : '演示数据', note, mode].filter(Boolean).join('  ·  ');
  const title = `${label} · ${colors.length} 色 · ${footnote}`;
  const multipanel = chartKind === 'multipanel';
  const statistics = ['bar', 'errorbar', 'boxplot', 'violin'].includes(chartKind);
  const curve = !field && !statistics && !multipanel && !compact;
  const f = settings.fontSize;
  const width = settings.widthMm * 72 / 25.4;
  const left = f * (xy ? 4.95 : 4.32);
  const right = width - f * 1.55;
  const columnWidth = (right - left - 5.5 * f) / 2;
  const stacked = multipanel && (width < f * 31 || categoryRowGap(colors.length, columnWidth, f) > 0);
  const categories = multipanel || (statistics && chartKind !== 'bar');
  const categoryWidth = multipanel && !stacked ? columnWidth : right - left;
  const numbered = categories && needsCategoryNumbers(frame, categoryWidth);
  const legend = showLegend ? legendLayout(frame, width, numbered, chartKind) : undefined;
  const legendHeight = legend?.height ?? 0;
  const footerHeight = compact ? 0 : 1.58 * f;
  const topGap = (multipanel ? 2.26 : 1.05) * f;
  // Let an offset and a compound unit keep at least a 6 pt y-axis title.
  const contentHeight = Math.max(
    plot ? Math.max(11.8 * f, labelUnits(plot.axes.yLabel) * 6 + 3.65 * f)
      : (stacked ? 24.8 : field && settings.showColorbar ? 14.5 : 11.8) * f,
    curve ? (colors.length * (!plot && chartKind === 'line' ? 2.6 : !plot && isOffsetChart(chartKind) ? 2.15 : 1.4) + 3.65) * f : 0,
  );
  const extra = plot ? xTitleLayout(plot.axes.xLabel, left, right, f, true).extra
    : categories ? categoryRowGap(colors.length, categoryWidth, f) : 0;
  const bodyHeight = Math.max(width * (compact ? 0.53 : 0.63), legendHeight + topGap + footerHeight + contentHeight) + extra;
  const indexTop = bodyHeight - footerHeight;
  const bounds = {
    left, right,
    top: topGap + (settings.legend === 'top' ? legendHeight : 0),
    bottom: indexTop - (settings.legend === 'bottom' ? legendHeight : 0) - 3.65 * f - extra,
  };
  const colorbar = field && settings.showColorbar ? colorbarLayout({ frame, kind: chartKind, paletteKind, scale: actualScale, bounds }) : undefined;
  const index = colorbar?.indexed ? indexLayout(colorbar.ticks.map(String), width, f)
    : numbered && !showLegend && !compact ? indexLayout(frame.series.map(legendName), width, f) : legend?.index;
  const height = bodyHeight + (index?.height ?? 0);
  const heightMm = height * 25.4 / 72;
  const legendY = settings.legend === 'bottom' ? indexTop - legendHeight : 0;
  const footSize = Math.min(f * 0.87, (width - 2 * f) / textUnits(footnote));
  useImperativeHandle(ref, () => ({
    getSvg() {
      if (!svg.current) return '';
      const serializer = new XMLSerializer();
      if (!svg.current.querySelector('defs')) return serializer.serializeToString(svg.current);
      const copy = svg.current.cloneNode(true) as SVGSVGElement;
      for (const definition of copy.querySelectorAll('defs [id]')) {
        definition.id = definition.id.replace(uid, 'figure-export');
      }
      for (const shape of copy.querySelectorAll('[fill^="url(#"]')) {
        shape.setAttribute('fill', shape.getAttribute('fill')!.replace(uid, 'figure-export'));
      }
      return serializer.serializeToString(copy);
    },
  }), [uid]);

  if (xy && (paletteKind !== 'qualitative' || !['line', 'scatter'].includes(chartKind) || !groups
    || colors.length !== xy.series.length || groups.length !== colors.length
    || !groups.every(g => xy.series.some(column => column.groupId === g.id)))) {
    return <div className="chart-preview" role="alert">本机数据无法匹配当前图型或实验组，请重新绑定。</div>;
  }

  return <div className={`chart-preview-shell ${uid}${compact ? ' is-compact' : ''}${curve ? ' is-curve' : ''}`}>
    <div className={`chart-preview${field ? ' chart-preview-heatmap' : ''}`} role="img" aria-label={title}
      style={{ backgroundColor: paper, aspectRatio: compact ? undefined : `${width} / ${height}` }}>
      <svg ref={svg} width={`${settings.widthMm}mm`} height={`${round(heightMm)}mm`}
        viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" fill={ink}
        fontFamily={`${settings.fontFamily}, Microsoft YaHei, PingFang SC, sans-serif`} fontSize={f}>
        <title>{title}</title>
        <desc>{field ? `${actualScale.min} 至 ${actualScale.max}${paletteKind === 'diverging' ? `，中心 ${actualScale.center}` : ''}`
          : frame.series.map(legendName).join('，')}</desc>
        <rect width={width} height={height} fill={paper} />
        {settings.texture && (statistics || multipanel) && <TextureDefinitions frame={frame} kind={chartKind} />}
        {legend && <Legend frame={frame} kind={chartKind} top={legendY} width={width} layout={legend} />}
        {plot && (chartKind === 'line' || chartKind === 'scatter') ? <XYPanel frame={frame} bounds={bounds} kind={chartKind} plot={plot} />
          : field ? <FieldPanel frame={frame} bounds={bounds} kind={chartKind} paletteKind={paletteKind}
          scale={actualScale} colors={colors} visionMode={visionMode} colorbar={colorbar} />
          : multipanel ? <MultiPanel frame={frame} bounds={bounds} stacked={stacked} />
          : statistics ? <StatisticsPanel frame={frame} bounds={bounds} kind={chartKind} />
          : <SeriesPanel frame={frame} bounds={bounds} kind={chartKind} />}
        {index && <LabelIndex frame={frame} width={width} top={indexTop} index={index} keys={colorbar?.labels}
          layer={colorbar ? 'colorbar-index' : legend ? 'legend-index' : 'category-index'} />}
        {!compact && <text x={width / 2} y={height - f * 0.45} fontSize={footSize} textAnchor="middle" opacity={0.75}>{footnote}</text>}
      </svg>
    </div>
  </div>;
});
