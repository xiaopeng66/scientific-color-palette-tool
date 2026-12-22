// @vitest-environment jsdom
import { act, createElement, createRef, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChartPreview, type ChartPreviewHandle } from '../src/ChartPreview';
import { insetPlot, projection } from '../src/chart-layout';
import { chartOptions, defaultChartSettings, isFieldChart, type ChartKind } from '../src/chart-settings';
import { overlayFrame } from '../src/scientific-series';
import { bindXY, parseXY, previewXY } from '../src/xy-data';
import { readRecipe } from '../src/studio-model';

const colors = ['#215A91', '#F6C462', '#016D52', '#532A90', '#5ACDF4', '#CC5522', '#AA3377', '#228833', '#4477AA', '#EE6677', '#AA4499', '#332288'];
const groups = colors.map((_, index) => ({ id: `group-${index + 1}`, name: `样品 ${index + 1}`, role: '等权组' }));
let root: Root;
let host: HTMLElement;
const ref = createRef<ChartPreviewHandle>();

function draw(chartKind: ChartKind, options: Partial<ComponentProps<typeof ChartPreview>> = {}) {
  act(() => root.render(createElement(ChartPreview, {
    ref, chartKind, colors, groups, visionMode: 'normal', centerValue: 0,
    paletteKind: isFieldChart(chartKind) ? 'diverging' : 'qualitative', ...options,
  })));
  const svg = ref.current!.getSvg();
  expect(svg).not.toMatch(/NaN|Infinity|undefined/);
  return new DOMParser().parseFromString(svg, 'image/svg+xml');
}

function axisBounds(axes: Element) {
  const frame = axes.querySelector(':scope > path[fill="none"]')!.getAttribute('d')!;
  const values = frame.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)!.map(Number);
  const [left, top] = values;
  return frame.includes('Z') ? { left, top, right: values[2], bottom: values[3] }
    : { left, top, bottom: values[2], right: values[3] };
}

describe('chart padding and honest axis mapping', () => {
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

  it.each(chartOptions.map(option => option.id))('keeps all %s boundary ticks inside the axis frame', kind => {
    for (const widthMm of [65, 85, 180]) {
      const settings = { ...defaultChartSettings, widthMm, pointSize: 8, lineWidth: 3, axisWidth: 1.5 };
      const doc = draw(kind, { settings });
      for (const axes of doc.querySelectorAll('[data-layer="axes"]')) {
        const bounds = axisBounds(axes);
        const ticks = [...axes.querySelectorAll(':scope > g > path')];
        expect(ticks.length).toBeGreaterThan(0);
        for (const tick of ticks) {
          const path = tick.getAttribute('d')!;
          const [, horizontal, vertical] = path.match(/^M([\d.]+),([\d.]+)/)!;
          if (path.includes('v')) {
            expect(Number(horizontal) - bounds.left).toBeGreaterThan(settings.axisWidth / 2);
            expect(bounds.right - Number(horizontal)).toBeGreaterThan(settings.axisWidth / 2);
          } else {
            expect(Number(vertical) - bounds.top).toBeGreaterThan(3);
            expect(bounds.bottom - Number(vertical)).toBeGreaterThan(3);
          }
        }
      }
    }
  });

  it.each(['xrd', 'raman', 'ftir', 'xps', 'uvvis', 'pl', 'cv', 'gcd', 'nyquist', 'cycling', 'tga', 'dsc', 'stress-strain'] as const)(
    'keeps every point of %s and its stroke clear of all four edges', kind => {
      const doc = draw(kind);
      const bounds = axisBounds(doc.querySelector('[data-layer="axes"]')!);
      const project = projection(insetPlot(bounds, defaultChartSettings), overlayFrame(kind, groups.map((_, index) => index)));
      const data = overlayFrame(kind, groups.map((_, index) => index));
      for (const points of data.points) for (const [horizontal, vertical] of points) {
        const clearance = Math.min(project.x(horizontal) - bounds.left, bounds.right - project.x(horizontal),
          project.y(vertical) - bounds.top, bounds.bottom - project.y(vertical));
        expect(clearance - defaultChartSettings.lineWidth / 2).toBeGreaterThan(3);
      }
      const before = data.points[0][0];
      const first = doc.querySelector('[data-group] path')!.getAttribute('d')!.match(/^M([\d.]+),([\d.]+)/)!;
      expect(Number(first[1])).toBeCloseTo(project.x(before[0]), 2);
      expect(Number(first[2])).toBeCloseTo(project.y(before[1]), 2);
    },
  );

  it.each(['bar', 'errorbar'] as const)('starts every %s bar at its zero tick above the horizontal axis', kind => {
    const doc = draw(kind);
    const axes = doc.querySelector('[data-layer="axes"]')!;
    const bounds = axisBounds(axes);
    const zero = [...axes.querySelectorAll(':scope > g')].find(tick => tick.querySelector('text:not([font-size])')?.textContent === '0')!;
    const zeroY = Number(zero.querySelector('path')!.getAttribute('d')!.match(/^M[\d.]+,([\d.]+)/)![1]);
    expect(bounds.bottom - zeroY).toBeGreaterThan(3);
    for (const rect of doc.querySelectorAll('[data-group] rect')) {
      expect(Number(rect.getAttribute('y')) + Number(rect.getAttribute('height'))).toBeCloseTo(zeroY, 10);
    }
  });

  it('retains decimal XY endpoints, gaps and zero values on their ticks with oversized symbols', () => {
    const table = parseXY('X,A,B\n0,0,1\n0.3,,0\n0.6,1,0');
    const { recipe, binding } = previewXY(readRecipe({}), table);
    const xy = bindXY(table, recipe, binding);
    const original = JSON.stringify(xy);
    const settings = { ...recipe.settings, widthMm: 65, pointSize: 8, marker: 'diamond' as const, axisWidth: 1.5 };
    const doc = draw('line', { xy, settings, colors: recipe.colors, groups: recipe.groups });
    const axes = doc.querySelector('[data-layer="axes"]')!;
    const bounds = axisBounds(axes);
    const line = doc.querySelector('[data-group] path')!.getAttribute('d')!;
    expect(line.match(/M/g)).toHaveLength(2);
    const [, horizontal, vertical] = line.match(/^M([\d.]+),([\d.]+)/)!;
    expect(Number(horizontal) - bounds.left).toBeGreaterThan(8);
    expect(bounds.bottom - Number(vertical)).toBeGreaterThan(8);
    const zero = [...axes.querySelectorAll(':scope > g')].find(tick => {
      const text = tick.querySelector('text:not([font-size])')?.textContent;
      return text && Number(text) === 0;
    })!;
    expect(Math.abs(Number(vertical) - Number(zero.querySelector('path')!.getAttribute('d')!.match(/^M[\d.]+,([\d.]+)/)![1]))).toBeLessThan(0.0050001);
    expect(JSON.stringify(xy)).toBe(original);
  });
});
