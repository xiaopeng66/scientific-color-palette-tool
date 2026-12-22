import type { ChartKind } from './chart-settings';
import { getScatterPreviewSeries, modelPoints, type Point } from './preview-data';

export type SeriesFrame = {
  xLabel: string;
  xTicks: number[];
  yLabel: string;
  yTicks: number[];
  points: Point[][];
};

const intensity = '强度 (a.u.)';
const wavelength = '波长 (nm)';
const temperature = '温度 (°C)';
const response = '响应 (a.u.)';
const peak = (x: number, center: number, width: number) => Math.exp(-0.5 * ((x - center) / width) ** 2);
const step = (x: number, center: number, width: number) => 1 / (1 + Math.exp((center - x) / width));

// Synthetic curves are solely intended for testing visual encoding. All series and
// axes are independent of the colour ramp, vision simulation and selected figure width.
function curve(
  xLabel: string, xTicks: number[], yLabel: string, yTicks: number[],
  value: (x: number, group: number, t: number) => number | Point, segments = 180,
): SeriesFrame {
  return {
    xLabel, xTicks, yLabel, yTicks,
    points: Array.from({ length: 12 }, (_, group) => Array.from({ length: segments + 1 }, (_, i): Point => {
      const t = i / segments;
      const x = xTicks[0] + t * (xTicks.at(-1)! - xTicks[0]);
      const y = value(x, group, t);
      return typeof y === 'number' ? [x, y] : y;
    })),
  };
}

const builders: Partial<Record<ChartKind, () => SeriesFrame>> = {
  line: () => ({
    xLabel: '时间 (h)', xTicks: [0, 2, 4, 6, 8, 10], yLabel: response, yTicks: [0, 10, 20, 30, 40],
    points: Array.from({ length: 12 }, (_, group) => [1, 3.5, 3, 5.5, 7, 9].map((value, index): Point =>
      [index * 2, 2 + group * 2.35 + value + (group % 3) * index * 0.02])),
  }),
  scatter: () => ({
    xLabel: '变量 X (a.u.)', xTicks: [0, 1, 2, 3, 4, 5], yLabel: '变量 Y (a.u.)', yTicks: [0, 1, 2, 3, 4],
    points: getScatterPreviewSeries(12).map(series => series.values),
  }),
  prediction: () => ({
    xLabel: '实测值 (a.u.)', xTicks: [0, 20, 40, 60, 80, 100], yLabel: '预测值 (a.u.)', yTicks: [0, 25, 50, 75, 100],
    points: Array.from({ length: 12 }, (_, group) => modelPoints(group, false)),
  }),
  residual: () => ({
    xLabel: '实测值 (a.u.)', xTicks: [0, 20, 40, 60, 80, 100], yLabel: '预测 − 实测 (a.u.)', yTicks: [-10, -5, 0, 5, 10],
    points: Array.from({ length: 12 }, (_, group) => modelPoints(group, true)),
  }),
  xrd: () => curve('2θ (°)', [10, 25, 40, 55, 70, 85], intensity, [0, 25, 50, 75, 100], (x, g) => {
    const shift = x + 0.26 * g;
    const peaks = peak(shift, 26.4, 0.55) + 0.65 * peak(shift, 43.1, 0.42) + 0.34 * peak(shift, 52.3, 0.6)
      + 0.15 * peak(shift, 66.5, 0.38) + 0.3 * peak(shift, 78.2, 0.6);
    return 3 + g * 3.9 + (91 - g * 4.7) * peaks + Math.cos(x * 1.3 + g) * 0.55;
  }, 400),
  raman: () => curve('Raman 位移 (cm⁻¹)', [500, 1000, 1500, 2000, 2500, 3000], intensity, [0, 25, 50, 75, 100], (x, g) =>
    4 + g * 2 + (32 + g * 1.8) * peak(x, 1340 + g * 6, 77) + (89 - g * 5.5) * peak(x, 1580 + g * 3, 45)
    + (36 - g) * peak(x, 2680, 90) + Math.sin(0.12 * x + g) * 0.5),
  ftir: () => curve('波数 (cm⁻¹)', [4000, 3200, 2400, 1600, 800, 400], '透射率 (%)', [0, 25, 50, 75, 100], (x, g) =>
    97 - 3 * g - (12 + 2.3 * g) * peak(x, 3350, 225) - 17 * peak(x, 2880, 52) - (54 - 2.1 * g) * peak(x, 1720, 36)
    - 21 * peak(x, 1430, 58) - 35 * peak(x, 1130 + g * 4, 83) - 15 * peak(x, 732, 36), 300),
  xps: () => curve('结合能 (eV)', [294, 291, 288, 285, 282, 279], intensity, [0, 25, 50, 75, 100], (x, g) =>
    3 + 9 * step(x, 286, 0.9) + (85 - 4.8 * g) * peak(x, 284.7 + 0.14 * g, 0.69) + (13 + 2 * g) * peak(x, 288.4, 0.86)),
  uvvis: () => curve(wavelength, [200, 320, 440, 560, 680, 800], '吸光度', [0, 0.5, 1, 1.5, 2], (x, g) =>
    0.06 + 0.8 * (1 - step(x, 355 + g * 14, 23)) + (1.05 - 0.06 * g) * peak(x, 268, 34) + (0.15 + 0.06 * g) * peak(x, 515, 49)),
  pl: () => curve(wavelength, [350, 430, 510, 590, 670, 750], intensity, [0, 25, 50, 75, 100], (x, g) =>
    2 + (94 - g * 4.3) * peak(x, 455 + 16 * g, 34 + g) + 12 * peak(x, 533 + 16 * g, 18 + g)),
  cv: () => curve('电位 (V)', [-0.6, -0.3, 0, 0.3, 0.6], '电流 (mA)', [-4, -2, 0, 2, 4], (_, g, t) => {
    const x = 0.6 - 2.4 * Math.abs(t - 0.5);
    const direction = t <= 0.5 ? 1 : -1;
    const capacitive = (0.28 + g * 0.08) * Math.sqrt(Math.max(0, 1 - (x / 0.6) ** 2));
    return [x, 0.38 * x + direction * (capacitive + (1.05 + g * 0.13) * peak(x, direction * (0.16 + g * 0.01), 0.09))];
  }),
  gcd: () => curve('时间 (s)', [0, 60, 120, 180, 240, 300], '电位 (V)', [0, 0.3, 0.6, 0.9, 1.2], (_, g, t) =>
    [t * (135 + 15 * g), t <= 0.5 ? 2.25 * t : 2.05 * (1 - t)]),
  nyquist: () => curve('Z′ (Ω)', [0, 20, 40, 60, 80, 100], '−Z″ (Ω)', [0, 10, 20, 30, 40, 50], (_, g, t) => {
    const radius = 10 + g * 2.2;
    const angle = Math.min(1, t / 0.75) * Math.PI;
    const tail = Math.max(0, t - 0.75) * 100;
    return [5 + radius * (1 - Math.cos(angle)) + tail, radius * Math.sin(angle) + tail];
  }, 80),
  cycling: () => curve('循环次数', [0, 100, 200, 300, 400, 500], '容量保持率 (%)', [50, 60, 70, 80, 90, 100], (x, g, t) =>
    100 - (4 + g * 0.9) * (1 - Math.exp(-x / 35)) - (3.5 + g * 2.6) * t + 0.5 * Math.sin(x * 0.4 + g) * t, 100),
  tga: () => curve(temperature, [0, 200, 400, 600, 800], '剩余质量 (%)', [0, 25, 50, 75, 100], (x, g) =>
    100 - 6 * step(x, 115, 17) - (62 - 2.3 * g) * step(x, 315 + 15 * g, 18) - 24 * step(x, 552 + 10 * g, 28)),
  dsc: () => curve(temperature, [0, 50, 100, 150, 200, 250], '热流 (mW)', [-6, -3, 0, 3, 6], (x, g) =>
    1.5 - g * 0.23 - 0.8 * step(x, 46, 4) + (4 + 0.05 * g) * peak(x, 98 + 3 * g, 8) - (5 - g * 0.12) * peak(x, 167 + 4 * g, 9)),
  'stress-strain': () => curve('应变 (%)', [0, 5, 10, 15, 20, 25], '应力 (MPa)', [0, 100, 200, 300, 400, 500], (_, g, t) => {
    const strain = (23 - g * 1.3) * t;
    return [strain, (164 + 19 * g) * (1 - Math.exp(-strain * 1.25)) + 91 * Math.sqrt(t) - 68 * t ** 8];
  }),
};

