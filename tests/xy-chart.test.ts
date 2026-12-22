// @vitest-environment jsdom
import { act, createElement, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChartPreview, type ChartPreviewHandle } from '../src/ChartPreview';
import { renderFigure } from '../src/Preview';
import { xyPlot } from '../src/chart-xy';
import { bindXY, parseXY, previewXY, type XYSession } from '../src/xy-data';
import { readRecipe, type Recipe } from '../src/studio-model';
import { chartOptions, isFieldChart } from '../src/chart-settings';

let host: HTMLElement;
let root: Root;
const ref = createRef<ChartPreviewHandle>();

function draw(r: Recipe, xy?: XYSession, mode: 'normal' | 'grayscale' = 'normal', showXYCounts?: boolean) {
  act(() => root.render(createElement(ChartPreview, {
    ref, xy, chartKind: r.chartKind, groups: r.groups, paletteKind: r.kind, settings: r.settings,
    colors: r.colors, centerValue: r.scale.center, visionMode: mode, showXYCounts,
  })));
  return ref.current!.getSvg();
}
const load = (text: string) => {
  const table = parseXY(text);
  const { recipe, binding } = previewXY(readRecipe({}), table);
  return { recipe, xy: bindXY(table, recipe, binding, { xTitle: '时间', xUnit: 'h', yTitle: '应力', yUnit: 'MPa' }) };
};
const read = (svg: string) => {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(doc.querySelector('parsererror')).toBeNull();
  return doc;
};

