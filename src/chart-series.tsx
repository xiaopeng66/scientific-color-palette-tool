import { getReadableTextColor } from './accessibility';
import { ChartAxes, filledStyle, insetPlot, Marker, matchUnits, path, projection, round, textUnits, type Axes, type Bounds, type Frame } from './chart-layout';
import { seriesStyle, showsMarkers } from './chart-encoding';
import type { ChartKind } from './chart-settings';
import { getLinePreviewSeries, samples, type Point } from './preview-data';
import { overlayFrame } from './scientific-series';

const timeCourse = getLinePreviewSeries(12);
type PanelProps = { frame: Frame; bounds: Bounds; kind: ChartKind };

export function SeriesPanel({ frame, bounds: rect, kind }: PanelProps) {
  const bounds = kind === 'nyquist' ? matchUnits(rect, 2) : kind === 'prediction' ? matchUnits(rect, 1) : rect;
  const { settings, series } = frame;
  const data = overlayFrame(kind, series.map(row => row.sample));
  const dataBounds = insetPlot(bounds, settings, showsMarkers(kind, settings.marker));
  const { x, y } = projection(dataBounds, data);
  const scientific = !['line', 'scatter', 'prediction', 'residual'].includes(kind);
  const reference = kind === 'prediction' ? `M${x(0)},${y(0)}L${x(100)},${y(100)}`
    : ['residual', 'cv'].includes(kind) ? `M${dataBounds.left},${y(0)}H${dataBounds.right}` : '';
  return <g data-panel={kind}>
    <ChartAxes frame={frame} bounds={bounds} axes={data} dataBounds={dataBounds} />
    {reference && <path d={reference} stroke={frame.ink} strokeDasharray="3 2" strokeOpacity={0.6} strokeWidth={settings.axisWidth} />}
    {series.map((row, index) => {
      const values = data.points[row.sample];
      const style = seriesStyle(frame, kind, row.sample);
      const stride = scientific ? Math.max(1, Math.round(values.length / 7)) : 1;
      return <g key={row.id} data-group={row.id} data-group-index={index}>
        <title>{row.name}</title>
        {style.line && <path d={path(values.map(([u, v]) => [x(u), y(v)]))} stroke={row.color}
          fill="none" strokeWidth={settings.lineWidth} strokeLinejoin="round" strokeDasharray={style.strokeDasharray} />}
        {style.showPoints && values.map(([u, v], i) => i % stride === 0 && <g key={i}>
          <title>{`${row.name} · (${round(u)}, ${round(v)})`}</title>
          <Marker frame={frame} x={x(u)} y={y(v)} style={style} color={row.color} />
        </g>)}
      </g>;
    })}
  </g>;
}

export function needsCategoryNumbers(frame: Frame, width: number) {
  const widest = Math.max(...frame.series.map(row => textUnits(row.name) + 0.5));
  return width < widest * frame.series.length * Math.max(6, frame.settings.fontSize * 0.72);
}

export function StatisticsPanel({ frame, bounds, kind }: PanelProps) {
  const { series, ink, settings } = frame;
  const grouped = kind === 'bar';
  const distribution = kind === 'boxplot' || kind === 'violin';
  const n = series.length;
  const times = [1, 3, 5];
  const numbered = needsCategoryNumbers(frame, bounds.right - bounds.left);
  const axes: Axes = {
    xLabel: grouped ? '时间 (h)' : '实验组', xTicks: [0, grouped ? times.length : n],
    categories: grouped ? times.map(i => String(i * 2)) : series.map((row, i) => numbered ? String(i + 1) : row.name),
    yLabel: '响应 (a.u.)', yTicks: distribution ? [0, 10, 20, 30, 40, 50] : [0, 10, 20, 30, 40],
  };
  const dataBounds = { ...insetPlot(bounds, settings), left: bounds.left, right: bounds.right };
  const { x, y } = projection(dataBounds, axes);
  const width = Math.min((x(1) - x(0)) * (grouped ? 0.78 / n : 0.64), settings.fontSize * 4);
  const stroke = settings.axisWidth;
  return <g data-panel={kind}>
    <ChartAxes frame={frame} bounds={bounds} axes={axes} dataBounds={dataBounds} />
    {series.map((row, i) => {
      const { summary, density } = samples[row.sample];
      const { mean, q1, q3, median, high, low, outliers } = summary;
      const cx = x(i + 0.5);
      const fill = filledStyle(frame, row, kind);
      const contrast = getReadableTextColor(row.color);
      const whisker = (min: number, max: number, cap: number) => (
        <path d={`M${cx},${y(min)}V${y(max)}M${cx - cap},${y(min)}h${2 * cap}M${cx - cap},${y(max)}h${2 * cap}`}
          stroke={ink} strokeWidth={stroke} />
      );
      if (grouped) return <g key={row.id} data-group={row.id} data-group-index={i}>{times.map((index, t) => {
        const value = timeCourse[row.sample].values[index];
        const left = x(t + 0.5) + width * (i - n / 2);
        // A wide axis stroke must not obscure the hollow interior or its neighbour.
        const border = fill.stroke === 'none' ? 0 : Math.min(fill.strokeWidth, width * 0.26);
        return <rect key={index} x={left + border / 2} y={y(value)} width={width * 0.93 - border} height={y(0) - y(value)}
          {...fill} strokeWidth={border}>
          <title>{`${row.name} · ${2 * index} h · ${value}`}</title>
        </rect>;
      })}</g>;
      if (kind === 'errorbar') {
        const error = summary[settings.error];
        return <g key={row.id} data-group={row.id} data-group-index={i}>
          <title>{`${row.name} · ${round(mean)} ± ${round(error)} (${settings.error.toUpperCase()})`}</title>
          <rect x={cx - width / 2} y={y(mean)} width={width} height={y(0) - y(mean)} {...fill} />
          {whisker(mean - error, mean + error, width / 5)}
          {settings.barFill === 'solid' && <path d={`M${cx},${y(mean)}V${y(mean - error)}M${cx - width / 5},${y(mean - error)}h${width * 0.4}`}
            stroke={contrast} strokeWidth={stroke} />}
        </g>;
      }
      const label = `${row.name} · Q₁ ${round(q1)} · 中位 ${round(median)} · Q₃ ${round(q3)}`;
      if (kind === 'boxplot') return <g key={row.id} data-group={row.id} data-group-index={i}>
        <title>{label}</title>
        {whisker(low, high, width / 4)}
        <rect x={cx - width / 2} y={y(q3)} width={width} height={y(q1) - y(q3)} {...fill} />
        <path d={`M${cx - width / 2},${y(median)}h${width}`} stroke={contrast} strokeWidth={stroke * 1.8} />
        {outliers.map((v, index) => <circle key={index} cx={cx} cy={y(v)} r={settings.pointSize * 0.32} fill={row.color} stroke={ink} strokeWidth={0.35} />)}
      </g>;
      const peak = Math.max(...density.map(([, d]) => d));
      const side = (sign: number) => density.map(([v, d]): Point => [cx + sign * width / 2 * d / peak, y(v)]);
      return <g key={row.id} data-group={row.id} data-group-index={i}>
        <title>{label}</title>
        <path d={`${path([...side(1), ...side(-1).reverse()])}Z`} {...fill} />
        <path d={`M${cx},${y(q1)}V${y(q3)}`} stroke={contrast} strokeWidth={stroke * 2} />
        <circle cx={cx} cy={y(median)} r={settings.pointSize * 0.37} fill={contrast} stroke={row.color} strokeWidth={0.3} />
      </g>;
    })}
  </g>;
}
