// @vitest-environment jsdom
import { act, createElement, createRef, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChartPreview, type ChartPreviewHandle } from '../src/ChartPreview';
import { ChartSettingsPanel } from '../src/ChartSettingsPanel';
import { MappingPanel } from '../src/MappingPanel';
import { readRecipe } from '../src/studio-model';
import { chartOptions, defaultChartSettings, isFieldChart, parseChartSettings, type ChartKind } from '../src/chart-settings';
import { getReadableTextColor, simulateColor } from '../src/accessibility';
import { correlationMatrix, kernelDensity, modelPoints, pearson, samples, summarizeSample } from '../src/preview-data';
import { contourSegments, sampleField } from '../src/scientific-fields';
import { seriesFrame } from '../src/scientific-series';
import { defaultScale, pointLabel, pointValues, scaleBin, scaleFraction, scalePosition, scaleSampleIndex, scaleTicks, scaleValue, wrapPhase } from '../src/scale';

describe('scientific example calculations', () => {
  it('computes sample SD, SEM, Tukey whiskers and interpolated quartiles from independent values', () => {
    const example = [4, 3, 6, 2, 5, 80];
    expect(summarizeSample(example)).toMatchObject({ n: 6, q1: 3.25, median: 4.5, q3: 5.75, low: 2, high: 6, outliers: [80] });
    expect(summarizeSample([1, 2, 3])).toMatchObject({ mean: 2, sd: 1, sem: 1 / Math.sqrt(3) });
    expect(() => summarizeSample([3])).toThrow();
    expect(() => summarizeSample([2, NaN])).toThrow();
    expect(example[0]).toBe(4);
    for (const { values, summary } of samples) {
      const density = kernelDensity(values, summary.sd, 250);
      const area = density.slice(1).reduce((sum, [x, y], i) => sum + (x - density[i][0]) * (y + density[i][1]) / 2, 0);
      expect(area).toBeGreaterThan(0.98);
      expect(area).toBeLessThanOrEqual(1);
    }
  });

  it('uses signed correlations, matched model residuals, and real contour intersections', () => {
    expect(pearson([2, 4, 6], [-1, -2, -3])).toBeCloseTo(-1);
    expect(() => pearson([3, 3], [1, 2])).toThrow();
    expect(correlationMatrix.some(row => row.some(v => v < -0.5))).toBe(true);
    correlationMatrix.forEach((row, j) => row.forEach((v, i) => expect(v).toBeCloseTo(i === j ? 1 : correlationMatrix[i][j])));
    const paired = modelPoints(3, false);
    modelPoints(3, true).forEach(([x, y], i) => expect(paired[i][1] - x).toBeCloseTo(y));
    expect(contourSegments([[0, 1], [0, 1]], 0.25)).toEqual([[[0.75, 0.5], [0.75, 1.5]]]);
    expect(contourSegments([[0.95, 0.05], [0.95, 0.05]], 0.5, true)).toEqual([]);
  });

  it('samples a round hole across both physical axes of the stress field', () => {
    const grid = sampleField('stress', false);
    const rows = grid.length, columns = grid[0].length;
    const dx = 10 / columns, dy = 6 / rows;
    const horizontal = grid[Math.floor(rows / 2)].filter(v => v === null).length * dx;
    const vertical = grid.filter(row => row[Math.floor(columns / 2)] === null).length * dy;
    expect(horizontal).toBeCloseTo(vertical, 10);
    expect(Math.abs(horizontal - 2 * .16 * 6)).toBeLessThan(dx);
  });

  it('measures polar angles in physical units across all quadrants and the 360° seam', () => {
    const grid = sampleField('stress', true);
    // The 60 × 36 cells are square. These centres are 8.5 cells from both axes.
    for (const [row, column, angle] of [[9, 38, 45], [9, 21, 135], [26, 21, 225], [26, 38, 315]]) {
      expect(grid[row][column]! * 360).toBeCloseTo(angle, 10);
    }
    const seam = grid.slice(17, 19).map(row => row.slice(-2));
    const angle = Math.atan(0.5 / 29.5) * 180 / Math.PI;
    expect(seam[0][1]! * 360).toBeCloseTo(angle, 10);
    expect(seam[1][1]! * 360).toBeCloseTo(360 - angle, 10);
    expect(contourSegments(seam, 0.5, true)).toEqual([]);
  });

  it('keeps all twelve series inside their axes and respects spectral conventions', () => {
    for (const { id } of chartOptions) {
      if (isFieldChart(id) || ['bar', 'errorbar', 'boxplot', 'violin', 'multipanel'].includes(id)) continue;
      const data = seriesFrame(id);
      const inside = (ticks: number[], val: number) => val >= Math.min(...ticks) - 1e-10 && val <= Math.max(...ticks) + 1e-10;
      expect(data.points.flat().every(([x, y]) => inside(data.xTicks, x) && inside(data.yTicks, y)), id).toBe(true);
      if (id === 'xps' || id === 'ftir') expect(data.xTicks[0]).toBeGreaterThan(data.xTicks.at(-1)!);
    }
  });

  it('rejects malformed imported typography and preserves valid paper dimensions', () => {
    expect(parseChartSettings({ background: 'url(test)', widthMm: Infinity, fontFamily: 'Arial, injected', marker: [] })).toEqual(defaultChartSettings);
    expect(parseChartSettings({ widthMm: 123, legend: 'none', lineWidth: -4 })).toMatchObject({ widthMm: 123, legend: 'none', lineWidth: 0.3 });
    expect(parseChartSettings({ lineStyle: 'dotted', texture: true })).toMatchObject({
      lineStyle: 'dotted', texture: true, colorbarPosition: 'bottom', barFill: 'solid',
    });
    expect(parseChartSettings({ lineStyle: 'arbitrary', barFill: false, colorbarPosition: 'left' })).toEqual(defaultChartSettings);
  });
});