const frames = new Map<ChartKind, SeriesFrame>();
export function seriesFrame(kind: ChartKind): SeriesFrame {
  const cached = frames.get(kind);
  if (cached) return cached;
  const create = builders[kind];
  if (!create) throw new RangeError(`不支持的曲线类型 ${kind}`);
  const frame = create();
  frames.set(kind, frame);
  return frame;
}

export function isOffsetChart(kind: ChartKind) {
  return ['xrd', 'raman', 'ftir', 'xps', 'uvvis', 'pl', 'tga', 'dsc'].includes(kind);
}

export function overlayFrame(kind: ChartKind, samples: readonly number[]): SeriesFrame {
  const source = seriesFrame(kind);
  const selected = [...new Set(samples)].sort((first, second) => first - second);
  if (kind === 'line' && selected.length) {
    const high = Math.max(...selected.flatMap(sample => source.points[sample].map(([, y]) => y)));
    const tickStep = high <= 23 ? 5 : 10;
    const top = Math.ceil((high + 2) / tickStep) * tickStep;
    return { ...source, yTicks: Array.from({ length: top / tickStep + 1 }, (_, index) => index * tickStep) };
  }
  if (!isOffsetChart(kind) || selected.length < 2) return source;
  const low = source.yTicks[0];
  const step = (source.yTicks.at(-1)! - low) * 1.2;
  const ranks = new Map(selected.map((sample, rank) => [sample, rank]));
  const stride = Math.ceil(selected.length / 4);
  const unit = source.yLabel.indexOf(' (');
  return {
    ...source,
    yLabel: unit < 0 ? `${source.yLabel} + 偏移` : `${source.yLabel.slice(0, unit)} + 偏移${source.yLabel.slice(unit)}`,
    yTicks: Array.from({ length: Math.ceil(selected.length / stride) + 1 }, (_, index) =>
      Number((low + Math.min(index * stride, selected.length) * step).toPrecision(12))),
    points: source.points.map((points, sample) => {
      const rank = ranks.get(sample);
      return rank === undefined ? points : points.map(([x, y]): Point => [x, y + rank * step]);
    }),
  };
}