describe('XY geometry, local data identity and SVG export', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  it('rejects invalid XML in source headers and exports safe axes with symbols and default titles', () => {
    for (const invalid of ['\ufffe', '\uffff', '\udfff']) {
      expect(() => parseXY(`X,A${invalid},B\n0,1,2`)).toThrow(/第 1 行，第 2 列.*无效字符/);
    }
    const data = parseXY('X,样品🔬,B\n0,1,2');
    const { recipe, binding } = previewXY(readRecipe({}), data);
    const xy = bindXY(data, recipe, binding, { xTitle: '距离\uffff', xUnit: '\u0003μm', yTitle: '\ufffe', yUnit: 'Ω\udfff' });
    const axes = read(draw(recipe, xy)).querySelectorAll('[data-layer="axes"] > text');
    expect([...axes].map(t => t.textContent)).toEqual(['距离 (μm)', 'Y (Ω)']);
  });

  it('places decimal endpoints on their ticks and includes adjacent observations outside them', () => {
    const plot = (low: string, high: string) => xyPlot(load(`X,A,B\n${low},-${high},-${low}\n${high},-${low},-${high}`).xy);
    const exact = plot('0.3', '0.6');
    expect(exact.axes.xTicks).toEqual([.3, .4, .5, .6]);
    expect(exact.axes.yTicks).toEqual([-.6, -.5, -.4, -.3]);
    expect(plot('0.3', '0.5').axes.xTicks).toEqual([.3, .35, .4, .45, .5]);
    expect(plot('0.29999999999999993', '0.6000000000000001').axes.xTicks).toEqual([.2, .3, .4, .5, .6, .7]);
  });

  it('places scaled decimal observations exactly on both axes without snapping neighbours', () => {
    const { recipe, xy } = load('X,A,B\n0.0003,0.0003,0.0006\n0.0006,0.0006,0.0003');
    const doc = read(draw(recipe, xy));
    for (const selector of ['[font-size]', ':not([font-size])']) {
      const labels = doc.querySelectorAll(`[data-layer="axes"] > g text${selector}`);
      expect([...labels].map(t => t.textContent)).toEqual(['3', '4', '5', '6']);
    }
    const outside = xyPlot(load('X,A,B\n0.0002999999999999999,0,1\n0.0006000000000000001,0,1').xy);
    expect(outside.axes.xTicks).toEqual([2, 3, 4, 5, 6, 7]);
  });

  it('breaks lines at missing values and keeps geometry through recolouring, simulation, reordering and renaming', () => {
    const { recipe, xy } = load('secret X,secret Y,组 A\n7,1,5\n2,,6\n2,0.172938475,8\n-2,3,9');
    const svg = draw(recipe, xy);
    expect(svg).not.toMatch(/演示数据|secret X|secret Y|0.172938475/);
    expect(svg).toContain('本机数据');
    expect(svg).toContain('时间 (h)');
    expect(svg).toContain('应力 (MPa)');
    const group = (doc: Document) => doc.querySelector(`[data-group="${recipe.groups[1].id}"]`)!;
    const before = group(read(svg));
    expect(before.getAttribute('data-group-index')).toBe('1');
    const line = before.querySelector('path')!.getAttribute('d')!;
    expect(line.match(/M/g)).toHaveLength(2);
    expect(line.match(/L/g)).toHaveLength(1);
    expect(before.querySelectorAll('title').length).toBeLessThanOrEqual(1);
    const after = group(read(draw({ ...recipe, colors: ['#3F80A2', '#735363'],
      groups: [{ ...recipe.groups[1], name: '新名称' }, recipe.groups[0]] }, xy, 'grayscale')));
    expect(after.getAttribute('data-group-index')).toBe('0');
    expect(after.querySelector('path')!.getAttribute('d')).toBe(line);
    expect(after.querySelector('path')!.getAttribute('stroke')).not.toBe(before.querySelector('path')!.getAttribute('stroke'));
    expect(draw({ ...recipe, chartKind: 'xrd' }, xy)).toBe('');
    expect(host.textContent).toContain('无法匹配');
  });

  it.each([
    ['1,2,2', '1,2,2'], ['-1e308,1e-300,-1e-300', '1e308,1e-300,1e-300'],
    ['123456789.01,8,9', '123456789.02,9,10'], ['1e-310,0,0', '2e-310,1,1'],
    ['0,0,0', '0,0,0'], ['-5e-324,-1e308,1e308', '5e-324,0,0'],
    ['9007199254740991,1e308,-5e-324', '9007199254740992,1.0000000000000002e308,5e-324'],
  ])('keeps both axes finite for constants and extreme values in %s', (a, b) => {
    const { recipe, xy } = load(`X,A,B\n${a}\n${b}`);
    for (const chartKind of ['line', 'scatter'] as const) {
      const svg = draw({ ...recipe, chartKind, settings: { ...recipe.settings, widthMm: 65, fontSize: 12 } }, xy);
      expect(svg).not.toMatch(/NaN|Infinity|undefined|10\^/);
      const doc = read(svg);
      expect(doc.querySelectorAll('[data-group]')).toHaveLength(2);
      const ticks = [...doc.querySelectorAll('[data-layer="axes"] > g text')].filter(t => t.textContent);
      for (const horizontal of [true, false]) {
        const labels = ticks.filter(t => t.hasAttribute('font-size') === horizontal).map(t => t.textContent);
        expect(labels.length).toBeGreaterThanOrEqual(2);
        expect(new Set(labels).size).toBe(labels.length);
        expect(labels.join(' ')).not.toMatch(/e[+−-]?\d|\.\d{7,}/i);
      }
      const width = +doc.documentElement.getAttribute('viewBox')!.split(' ')[2];
      let previous = 0;
      for (const tick of ticks.filter(t => t.hasAttribute('font-size'))) {
        const size = Number(tick.getAttribute('font-size'));
        const span = [...tick.textContent!].reduce((sum, c) => sum + size * (c === '.' ? 0.3 : 0.6), 0);
        const start = Number(tick.getAttribute('x')) - span * (tick.getAttribute('text-anchor') === 'end' ? 1 : 0.5);
        expect(start).toBeGreaterThan(previous + 0.2 * size);
        previous = start + span;
        expect(previous).toBeLessThan(width);
      }
      for (const label of doc.querySelectorAll('[data-layer="axes"] > text')) {
        expect(Number(label.getAttribute('font-size'))).toBeGreaterThanOrEqual(5.99);
      }
    }
  });

  it('typesets signed powers, converts negative offsets into addition and retains compound units', () => {
    const { recipe, xy } = load('X,A,B\n1000000,-2000000,-1999999.999\n1000000.002,-1999999.998,-2000000');
    const doc = read(draw(recipe, { ...xy, yUnit: 'm/s' }));
    const [x, y] = doc.querySelectorAll('[data-layer="axes"] > text');
    const math = (node: Element) => [...node.childNodes].map(part =>
      part.nodeType === Node.TEXT_NODE ? part.textContent : `^${part.textContent}`).join('');
    expect(math(x)).toBe('(时间 − 10^6 h) / (10^−3 h)');
    expect(math(y)).toBe('(应力 + 2 × 10^6 m/s) / (10^−3 m/s)');
    expect(doc.querySelectorAll('tspan[baseline-shift="super"]')).toHaveLength(4);
    const extremes = load('X,A,B\n-1e308,-5e-324,0\n1e308,5e-324,0');
    const powers = read(draw(extremes.recipe, extremes.xy)).querySelectorAll('[data-layer="axes"] tspan[baseline-shift="super"]');
    expect([...powers].map(node => node.textContent)).toEqual(['308', '−323']);
  });

  it.each(['', '-'])('places %s10¹² observations on the labelled ticks for both axes and across series', sign => {
    const start = `${sign}1e12`, end = `${sign}1000000000000.0001`;
    const { recipe, xy } = load(`X,A,B\n${start},${start},${end}\n${end},${start},${end}`);
    const doc = read(draw(recipe, xy));
    expect([...doc.querySelectorAll('[data-layer="axes"] tspan[baseline-shift="super"]')].map(t => t.textContent))
      .toEqual(['12', '−4', '12', '−4']);
    const tick = (label: number, axis: number) => {
      const text = [...doc.querySelectorAll('[data-layer="axes"] > g text')]
        .find(t => t.textContent && Number(t.textContent.replace('−', '-')) === label && t.hasAttribute('font-size') === (axis === 0))!;
      const mark = text.parentElement!.querySelector('path')!.getAttribute('d')!;
      return Number(mark.match(/^M([\d.]+),([\d.]+)/)![axis + 1]);
    };
    const label = sign ? -1 : 1;
    for (const [i, group] of [...doc.querySelectorAll('[data-group]')].entries()) {
      const line = group.querySelector('path')!.getAttribute('d')!;
      const [[x1, y1], [x2, y2]] = line.slice(1).split('L').map(pair => pair.split(',').map(Number));
      expect(x1).toBeCloseTo(tick(0, 0), 2);
      expect(x2).toBeCloseTo(tick(label, 0), 2);
      expect(y1).toBeCloseTo(tick(i ? label : 0, 1), 2);
      expect(y2).toBe(y1);
    }
  });

  it.each([
    ['1.0000000000000001110223024', '1.0000000000000001110223025', '−25'],
    ['1.000000000000000111022', '1.000000000000000111024', '−21'],
    ['-1.0000000000000001110223025', '-1.0000000000000001110223024', '−25'],
    ['7.41e-324', '7.42e-324', '−326'],
  ])('preserves the exact span across a binary rounding boundary at %s', (a, b, power) => {
    const { recipe, xy } = load(`X,A,B\n${a},${a},${b}\n${b},${b},${a}`);
    const svg = draw(recipe, xy);
    expect(svg).not.toMatch(/Infinity|NaN/);
    const doc = read(svg);
    const axes = doc.querySelector('[data-layer="axes"]')!;
    const [left, top, bottom, right] = axes.querySelector('path[fill="none"]')!.getAttribute('d')!.slice(1).split(/[VH,]/).map(Number);
    const [[x1, y1], [x2, y2]] = doc.querySelector('[data-group] path')!.getAttribute('d')!.slice(1).split('L').map(pair => pair.split(',').map(Number));
    const xTicks = [...axes.querySelectorAll(':scope > g path')].filter(tick => tick.getAttribute('d')!.includes('v'));
    const yTicks = [...axes.querySelectorAll(':scope > g path')].filter(tick => tick.getAttribute('d')!.includes('h'));
    const coordinate = (tick: Element, axis: number) => Number(tick.getAttribute('d')!.match(/^M([\d.]+),([\d.]+)/)![axis + 1]);
    expect(x1 - left).toBeGreaterThan(3);
    expect(right - x2).toBeGreaterThan(3);
    expect(y2 - top).toBeGreaterThan(3);
    expect(bottom - y1).toBeGreaterThan(3);
    expect(Math.abs(x1 - coordinate(xTicks[0], 0))).toBeLessThan(0.0050001);
    expect(Math.abs(x2 - coordinate(xTicks.at(-1)!, 0))).toBeLessThan(0.0050001);
    expect(Math.abs(y1 - coordinate(yTicks[0], 1))).toBeLessThan(0.0050001);
    expect(Math.abs(y2 - coordinate(yTicks.at(-1)!, 1))).toBeLessThan(0.0050001);
    for (const label of axes.querySelectorAll(':scope > text')) {
      expect(label.textContent).toContain(power);
      if (power !== '−326') expect(label.textContent).toContain(a.replace('-', ''));
    }
    for (const selector of ['g text[font-size]', 'g text:not([font-size])']) {
      const labels = [...axes.querySelectorAll(selector)].map(label => label.textContent).filter(Boolean);
      expect(labels.length).toBeGreaterThan(1);
      expect(new Set(labels).size).toBe(labels.length);
    }
  });

  it('keeps a single visible mark per collapsed run and preserves gaps, sample sizes and scatter points', () => {
    const { recipe, xy } = load('X,A,B\n1,2,3\n1,2,4\n2,,5\n2,3,6\n2.0000000001,3,7\n3,,8\n4,5,9\n5,6,10\n4,5,11');
    recipe.settings = { ...recipe.settings, marker: 'none' };
    const doc = read(draw(recipe, xy, 'normal', true));
    const [stroke, markers] = doc.querySelectorAll('[data-group-index="0"][data-group] path');
    expect(stroke.getAttribute('d')!.match(/M/g)).toHaveLength(3);
    expect(markers.getAttribute('d')!.match(/M/g)).toHaveLength(2);
    expect(markers.getAttribute('fill')).toBe(recipe.colors[0]);
    expect(host.querySelector('[data-group] path + path')!.getAttribute('d')).toBe(markers.getAttribute('d'));
    expect(doc.querySelectorAll('[data-group-index="1"][data-group] path')).toHaveLength(1);
    expect(doc.querySelector('desc')?.textContent).toContain('组 A (n = 7)');
    const scatter = read(draw({ ...recipe, chartKind: 'scatter' }, xy));
    expect(scatter.querySelector('[data-group] path')!.getAttribute('d')!.match(/M/g)).toHaveLength(7);
  });

  it('keeps long scaled labels legible and above the bottom legend without losing compound units', () => {
    const { recipe, xy } = load('X,A,B\n1000000,-2000000,-1999999.999\n1000000.002,-1999999.998,-2000000');
    const settings = { ...recipe.settings, widthMm: 65, fontSize: 12, legend: 'bottom' as const };
    const xTitle = '复合材料沿拉伸方向不同位置测得的单位面积平均载荷';
    const doc = read(draw({ ...recipe, settings }, { ...xy, xTitle, xUnit: 'N/mm²', yUnit: 'm/s' }));
    const [x, y] = doc.querySelectorAll('[data-layer="axes"] > text');
    expect(Number(x.getAttribute('font-size'))).toBeGreaterThanOrEqual(6);
    expect(Number(y.getAttribute('font-size'))).toBeGreaterThan(5.99);
    expect(x.textContent).toBe(`(${xTitle} − 106 N/mm²) / (10−3 N/mm²)`);
    const lines = x.querySelectorAll(':scope > tspan');
    expect(lines.length).toBeGreaterThan(1);
    const legendY = +doc.querySelector('[data-layer="legend"] text')!.getAttribute('y')!;
    const lastY = +lines[lines.length - 1].getAttribute('y')!;
    expect(lastY + settings.fontSize).toBeLessThan(legendY);
    for (const power of x.querySelectorAll('tspan[baseline-shift="super"]')) {
      expect(power.previousSibling?.textContent).toMatch(/10$/);
    }
  });

  it('uses group IDs for opt-in observation counts and honours export overrides without exposing source headers', async () => {
    const { recipe, xy } = load('private-X,private-A,private-B\n0,1,2\n1,,3\n2,4,5');
    const reversed = { ...recipe, groups: [...recipe.groups].reverse() };
    expect(draw(reversed, xy)).not.toMatch(/n =|有效观测点数|private-/);
    const selected = { ...xy, showXYCounts: true };
    const preview = read(draw(reversed, selected));
    const labels = reversed.groups.map((group, i) => `${group.name} (n = ${i === 0 ? 3 : 2})`);
    expect([...preview.querySelectorAll('[data-layer="legend"] text')].map(t => t.textContent)).toEqual(labels);
    expect(preview.querySelector('desc')?.textContent).toBe(labels.join('，'));
    expect(preview.querySelector('title')?.textContent).toContain('n 为有效观测点数');
    expect(draw(reversed, selected, 'normal', false)).not.toContain('n =');
    expect(draw({ ...reversed, settings: { ...recipe.settings, legend: 'none' } }, selected)).not.toContain('n =');
    expect(draw(reversed, undefined, 'normal', true)).not.toContain('n =');
    await act(async () => {
      const svg = await renderFigure(reversed, 'grayscale', xy, true);
      expect(read(svg).querySelector('desc')?.textContent).toBe(labels.join('，'));
      expect(svg).not.toContain('private-');
      expect(await renderFigure(reversed, 'normal', selected, false)).not.toContain('n =');
    });
  });

  it.each([65, 85, 180])('prints all 12 similar names at %i mm and grows the page without shrinking the plot', async widthMm => {
    const values = Array.from({ length: 12 }, (_, i) => String(i + 1));
    const { recipe, xy } = load(`X,${values.map(i => `private-${i}`)}\n0,${values}\n1,${values}`);
    const r = { ...recipe, settings: { ...recipe.settings, widthMm } };
    const names = values.map(i => `复合薄膜试样微观组织分析温度梯度实验批次 ${i}`);
    const long = { ...r, groups: r.groups.map((g, i) => ({ ...g, name: names[i] })) };
    const short = read(draw(r, xy));
    const doc = read(draw(long, xy));
    const box = (d: Document) => d.documentElement.getAttribute('viewBox')!.split(' ').map(Number);
    const [, , width, height] = box(doc);
    expect(height).toBeGreaterThan(box(short)[3]);
    expect(parseFloat(doc.documentElement.getAttribute('height')!)).toBeCloseTo(height * 25.4 / 72, 2);
    expect(doc.querySelector('[data-group] path')?.getAttribute('d')).toEqual(short.querySelector('[data-group] path')?.getAttribute('d'));
    expect([...doc.querySelectorAll('[data-layer="legend"] text')].map(t => t.textContent)).toEqual(values);
    const entries = [...doc.querySelectorAll('[data-layer="legend-index"] g')];
    expect(entries).toHaveLength(12);
    const positions = new Map<number, number>();
    for (const [i, group] of entries.entries()) {
      const [key, value] = group.querySelectorAll('text');
      expect(key.textContent).toBe(values[i]);
      expect(value.textContent).toBe(names[i]);
      const font = Number(group.parentElement!.getAttribute('font-size'));
      for (const line of value.querySelectorAll('tspan')) {
        const x = Number(line.getAttribute('x'));
        const y = Number(line.getAttribute('y'));
        const right = x + [...line.textContent!].length * font;
        expect(x - 2 * font).toBeGreaterThan(positions.get(y) ?? 0);
        expect(right).toBeLessThan(width);
        expect(y).toBeGreaterThan(box(short)[3] - 2 * font);
        expect(y + font).toBeLessThan(height);
        positions.set(y, right);
      }
    }
    expect(short.querySelector('[data-layer="legend-index"]')).toBeNull();
    expect(read(draw({ ...long, settings: { ...r.settings, legend: 'none' } }, xy)).querySelector('[data-layer="legend-index"]')).toBeNull();
    await act(async () => {
      const exported = read(await renderFigure(long, 'normal', xy));
      expect(box(exported)).toEqual(box(doc));
      expect(exported.querySelector('[data-layer="legend-index"]')?.outerHTML).toBe(doc.querySelector('[data-layer="legend-index"]')?.outerHTML);
    });
  });

  it('exposes the same zero-based indices on legends and data series for every category figure', () => {
    for (const { id } of chartOptions) {
      if (isFieldChart(id)) continue;
      const r = readRecipe({ chartKind: id });
      const doc = read(draw(r));
      const indices = r.groups.map((_, i) => String(i));
      expect([...doc.querySelectorAll('[data-layer="legend"] > g')].map(g => g.getAttribute('data-group-index')), id).toEqual(indices);
      expect([...doc.querySelectorAll('[data-group]')].map(g => g.getAttribute('data-group-index')), id)
        .toEqual(id === 'multipanel' ? [...indices, ...indices] : indices);
    }
  });

  it('renders a 20,000 point synthetic session without 20,000 DOM elements or hidden point labels', () => {
    const body = Array.from({ length: 10000 }, (_, i) => [i, Math.sin(i / 64), Math.cos(i / 64)].join(',')).join('\n');
    const { recipe, xy } = load(`time,secret,A\n${body}`);
    const start = performance.now();
    const svg = draw(recipe, xy);
    const lineEnd = performance.now();
    const scatter = draw({ ...recipe, chartKind: 'scatter' }, xy);
    const scatterEnd = performance.now();
    draw({ ...recipe, chartKind: 'scatter', colors: ['#22558A', '#CC7722'] }, xy);
    console.info('20,000 points, jsdom render + SVG, ms (line/scatter/recolour)', Math.round(lineEnd - start),
      Math.round(scatterEnd - lineEnd), Math.round(performance.now() - scatterEnd));
    expect(svg).not.toContain('secret');
    expect(read(svg).querySelector('[data-group] path')!.getAttribute('d')!.match(/L/g)).toHaveLength(9999);
    expect(read(scatter).querySelector('[data-group] path')!.getAttribute('d')!.match(/M/g)).toHaveLength(10000);
    expect(host.querySelectorAll('*').length).toBeLessThan(200);
  });
});
