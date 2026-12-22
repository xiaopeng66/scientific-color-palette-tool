// @vitest-environment jsdom
import { act, createElement, createRef, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChartPreview, type ChartPreviewHandle } from '../src/ChartPreview';
import { defaultChartSettings, type ChartKind } from '../src/chart-settings';
import { overlayFrame, seriesFrame } from '../src/scientific-series';
import { readRecipe } from '../src/studio-model';
import { bindXY, parseXY, previewXY } from '../src/xy-data';

const spectra = ['xrd', 'raman', 'ftir', 'xps', 'uvvis', 'pl', 'tga', 'dsc'] as const;
const samples = Array.from({ length: 12 }, (_, index) => index);
const colors = ['#215A91', '#F6C462', '#016D52', '#532A90', '#5ACDF4', '#CC5522', '#AA3377', '#228833', '#4477AA', '#EE6677', '#AA4499', '#332288'];
const groups = colors.map((_, index) => ({ id: `group-${index + 1}`, name: `样品 ${index + 1}`, role: '等权组' }));

describe('same-axes demo curve spacing', () => {
  it('keeps twelve line trajectories separated along every segment', () => {
    const frame = seriesFrame('line');
    for (const [index, points] of frame.points.entries()) {
      if (!index) continue;
      points.forEach(([x, y], point) => {
        expect(x).toBe(frame.points[index - 1][point][0]);
        expect(y - frame.points[index - 1][point][1]).toBeGreaterThan(2);
      });
    }
    expect(frame.yLabel).not.toContain('偏移');
  });

  it('fits the line axes to the selected trajectories with room above every endpoint', () => {
    for (const selected of [[0, 1], [0, 1, 2, 3, 4, 5, 6], samples, [2, 7, 11]]) {
      const frame = overlayFrame('line', selected);
      const high = Math.max(...selected.flatMap(sample => frame.points[sample].map(([, y]) => y)));
      expect(frame.yTicks[0]).toBe(0);
      expect(frame.yTicks.at(-1)! - high).toBeGreaterThanOrEqual(2);
      expect(high / frame.yTicks.at(-1)!).toBeGreaterThan(0.65);
      expect(overlayFrame('line', [...selected].reverse())).toEqual(frame);
    }
  });

  it.each(spectra)('keeps %s peak envelopes apart while preserving each curve shape', kind => {
    const source = seriesFrame(kind);
    const before = JSON.stringify(source);
    for (const count of [2, 5, 7, 12]) {
      const selected = samples.slice(0, count);
      const frame = overlayFrame(kind, selected);
      expect(frame.yLabel).toContain('偏移');
      expect(frame.xTicks).toEqual(source.xTicks);
      const span = source.yTicks.at(-1)! - source.yTicks[0];
      for (const sample of selected) {
        const offset = frame.points[sample][0][1] - source.points[sample][0][1];
        frame.points[sample].forEach(([x, y], point) => {
          expect(x).toBe(source.points[sample][point][0]);
          expect(y - source.points[sample][point][1]).toBeCloseTo(offset, 10);
          expect(y).toBeGreaterThanOrEqual(frame.yTicks[0]);
          expect(y).toBeLessThanOrEqual(frame.yTicks.at(-1)!);
        });
        if (sample) {
          const previousHigh = Math.max(...frame.points[sample - 1].map(([, y]) => y));
          const currentLow = Math.min(...frame.points[sample].map(([, y]) => y));
          expect(currentLow - previousHigh).toBeGreaterThan(span * 0.19);
        }
      }
      const reversed = overlayFrame(kind, [...selected].reverse());
      expect(reversed).toEqual(frame);
    }
    expect(JSON.stringify(source)).toBe(before);
  });

  it('fits sparse sample identities without leaving empty slots or changing their order', () => {
    const first = overlayFrame('xrd', [1, 5, 11]);
    const reversed = overlayFrame('xrd', [11, 1, 5]);
    expect(reversed).toEqual(first);
    const heights = [1, 5, 11].map(sample => first.points[sample][0][1]);
    expect(heights[1] - heights[0]).toBeGreaterThan(100);
    expect(heights[2] - heights[1]).toBeGreaterThan(100);
    expect(first.yTicks.at(-1)).toBeLessThan(400);
  });
});