const colors = ['#215A91', '#F6C462', '#016D52', '#532A90', '#5ACDF4'];
const groups = colors.map((_, i) => ({ id: `group-0${i + 1}`, name: i === 0 ? 'A & B <2' : `组 ${i}`, role: '等权组' }));
let root: Root;
let host: HTMLElement;
const ref = createRef<ChartPreviewHandle>();

function draw(chartKind: ChartKind, options: Partial<ComponentProps<typeof ChartPreview>> = {}) {
  act(() => root.render(createElement(ChartPreview, {
    ref, chartKind, colors, groups, visionMode: 'normal', paletteKind: isFieldChart(chartKind) ? 'diverging' : 'qualitative',
    centerValue: 0, ...options,
  })));
  const text = ref.current!.getSvg();
  expect(text).not.toMatch(/NaN|Infinity|undefined/);
  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
  expect(parsed.querySelector('parsererror')).toBeNull();
  expect(parsed.documentElement.localName).toBe('svg');
  return parsed;
}

describe('scientific figure proof and SVG round trip', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it('accepts a fractional paper width and uses the same dimension in the SVG', () => {
    let settings = { ...defaultChartSettings };
    act(() => root.render(createElement(ChartSettingsPanel, {
      chartKind: 'line', settings, onChange: next => { settings = next; },
    })));
    const input = host.querySelector<HTMLInputElement>('[aria-label="自定义图宽 (mm)"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '85.5');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(input.validity.valid).toBe(true);
    expect(settings.widthMm).toBe(85.5);
    expect(draw('line', { settings }).documentElement.getAttribute('width')).toBe('85.5mm');
  });

  it.each(['heatmap', 'bar'] as const)('keeps %s fill references reproducible across mounts without changing the page', kind => {
    const options = { settings: { ...defaultChartSettings, texture: true } };
    const first = draw(kind, options);
    const serialized = ref.current!.getSvg();
    const pageId = host.querySelector('defs [id]')!.id;
    const fills = first.querySelectorAll('[fill^="url(#"]');
    expect(fills.length).toBeGreaterThan(0);
    for (const fill of fills) expect(first.getElementById(fill.getAttribute('fill')!.slice(5, -1))).not.toBeNull();
    act(() => root.render(null));
    draw(kind, options);
    expect(host.querySelector('defs [id]')!.id).not.toBe(pageId);
    expect(ref.current!.getSvg()).toBe(serialized);
    const currentId = host.querySelector('defs [id]')!.id;
    expect(first.getElementById(currentId)).toBeNull();
    if (kind === 'bar') {
      const labeled = draw(kind, { ...options, groups: groups.map(group => ({ ...group, name: currentId })) });
      expect(labeled.querySelector('desc')!.textContent).toContain(currentId);
    }
  });

  it('renders every figure as standalone, labelled vector artwork using exactly the previewed geometry', () => {
    for (const { id } of chartOptions) {
      const parsed = draw(id);
      expect(parsed.querySelector('title')?.textContent).toContain('演示数据');
      expect(parsed.querySelector('image')).toBeNull();
      const geometry = (node: ParentNode) => Array.from(node.querySelectorAll('path'), p => [p.getAttribute('d'), p.getAttribute('stroke')]);
      expect(geometry(parsed)).toEqual(geometry(host));
      if (id === 'prediction' || id === 'nyquist') {
        const axes = parsed.querySelector('[data-layer="axes"] > path[fill="none"]')!;
        const [left, top, bottom, right] = axes.getAttribute('d')!.slice(1).split(/[VH,]/).map(Number);
        expect((right - left) / (bottom - top)).toBeCloseTo(id === 'prediction' ? 1 : 2);
      }
      if (isFieldChart(id)) expect(parsed.querySelector('linearGradient')).not.toBeNull();
      else expect(parsed.querySelector('desc')!.textContent).toContain('A & B <2');
    }
  });

  it('retains curve and colour identity on reorder, simulates the paper and curves, and updates physical size', () => {
    const first = draw('line');
    const data = (doc: Document) => doc.querySelector('[data-group="group-01"] path')!;
    const changed = draw('line', { colors: [...colors].reverse(), groups: [...groups].reverse(), visionMode: 'grayscale',
      settings: { ...defaultChartSettings, widthMm: 85, background: '#161C28' } });
    expect(data(first).getAttribute('d')).toBe(data(changed).getAttribute('d'));
    expect(data(changed).getAttribute('stroke')).toBe(simulateColor(colors[0], 'grayscale'));
    expect(changed.documentElement.getAttribute('fill')).toBe(getReadableTextColor('#161C28'));
    const panel = draw('multipanel', { settings: { ...defaultChartSettings, widthMm: 180, texture: true, error: 'sem' } });
    expect(panel.documentElement.getAttribute('width')).toBe('180mm');
    expect(panel.querySelectorAll('pattern')).toHaveLength(colors.length);
    expect(panel.querySelector('title')?.textContent).toContain('均值 ± SEM，n = 18');
    expect(panel.querySelectorAll('[data-group="group-01"]')).toHaveLength(2);
  });

  it('keeps curves and marker shapes attached to distinct IDs that compare equally in natural order', () => {
    const ids = ['group-1', 'group-01', 'sample2', 'sample02'];
    const r = readRecipe({ colors: colors.slice(0, 4), groups: ids.map((id, i) => ({ id, name: `试样 ${i}` })) });
    const signature = (doc: Document) => ids.map(id => doc.querySelector(`[data-group="${id}"]`)!.innerHTML);
    const before = draw('line', { groups: r.groups, colors: r.colors });
    const after = draw('line', { groups: [...r.groups].reverse(), colors: [...r.colors].reverse() });
    expect(signature(after)).toEqual(signature(before));
  });

  it('colours physical bin edges and their adjacent representable values without a tolerance', () => {
    const scale = { ...defaultScale('sequential'), min: .2, max: .5, continuous: false };
    const bin = scaleBin(3, 'sequential', scale);
    expect([.2, .29999999999999993, .3, .30000000000000004, .4, .5].map(bin)).toEqual([0, 0, 1, 1, 2, 2]);
    const doc = draw('contour', { paletteKind: 'sequential', scale, colors: colors.slice(0, 3) });
    const lines = [...doc.querySelectorAll('[data-panel="contour"] > path')];
    expect(lines.find(p => p.textContent === '0.3')?.getAttribute('stroke')).toBe(colors[1]);
    expect(lines.find(p => p.textContent === '0.4')?.getAttribute('stroke')).toBe(colors[2]);
    const phase = scaleBin(4, 'cyclic', { ...defaultScale('cyclic'), continuous: false });
    expect([0, 90, 180, 270, 359.99999999999994, 360].map(phase)).toEqual([0, 1, 2, 3, 3, 0]);
  });

  it('keeps decimal boundaries on their upper bin across zero and through the SVG contour layer', () => {
    const scale = { ...defaultScale('sequential'), min: -.3, max: .1, continuous: false };
    const bin = scaleBin(4, 'sequential', scale);
    expect([-.20000000000000004, -.2, -.10000000000000002, -.1, -Number.MIN_VALUE, 0].map(bin)).toEqual([0, 1, 1, 2, 2, 3]);
    expect(pointValues(4, 'sequential', scale)).toEqual([-.25, -.15, -.05, .05]);
    expect(scaleTicks('sequential', scale)).toEqual([-.3, -.2, -.1, 0, .1]);
    const doc = draw('contour', { paletteKind: 'sequential', scale, colors: colors.slice(0, 4) });
    const lines = [...doc.querySelectorAll('[data-panel="contour"] > path')];
    for (const [i, edge] of ['-0.2', '-0.1', '0'].entries()) {
      expect(lines.find(p => p.textContent === edge)?.getAttribute('stroke')).toBe(colors[i + 1]);
    }
    const fifths = scaleBin(5, 'sequential', { ...scale, min: 0 });
    expect([.019999999999999997, .02, .04, .06, .08].map(fifths)).toEqual([0, 1, 2, 3, 4]);
  });

  it('keeps repeating fractions, extreme values and noncentral diverging ticks on their exact decimal scale', () => {
    const scale = { ...defaultScale('diverging'), min: 0, center: 31.4165, max: 100 };
    expect(pointLabel(2, 5, 'diverging', scale)).toBe('31.4165');
    expect(pointValues(5, 'diverging', scale)).toEqual([0, 15.70825, 31.4165, 65.70825, 100]);
    const doc = draw('stress', { scale });
    expect(doc.querySelector('[data-value="31.4165"] text')?.textContent).toBe('31.4165');
    const fraction = (max: number, i: number, count: number) => scaleFraction(i, count, 'sequential', { ...scale, max });
    expect(fraction(.1, 3, 7)).toBe(.04285714285714286);
    expect(fraction(1.7e308, 2, 3)).toBe(1.1333333333333333e308);
    expect(fraction(5e-324, 1, 3)).toBe(0);
    expect(fraction(5e-324, 2, 3)).toBe(Number.MIN_VALUE);
  });

  it('wraps numeric phases on the entered half-open interval and selects equal-width lookup cells', () => {
    const phase = defaultScale('cyclic');
    expect([-90, 0, 360, 450, -720].map(t => wrapPhase(t, phase))).toEqual([270, 0, 0, 90, 0]);
    const decimal = { ...phase, min: -.3, max: .1 };
    expect([.2, -.6, .1, -.3, -.1, 1e300].map(t => wrapPhase(t, decimal))).toEqual([-.2, -.2, -.3, -.3, -.1, 0]);
    expect([-1, 0, 1 / 512, 1 / 257, .5, 1, 2].map(t => scaleSampleIndex(t))).toEqual([0, 0, 0, 1, 128, 256, 256]);
  });

  it('validates group names after removing XML-invalid characters and preserves supplementary characters', () => {
    const update = vi.fn();
    const studio = { r: readRecipe({ count: 2 }), update } as unknown as ComponentProps<typeof MappingPanel>['studio'];
    act(() => root.render(createElement(MappingPanel, { studio, close: vi.fn() })));
    const inputs = host.querySelectorAll('input');
    const edit = (i: number, text: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(inputs[i], text);
      inputs[i].dispatchEvent(new Event('input', { bubbles: true }));
    });
    edit(0, '样品\uffff');
    edit(1, '样品');
    expect(host.querySelector('button')!.disabled).toBe(true);
    edit(1, '光谱🔬');
    act(() => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    const confirmed = update.mock.calls[0][0].groups;
    expect(draw('line', { groups: confirmed, colors: colors.slice(0, 2) }).querySelector('desc')!.textContent).toBe('样品，光谱🔬');
  });

  it('centres asymmetric ranges, uses logarithmic ticks, and shows discrete swatches in the correct order', () => {
    const x = (doc: Document, tick: number) => Number(doc.querySelector(`[data-value="${tick}"] path`)!.getAttribute('d')!.split(',')[0].slice(1));
    const asym = draw('heatmap', { scale: { ...defaultScale('diverging'), min: -5, center: 0, max: 12, ticks: [-5, 0, 12] } });
    expect(x(asym, 0)).toBeCloseTo((x(asym, -5) + x(asym, 12)) / 2);
    const log = draw('temperature', { paletteKind: 'sequential', scale: {
      ...defaultScale('sequential'), min: 1, max: 100, ticks: [1, 10, 100], scale: 'log', continuous: false,
    } });
    expect(x(log, 10)).toBeCloseTo((x(log, 1) + x(log, 100)) / 2);
    expect([...log.querySelectorAll('[data-layer="colorbar"] g rect')].map(rect => rect.getAttribute('fill'))).toEqual(colors);
    expect(draw('correlation').querySelector('desc')!.textContent).toContain('-1 至 1');
  });

  it.each([false, true])('preserves the extreme sample on the short side of a diverging range (continuous=%s)', continuous => {
    const stops = ['#1010AA', '#EEEEEE', '#AA1010'];
    for (const [min, max, index] of [[-1e16, 1, 2], [-1, 1e16, 0]]) {
      const scale = { ...defaultScale('diverging'), min, max, continuous };
      const doc = draw('heatmap', { colors: stops, groups: groups.slice(0, 3), scale });
      // Only the extreme sample lies on this side of the centre. Check the cells, not the legend.
      const extreme = doc.querySelector(`[data-panel="heatmap"] > g:first-child path[fill="${stops[index]}"]`);
      expect(extreme?.getAttribute('d')?.match(/M/g)).toHaveLength(1);
    }
  });

  it('renders narrow log colour maps with strictly increasing in-range ticks and finite inverse mapping', () => {
    const min = 1e12;
    const settings = { ...defaultScale('sequential'), continuous: false, scale: 'log' as const };
    const scale = { ...settings, min, max: min + 0.0002 };
    expect(scaleTicks('sequential', scale)).toEqual([min, min + .0001, scale.max]);
    expect(scalePosition(min + .0001, 'sequential', scale)).toBeCloseTo(.5, 12);
    for (const [start, end] of [[min, min + .0002], [min, min + .0004], [min, min + .001], [1e-300, 1e300]]) {
      const s = { ...settings, min: start, max: end };
      const ticks = scaleTicks('sequential', s);
      expect(ticks[0]).toBe(start);
      expect(ticks.at(-1)).toBe(end);
      expect(ticks.every((v, i) => !i || v > ticks[i - 1])).toBe(true);
      for (const tick of ticks) {
        const t = scalePosition(tick, 'sequential', s);
        expect(scaleValue(t, 'sequential', s) / tick).toBeCloseTo(1, 10);
      }
      const doc = draw('heatmap', { paletteKind: 'sequential', scale: s });
      expect([...doc.querySelectorAll('[data-value]')].map(g => Number(g.getAttribute('data-value')))).toEqual(ticks);
      for (const path of doc.querySelectorAll('[data-panel="heatmap"] > g:first-child path')) {
        expect(colors).toContain(path.getAttribute('fill'));
      }
    }
  });

  it('keeps symmetric upper bounds near 1e308 and validates decimal ticks before submitting', () => {
    document.body.append(host);
    const update = vi.fn();
    const panel = (kind: 'sequential' | 'diverging') => {
      const scale = kind === 'diverging' ? { ...defaultScale(kind), min: 9e307, center: 1e308, max: 1.1e308 } : defaultScale(kind);
      const studio = { r: readRecipe({ kind, scale }), update } as unknown as ComponentProps<typeof MappingPanel>['studio'];
      act(() => root.render(createElement(MappingPanel, { key: kind, studio, close: vi.fn() })));
    };
    panel('diverging');
    act(() => host.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
    act(() => host.querySelector('button')!.click());
    expect(update.mock.calls[0][0].scale.min / 1e308).toBeCloseTo(.9, 12);
    panel('sequential');
    const ticks = host.querySelector<HTMLInputElement>('[placeholder]')!;
    const edit = (text: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(ticks, text);
      ticks.dispatchEvent(new Event('input', { bubbles: true }));
    });
    for (const value of ['0x10', '1e-500']) {
      edit(value);
      expect(host.querySelector('button')!.disabled).toBe(true);
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('十进制');
    }
    edit('0，1e−1, +1.0e1');
    act(() => host.querySelector('button')!.click());
    expect(update.mock.calls[1][0].scale.ticks).toEqual([0, .1, 10]);
  });

  it('distinguishes close colourbar labels and contour levels in the downloaded SVG', () => {
    const scale = { ...defaultScale('sequential'), min: 1000, max: 1000.04 };
    const doc = draw('contour', { paletteKind: 'sequential', scale });
    const labels = Array.from(doc.querySelectorAll('[data-value] text'), node => node.textContent);
    expect(labels).toEqual(['1000', '1000.01', '1000.02', '1000.03', '1000.04']);
    const titles = Array.from(doc.querySelectorAll('[data-panel="contour"] > path title'), node => node.textContent);
    expect(new Set(titles).size).toBe(11);
    const custom = draw('heatmap', { paletteKind: 'sequential', scale: { ...scale, ticks: [1000.02] } });
    expect(custom.querySelector('[data-value] text')?.textContent).toBe('1000.02');
  });

  it('draws only representable interior contours with matching geometry on ultra-narrow domains', () => {
    const scale = defaultScale('sequential');
    const drawContour = (min: number, max: number) => draw('contour', { paletteKind: 'sequential', scale: { ...scale, min, max } });
    const selector = '[data-panel="contour"] > path';
    const reference = drawContour(0, 1).querySelectorAll(selector);
    const middle = drawContour(1e12, 1e12 + .0002).querySelectorAll(selector);
    expect(middle).toHaveLength(1);
    expect(middle[0].textContent).toBe('1000000000000.0001');
    expect(middle[0].getAttribute('d')).toBe(reference[5].getAttribute('d'));
    const empty = drawContour(1e12, 1e12 + .0001);
    expect(empty.querySelectorAll(selector)).toHaveLength(0);
    expect(empty.querySelector('[data-panel="contour"]')!.textContent).toContain('区间内无可用等值线');
  });

  it('recolours the same physical samples when changing normalization or the diverging centre', () => {
    const range = { ...defaultScale('sequential'), min: 1, max: 100, continuous: false };
    const plot = (log: boolean) => draw('contour', { paletteKind: 'sequential', scale: { ...range, scale: log ? 'log' : 'linear' } });
    const levels = (doc: Document) => Array.from(doc.querySelectorAll('[data-panel="contour"] > path'));
    const linear = levels(plot(false));
    const log = levels(plot(true));
    expect(log.map(p => p.getAttribute('d'))).toEqual(linear.map(p => p.getAttribute('d')));
    expect(log[5].textContent).toBe('50.5');
    expect(linear[5].textContent).toBe('50.5');
    expect(linear[5].getAttribute('stroke')).toBe(colors[2]);
    expect(log[5].getAttribute('stroke')).toBe(colors[4]);
    const heatmap = (center: number) => draw('heatmap', { scale: { ...range, center } });
    const firstBin = (doc: Document) => doc.querySelector(`[data-panel="heatmap"] path[fill="${colors[0]}"]`)!.getAttribute('d')!.split('M').length;
    expect(firstBin(heatmap(80))).toBeGreaterThan(firstBin(heatmap(20)));
  });

  it('round-trips paper selections through JSON and applies them to the figure and legend', () => {
    let settings = { ...defaultChartSettings };
    function select(chartKind: ChartKind, label: string, value: string) {
      act(() => root.render(createElement(ChartSettingsPanel, { chartKind, settings, onChange: next => {
        settings = parseChartSettings(JSON.parse(JSON.stringify(next)));
      } })));
      const field = host.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!;
      expect(field.disabled).toBe(false);
      act(() => {
        field.value = value;
        field.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }
    select('line', '线型', 'dashdot');
    select('bar', '柱填充', 'soft');
    select('heatmap', '色标位置', 'top');
    expect(settings).toMatchObject({ lineStyle: 'dashdot', barFill: 'soft', colorbarPosition: 'top' });
    const lines = draw('line', { settings });
    const dash = lines.querySelector('[data-group] path')!.getAttribute('stroke-dasharray')!;
    const [long, gap, dot, secondGap] = dash.split(' ').map(Number);
    expect(long).toBeGreaterThan(dot);
    expect(dot).toBeGreaterThan(0);
    expect(gap).toBe(secondGap);
    expect(lines.querySelector('[data-layer="legend"] path')!.getAttribute('stroke-dasharray')).toBe(dash);
    const bars = draw('bar', { settings });
    for (const selector of ['[data-group] rect', '[data-layer="legend"] rect']) {
      const rect = bars.querySelector(selector)!;
      expect(rect.getAttribute('fill-opacity')).toBe('0.5');
      expect(rect.getAttribute('fill')).toBe(colors[0]);
    }
    const hollow = draw('errorbar', { settings: { ...settings, barFill: 'hollow' } });
    expect(hollow.querySelector('[data-group] rect')!.getAttribute('fill')).toBe('none');
    expect(hollow.querySelector('[data-group] rect')!.getAttribute('stroke')).toBe(colors[0]);
    expect(hollow.querySelector('[data-group] path')!.getAttribute('stroke')).toBe(getReadableTextColor('#FFFFFF'));
    const hatch = draw('multipanel', { settings: { ...settings, barFill: 'hollow', texture: true } });
    expect(hatch.querySelector('pattern rect')).toBeNull();
    expect(hatch.querySelector('pattern path')!.getAttribute('stroke')).toBe(colors[0]);
    expect(hatch.querySelector('[data-panel="errorbar"] [data-group] rect')!.getAttribute('fill')).toMatch(/^url\(#figure-/);
  });

  it.each(['xrd', 'raman', 'line'] as const)('limits marker controls and legend spacing to visible symbols in %s', chartKind => {
    const settings = { ...defaultChartSettings, marker: chartKind === 'line' ? 'none' as const : 'auto' as const };
    const panel = (marker: typeof defaultChartSettings.marker) => act(() => root.render(createElement(ChartSettingsPanel, {
      settings: { ...settings, marker }, chartKind, onChange: vi.fn(),
    })));
    panel(settings.marker);
    expect(host.querySelector('[aria-label="点大小"]')).toBeNull();
    expect(host.textContent).not.toContain('填充描边');
    panel('square');
    expect(host.querySelector('[aria-label="点大小"]')).not.toBeNull();
    expect(host.textContent).toContain('填充描边');
    const before = draw(chartKind, { settings });
    const after = draw(chartKind, { settings: { ...settings, pointSize: 8, outline: true } });
    expect(after.documentElement.outerHTML).toBe(before.documentElement.outerHTML);
  });

  it.each(['solid', 'soft', 'hollow'] as const)('shows the shared line and %s bar key in the narrow multipanel legend', barFill => {
    const settings = { ...defaultChartSettings, widthMm: 65, fontSize: barFill === 'hollow' ? 6 : 12, axisWidth: 1.5, texture: true, barFill };
    const doc = draw('multipanel', { settings, visionMode: 'grayscale' });
    const keys = [...doc.querySelectorAll('[data-layer="legend"] > g')];
    expect(keys).toHaveLength(colors.length);
    for (const [i, key] of keys.entries()) {
      const bar = doc.querySelector(`[data-panel="errorbar"] [data-group-index="${i}"] rect`)!;
      const sample = key.querySelector('rect')!;
      const line = key.querySelector('path')!;
      for (const attr of ['fill', 'fill-opacity', 'stroke', 'stroke-width']) {
        expect(sample.getAttribute(attr)).toBe(bar.getAttribute(attr));
      }
      const barRight = Number(sample.getAttribute('x')) + Number(sample.getAttribute('width')) + Number(sample.getAttribute('stroke-width')) / 2;
      expect(barRight + 1).toBeLessThan(Number(line.getAttribute('d')!.slice(1).split(',')[0]));
      expect(line.getAttribute('stroke')).toBe(simulateColor(colors[i], 'grayscale'));
    }
  });

  it('prints a full distinguishable dash pattern for every heavy black-and-white XRD legend sample', () => {
    const doc = draw('xrd', { colors: Array(12).fill('#222222'), groups: [], visionMode: 'grayscale',
      settings: { ...defaultChartSettings, widthMm: 65, fontSize: 7, lineWidth: 3 } });
    const keys = [...doc.querySelectorAll('[data-layer="legend"] path')];
    expect(new Set(keys.map(line => line.getAttribute('stroke-dasharray'))).size).toBe(12);
    for (const [i, line] of keys.entries()) {
      if (!i) continue;
      const length = Number(line.getAttribute('d')!.split('h')[1]);
      const parts = line.getAttribute('stroke-dasharray')!.split(' ').map(Number);
      expect(parts.reduce((a, b) => a + b, 0)).toBeLessThan(length);
      const curve = doc.querySelector(`[data-group-index="${i}"][data-group] path`)!;
      const original = curve.getAttribute('stroke-dasharray')!.split(' ').map(Number);
      parts.forEach((part, j) => expect(part / original[j]).toBeCloseTo(parts[0] / original[0], 3));
    }
  });

  it('keeps either colorbar outside the data and within compact and standard SVG viewBoxes', () => {
    for (const compact of [false, true]) {
      for (const colorbarPosition of ['top', 'bottom'] as const) {
        const settings = { ...defaultChartSettings, widthMm: 65, fontSize: 12, colorbarPosition, axisWidth: 1.5 };
        const scale = { ...defaultScale('sequential'), min: 1, max: 12, ticks: Array.from({ length: 12 }, (_, i) => i + 1) };
        const doc = draw('stress', { compact, paletteKind: 'sequential', settings, scale });
        const [, , w, h] = doc.documentElement.getAttribute('viewBox')!.split(' ').map(Number);
        const axes = doc.querySelector('[data-layer="axes"] > path[fill="none"]')!.getAttribute('d')!;
        const [, top, , bottom] = axes.slice(1).split(/[HV,Z]/).map(Number);
        const bar = doc.querySelector('[data-layer="colorbar"]')!;
        const rect = bar.querySelector('rect')!;
        const y = Number(rect.getAttribute('y'));
        const right = Number(rect.getAttribute('x')) + Number(rect.getAttribute('width'));
        expect(right).toBeLessThan(w);
        expect(y).toBeGreaterThan(0);
        expect(bar.querySelectorAll('[data-value]')).toHaveLength(12);
        if (colorbarPosition === 'top') expect(y + Number(rect.getAttribute('height'))).toBeLessThan(top);
        else expect(y).toBeGreaterThan(bottom + 2.8 * settings.fontSize);
        const text = [...bar.querySelectorAll('text')];
        const unit = text[0];
        expect(unit.textContent).toBe('σ (MPa)');
        expect(+unit.getAttribute('x')!).toBeGreaterThan(+bar.getAttribute('font-size')! * 4.4);
        expect(text.length).toBeGreaterThan(10);
        for (const label of text) {
          const baseline = Number(label.getAttribute('y'));
          expect(baseline).toBeGreaterThan(0);
          expect(baseline).toBeLessThan(colorbarPosition === 'top' ? top : h);
        }
        expect(doc.documentElement.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet');
      }
    }
    const hidden = draw('heatmap', { settings: { ...defaultChartSettings, showColorbar: false, colorbarPosition: 'top' } });
    expect(hidden.querySelector('[data-layer="colorbar"]')).toBeNull();
    const tinyBars = draw('bar', { colors: Array.from({ length: 12 }, (_, i) => colors[i % colors.length]), groups: [], compact: true,
      settings: { ...defaultChartSettings, widthMm: 65, fontSize: 12, axisWidth: 1.5, barFill: 'hollow' } });
    const bars = [...tinyBars.querySelectorAll('[data-group] rect')];
    expect(bars).toHaveLength(36);
    for (const rect of bars) expect(+rect.getAttribute('width')!).toBeGreaterThan(+rect.getAttribute('stroke-width')!);
  });

  it.each([65, 85, 180])('preserves field dimensions and a printable key for clustered ticks at %i mm', widthMm => {
    const settings = { ...defaultChartSettings, widthMm, fontSize: 12 };
    for (const kind of ['stress', 'temperature', 'heatmap', 'displacement', 'contour', 'correlation'] as const) {
      const doc = draw(kind, { settings });
      const [left, top, right, bottom] = doc.querySelector('[data-layer="axes"] > path[fill="none"]')!
        .getAttribute('d')!.slice(1).split(/[HV,]/).map(Number);
      expect((right - left) / (bottom - top)).toBeCloseTo(kind === 'correlation' ? 1 : 10 / 6, 10);
    }
    const longValues = Array.from({ length: 12 }, (_, i) => (i + 1.123456789) * 1e-128);
    for (const ticks of [[0, .01, .02, 100], longValues]) {
      const scale = { ...defaultScale('sequential'), min: ticks[0], max: ticks.at(-1)!, ticks };
      const doc = draw('stress', { paletteKind: 'sequential', settings, scale });
      const aliases = [...doc.querySelectorAll('[data-value] text')];
      expect(aliases).toHaveLength(ticks.length);
      const index = doc.querySelector('[data-layer="colorbar-index"]')!;
      const entries = index.querySelectorAll('g');
      expect(entries).toHaveLength(ticks.length);
      expect(Number(index.getAttribute('font-size'))).toBeGreaterThanOrEqual(6);
      const height = Number(doc.documentElement.getAttribute('viewBox')!.split(' ')[3]);
      for (const [i, alias] of aliases.entries()) {
        const [key, value] = entries[i].querySelectorAll('text');
        expect(alias.textContent).toBe(key.textContent);
        expect(key.textContent).toMatch(/^[a-l]$/);
        expect(value.textContent).toBe(String(ticks[i]));
        expect(Number(alias.getAttribute('font-size'))).toBeGreaterThanOrEqual(6);
        expect(Number(value.querySelector('tspan:last-child')!.getAttribute('y'))).toBeLessThan(height - settings.fontSize);
        if (i) expect(Number(alias.getAttribute('x')) - Number(aliases[i - 1].getAttribute('x'))).toBeGreaterThan(5);
      }
      const hidden = draw('stress', { paletteKind: 'sequential', settings: { ...settings, showTicks: false }, scale });
      expect(hidden.querySelector('[data-layer="colorbar-index"]')).toBeNull();
    }
  });

  it.each([65, 85, 180])('identifies numbered categories on paper even with legends off at %i mm', widthMm => {
    const settings = { ...defaultChartSettings, widthMm, legend: 'none' as const };
    const long = Array.from({ length: 12 }, (_, i) => ({ id: `group-${i + 1}`, name: `复合薄膜样品温度梯度组别 ${i + 1}`, role: '等权组' }));
    for (const kind of ['errorbar', 'boxplot', 'violin', 'multipanel'] as const) {
      const doc = draw(kind, { settings, groups: long, colors: long.map((_, i) => colors[i % colors.length]) });
      expect(doc.querySelector('[data-layer="legend"]')).toBeNull();
      const entries = doc.querySelectorAll('[data-layer="category-index"] > g');
      const labels = doc.querySelectorAll(`[data-panel="${kind === 'multipanel' ? 'errorbar' : kind}"] [data-layer="axes"] g text[font-size]`);
      expect(entries).toHaveLength(12);
      for (const [i, entry] of entries.entries()) {
        const [key, value] = entry.querySelectorAll('text');
        expect(key.textContent).toBe(labels[i].textContent);
        expect(value.textContent).toBe(long[i].name);
      }
    }
    expect(draw('line', { settings }).querySelector('[data-layer="category-index"]')).toBeNull();
  });

  it('keeps 12 long legend names identifiable and inside both margins at the narrowest and largest paper settings', () => {
    const long = Array.from({ length: 12 }, (_, i) => ({ id: `group-${i + 1}`, name: `复合薄膜样品 WMWM 组别 ${i + 1}`, role: '等权组' }));
    const twelve = long.map((_, i) => colors[i % colors.length]);
    for (const widthMm of [65, 85, 180, 240]) {
      for (const fontSize of [6, 12]) {
        const doc = draw('multipanel', { groups: long, colors: twelve,
          settings: { ...defaultChartSettings, fontSize, widthMm, pointSize: 8, legend: 'bottom' } });
        const [, , width, height] = doc.documentElement.getAttribute('viewBox')!.split(' ').map(Number);
        const items = [...doc.querySelectorAll('[data-layer="legend"] text')];
        const numbers = [...doc.querySelectorAll('[data-panel="errorbar"] [data-layer="axes"] g text[font-size]')];
        expect(numbers).toHaveLength(12);
        const rowEnds = new Map<number, number>();
        for (const number of numbers) {
          const x = Number(number.getAttribute('x'));
          const y = Number(number.getAttribute('y'));
          const font = Number(number.getAttribute('font-size'));
          const half = font * number.textContent!.length * .31;
          expect(font).toBeGreaterThanOrEqual(6);
          expect(x - half).toBeGreaterThan((rowEnds.get(y) ?? 0) + 1);
          rowEnds.set(y, x + half);
        }
        expect(new Set(items.map(label => label.textContent)).size).toBe(12);
        expect([...doc.querySelectorAll('[data-layer="legend"] title')].map(text => text.textContent)).toEqual(long.map(g => g.name));
        const positions = items.map(element => {
          const length = [...element.textContent!].reduce((sum, ch) => sum + (/\d/.test(ch) ? 0.62 : ch === ' ' ? 0.35 : 1), 0);
          const x = Number(element.getAttribute('x'));
          const y = Number(element.getAttribute('y'));
          return { left: x - fontSize * 2.28, right: x + length * fontSize * 0.95, y };
        });
        for (const [index, position] of positions.entries()) {
          expect(position.left).toBeGreaterThan(0);
          expect(position.right).toBeLessThan(width);
          expect(position.y).toBeLessThan(height - fontSize);
          const previous = positions[index - 1];
          if (previous && previous.y === position.y) expect(position.left).toBeGreaterThan(previous.right);
        }
        for (const bounds of doc.querySelectorAll('[data-layer="axes"] > path[fill="none"]')) {
          const [left, top, bottom, right] = bounds.getAttribute('d')!.slice(1).split(/[VH,]/).map(Number);
          expect(right - left).toBeGreaterThan(8 * fontSize);
          expect(bottom - top).toBeGreaterThan(7 * fontSize);
          expect(top).toBeGreaterThan(fontSize);
          expect(bottom + 3 * fontSize).toBeLessThan(positions[0].y);
        }
      }
    }
  });
});
