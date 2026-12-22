import { describe, expect, it } from 'vitest';
import { getBarPreviewData, getLinePreviewSeries, getScatterPreviewSeries } from '../src/preview-data';

describe('chart preview samples match the selected palette size', () => {
  it('shows the selected number of uniquely named line series with distinct samples', () => {
    const series = getLinePreviewSeries(7);

    expect(series).toHaveLength(7);
    expect(new Set(series.map(({ name }) => name)).size).toBe(7);
    expect(new Set(series.map(({ values }) => values.join(','))).size).toBe(7);
    expect(getLinePreviewSeries(2).map(({ name }) => name)).toEqual(['对照组', '条件 A']);
  });

  it('shows one uniquely identified scatter series per selected color', () => {
    const series = getScatterPreviewSeries(6);

    expect(series).toHaveLength(6);
    expect(new Set(series.map(({ name }) => name)).size).toBe(6);
    expect(new Set(series.map(({ values }) => values.map((point) => point.join(',')).join(';'))).size).toBe(6);
  });

  it('shows one bar per selected color', () => {
    expect(getBarPreviewData(3)).toEqual({
      categories: ['组 A', '组 B', '组 C'],
      values: [18, 27, 21],
    });
    expect(getBarPreviewData(12).values).toHaveLength(12);
  });

  it('rejects counts outside the supported chart preview range', () => {
    expect(() => getLinePreviewSeries(1)).toThrow(RangeError);
    expect(() => getScatterPreviewSeries(13)).toThrow(RangeError);
    expect(() => getBarPreviewData(2.5)).toThrow(RangeError);
  });
});