let root: Root;
let host: HTMLElement;
const ref = createRef<ChartPreviewHandle>();

function draw(chartKind: ChartKind, count: number, options: Partial<ComponentProps<typeof ChartPreview>> = {}) {
  act(() => root.render(createElement(ChartPreview, {
    ref, chartKind, colors: colors.slice(0, count), groups: groups.slice(0, count), visionMode: 'normal',
    paletteKind: 'qualitative', centerValue: 0, ...options,
  })));
  return ref.current!.getSvg();
}

describe('overlay preview and export', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it.each(['line', ...spectra, 'cv', 'gcd', 'nyquist', 'cycling', 'stress-strain'] as const)(
    'keeps twelve %s curves visible on one axes without focus or layout controls', kind => {
      const original = draw(kind, 12);
      expect(host.querySelectorAll('svg')).toHaveLength(1);
      expect(host.querySelectorAll('[data-layer="axes"]')).toHaveLength(1);
      expect(host.querySelectorAll('[data-group]')).toHaveLength(12);
      expect(host.querySelector('button, select, .chart-facets, .chart-inspection')).toBeNull();
      expect(host.querySelector<HTMLElement>('.chart-preview')!.hidden).toBe(false);
      const curve = host.querySelector('[data-group] path')!;
      const legend = host.querySelector('[data-layer="legend"] text')!;
      act(() => {
        curve.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
        legend.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(ref.current!.getSvg()).toBe(original);
      for (const group of host.querySelectorAll('[data-group]')) {
        expect(getComputedStyle(group).opacity).not.toBe('0.16');
      }
      expect(original).not.toMatch(/NaN|Infinity|undefined/);
    },
  );

  it.each(spectra)('labels %s offsets and keeps identity through reorder and vision simulation', kind => {
    const original = new DOMParser().parseFromString(draw(kind, 7), 'image/svg+xml');
    expect(original.documentElement.textContent).toContain('纵轴含偏移');
    const reordered = new DOMParser().parseFromString(draw(kind, 7, {
      groups: groups.slice(0, 7).reverse(), colors: colors.slice(0, 7).reverse(), visionMode: 'grayscale',
    }), 'image/svg+xml');
    for (const group of groups.slice(0, 7)) {
      const selector = `[data-group="${group.id}"] path`;
      expect(reordered.querySelector(selector)!.getAttribute('d')).toBe(original.querySelector(selector)!.getAttribute('d'));
    }
  });

  it('allocates more plot height to dense overlays and keeps them inside narrow paper', () => {
    const height = (text: string) => Number(new DOMParser().parseFromString(text, 'image/svg+xml').documentElement.getAttribute('viewBox')!.split(' ')[3]);
    const settings = { ...defaultChartSettings, widthMm: 65, legend: 'none' as const };
    expect(height(draw('xrd', 12, { settings }))).toBeGreaterThan(height(draw('xrd', 5, { settings })) + 80);
    expect(height(draw('line', 12, { settings }))).toBeGreaterThan(height(draw('line', 5, { settings })) + 30);
  });

  it('keeps measured XY coordinates, missing runs and counts on the original shared axes', () => {
    const text = ['X,' + groups.slice(0, 7).map(group => group.name).join(','),
      '0,1,2,3,4,5,6,7', '1,2,3,4,5,6,7,8', '2,,4,5,6,7,8,9', '3,4,5,6,7,8,9,10'].join('\n');
    const table = parseXY(text);
    const { recipe, binding } = previewXY(readRecipe({}), table);
    const xy = bindXY(table, recipe, binding, { xTitle: '时间', xUnit: 'h', yTitle: '响应', yUnit: 'a.u.' });
    const original = JSON.stringify(xy);
    const svg = draw('line', 7, { groups: recipe.groups, colors: recipe.colors, xy, showXYCounts: true });
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(doc.querySelectorAll('[data-layer="axes"]')).toHaveLength(1);
    expect(doc.querySelector('[data-group] path')!.getAttribute('d')!.match(/M/g)).toHaveLength(2);
    expect(doc.documentElement.textContent).toContain('n = 3');
    expect(doc.documentElement.textContent).not.toContain('偏移');
    expect(JSON.stringify(xy)).toBe(original);
  });
});
