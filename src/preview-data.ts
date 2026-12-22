export type PreviewSeries = {
  name: string;
  values: number[];
};

const baseLineSeries: readonly PreviewSeries[] = [
  { name: '对照组', values: [12, 15, 14, 19, 22, 25] },
  { name: '条件 A', values: [9, 12, 16, 18, 24, 28] },
  { name: '条件 B', values: [7, 11, 13, 20, 25, 31] },
  { name: '条件 C', values: [5, 8, 12, 16, 21, 26] },
];

const scatterSeries: readonly (readonly [number, number][])[] = [
  [[1.1, 1.8], [1.6, 2.6], [2.3, 2.2], [2.8, 3.3], [3.2, 3.0]],
  [[1.3, 1.1], [1.9, 1.7], [2.2, 2.8], [3.0, 2.5], [3.5, 3.6]],
  [[0.8, 2.1], [1.7, 1.5], [2.5, 3.2], [3.1, 2.0], [3.8, 2.8]],
  [[1.0, 0.9], [2.0, 1.3], [2.7, 1.9], [3.4, 2.6], [4.0, 3.2]],
];

const barValues = [18, 27, 21, 33, 24, 29, 16, 35, 22, 26, 31, 19];

function validateCount(count: number): void {
  if (!Number.isInteger(count) || count < 2 || count > 12) {
    throw new RangeError('预览颜色数量应为 2 到 12。');
  }
}

export function getLinePreviewSeries(count: number): PreviewSeries[] {
  validateCount(count);
  return Array.from({ length: count }, (_, index) => {
    const base = baseLineSeries[index % baseLineSeries.length];
    if (index < baseLineSeries.length) return { name: base.name, values: [...base.values] };

    const offset = (Math.floor(index / baseLineSeries.length) + 1) * (index % 2 === 0 ? 2 : -2);
    return {
      name: `条件 ${String.fromCharCode(64 + index)}`,
      values: base.values.map((value, pointIndex) => Math.max(1, value + offset + (pointIndex % 3 - 1) * 1.5)),
    };
  });
}

export function getScatterPreviewSeries(count: number): { name: string; values: [number, number][] }[] {
  validateCount(count);
  return Array.from({ length: count }, (_, index) => {
    const base = scatterSeries[index % scatterSeries.length];
    const offset = Math.floor(index / scatterSeries.length);
    return {
      name: `条件 ${String.fromCharCode(65 + index)}`,
      values: base.map(([x, y]) => [x + offset * 0.07, y + offset * 0.11]),
    };
  });
}

export function getBarPreviewData(count: number): { categories: string[]; values: number[] } {
  validateCount(count);
  return {
    categories: Array.from({ length: count }, (_, index) => `组 ${String.fromCharCode(65 + index)}`),
    values: barValues.slice(0, count),
  };
}

export type Point = [number, number];
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Quartiles use linear interpolation, as in R's default quantile(type=7). */
export function summarizeSample(values: number[]) {
  if (values.length < 2 || !values.every(Number.isFinite)) throw new RangeError('至少需要两个有效样本。');
  const sorted = [...values].sort((a, b) => a - b);
  const quantile = (fraction: number) => {
    const index = fraction * (sorted.length - 1);
    const lower = Math.floor(index);
    return sorted[lower] + (sorted[Math.ceil(index)] - sorted[lower]) * (index - lower);
  };
  const average = mean(sorted);
  const sd = Math.sqrt(sorted.reduce((sum, value) => sum + (value - average) ** 2, 0) / (sorted.length - 1));
  const q1 = quantile(0.25);
  const q3 = quantile(0.75);
  const fence = (q3 - q1) * 1.5;
  const outside = (value: number) => value < q1 - fence || value > q3 + fence;
  const inliers = sorted.filter(value => !outside(value));
  return {
    n: sorted.length, mean: average, sd, sem: sd / Math.sqrt(sorted.length), q1, median: quantile(0.5), q3,
    low: inliers[0], high: inliers[inliers.length - 1], outliers: sorted.filter(outside),
  };
}

export function kernelDensity(values: number[], sd: number, count = 45): Point[] {
  const bandwidth = Math.max(1e-6, 1.06 * sd * values.length ** -0.2);
  const min = Math.min(...values) - 2 * bandwidth;
  const max = Math.max(...values) + 2 * bandwidth;
  return Array.from({ length: count }, (_, i) => {
    const x = min + (max - min) * i / (count - 1);
    const sum = values.reduce((density, value) => density + Math.exp(-0.5 * ((x - value) / bandwidth) ** 2), 0);
    return [x, sum / (values.length * bandwidth * Math.sqrt(2 * Math.PI))];
  });
}

// Build the fixed experiment once. Neither palette edits nor group reordering resample it.
export const samples = barValues.map((target, group) => {
  const observations = Array.from({ length: 18 }, (_, i) => {
    const x = Math.sin(1.31 * i + group) + Math.cos(0.72 * i + group / 2) * 0.55;
    const tail = group % 3 === 1 && i === 17 ? 3.8 : 0;
    return (x + tail) * (2.6 + group % 3 * 0.5);
  });
  const offset = target - mean(observations);
  const values = observations.map(v => v + offset);
  const summary = summarizeSample(values);
  return { values, summary, density: kernelDensity(values, summary.sd) };
});

export function pearson(a: number[], b: number[]) {
  if (a.length !== b.length || a.length < 2) throw new RangeError('两列样本须成对且包含至少两组观测。');
  const am = mean(a);
  const bm = mean(b);
  let x2 = 0;
  let y2 = 0;
  let xy = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] - am;
    const y = b[i] - bm;
    x2 += x ** 2;
    y2 += y ** 2;
    xy += x * y;
  }
  if (!x2 || !y2) throw new RangeError('常量序列的相关系数无定义。');
  return Math.max(-1, Math.min(1, xy / Math.sqrt(x2 * y2)));
}

const variables = samples.slice(0, 6).map(item => item.values);
export const correlationMatrix = variables.map(a => variables.map(b => pearson(a, b)));

export function modelPoints(group: number, residual: boolean): Point[] {
  return Array.from({ length: 13 }, (_, index) => {
    const measured = 7 + index * 7 + 2.2 * Math.sin(2 * group + index);
    const predicted = measured + 5 * Math.sin(2.3 * index + group) + 1.7 * Math.cos(index * 0.5 + group) + group / 2 - 2.75;
    return [measured, residual ? predicted - measured : predicted];
  });
}
