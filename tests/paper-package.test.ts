import { strFromU8, unzipSync } from 'fflate';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ChartPreview } from '../src/ChartPreview';
import { createPaperPackage, type PaperPacket } from '../src/paper-package';
import { importWork } from '../src/saved-palettes';
import { neutralAdjustments, readRecipe } from '../src/studio-model';
import { bindXY, parseXY, previewXY } from '../src/xy-data';

function packet(source: PaperPacket['source']): PaperPacket {
  return { source, batch: 5, mode: 'deuteranopia', render: vi.fn(async mode => `<svg>${source}-${mode}</svg>`) };
}

async function unpack(blob: Blob) {
  expect(blob.type).toBe('application/zip');
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const text = (path: string) => strFromU8(files[path]);
  const manifest = JSON.parse(text('manifest.json'));
  const paths = Object.keys(files).filter(path => path !== 'manifest.json');
  expect(manifest.files.map((item: { path: string }) => item.path).sort()).toEqual(paths.sort());
  for (const { path, bytes, sha256 } of manifest.files) {
    const digest = await crypto.subtle.digest('SHA-256', files[path].slice());
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    expect(bytes).toBe(files[path].length);
    expect(sha256).toBe(hash);
  }
  return { files, text, manifest };
}

describe('paper palette ZIP', () => {
  it('packages wrapped six-point XY titles with scientific exponents in original and simulated figures', async () => {
    const table = parseXY('X,A,B\n1000000000000,1,2\n1000000000000.0004,2,3\n1000000000000.001,3,4');
    const preview = previewXY(readRecipe({ settings: { widthMm: 65, fontSize: 12, legend: 'bottom' } }), table);
    const recipe = preview.recipe;
    const xy = bindXY(table, recipe, preview.binding, {
      xTitle: '复合材料沿拉伸方向不同位置测得的单位面积平均载荷', xUnit: 'μs', yTitle: '应力', yUnit: 'MPa',
    });
    const blob = await createPaperPackage(recipe, { source: 'xy', batch: 1, mode: 'grayscale', render: async visionMode => {
      const markup = renderToStaticMarkup(createElement(ChartPreview, { chartKind: recipe.chartKind,
        colors: recipe.colors, groups: recipe.groups, paletteKind: recipe.kind, settings: recipe.settings,
        centerValue: recipe.scale.center, scale: recipe.scale, redundantEncoding: recipe.redundantEncoding,
        xy, visionMode }));
      return markup.match(/<svg[\s\S]*?<\/svg>/)![0].replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
    } }, { includeChart: true, includeSimulation: true });
    const { text, manifest } = await unpack(blob);
    expect(manifest.figures).toEqual([
      { path: 'figure-xy-normal.svg', mode: 'normal' },
      { path: 'figure-xy-grayscale.svg', mode: 'grayscale' },
    ]);
    for (const mode of ['normal', 'grayscale']) {
      const svg = text(`figure-xy-${mode}.svg`);
      expect(svg).toContain('font-size="6"');
      expect(svg).toContain('baseline-shift="super" font-size="72%"');
      expect(svg).toContain('复合材料沿拉伸方向不同位置测得的单位面积平均载荷');
    }
  });
  it('preserves the three representable close-log observations while refusing unresolved discrete boundaries', async () => {
    const recipe = readRecipe({ kind: 'sequential', colors: ['#FF0000', '#00FF00', '#0000FF'],
      scale: { min: 1e12, max: 1e12 + .0002, scale: 'log', continuous: true } });
    const { text, manifest } = await unpack(await createPaperPackage(recipe, packet('demo'), { software: 'python', includeChart: false }));
    expect(JSON.parse(text('palette.json')).scale).toEqual(recipe.scale);
    expect(manifest.colors).toEqual(['#FF0000', '#00FF00', '#0000FF']);
    expect(text('studio_matplotlib.py')).toContain('ScalarMappable(norm=Normalize(vmin=0, vmax=1), cmap=cmap)');
    expect(text('studio_matplotlib.py')).toContain('cb.set_ticks(norm(ticks), labels=[str(value) for value in ticks])');
    await expect(createPaperPackage({ ...recipe, scale: { ...recipe.scale, continuous: false } }, packet('demo'),
      { software: 'python', includeChart: false })).rejects.toThrow();
  });
  it('packages stable numerical ggplot coordinates for narrow domains and extremely unequal diverging arms', async () => {
    const recipe = readRecipe({ kind: 'diverging', count: 3, scale: { min: 1e16, center: 1e16 + 2, max: 1e16 + 4 } });
    const { text } = await unpack(await createPaperPackage(recipe, packet('demo'), { software: 'r', includeChart: false }));
    expect(text('studio_ggplot2.R')).toContain('transform = function(x) ifelse(x < (10000000000000002)');
    expect(text('studio_ggplot2.R').match(/rescaler = studio_rescale/g)).toHaveLength(2);
    const extreme = readRecipe({ kind: 'diverging', scale: { min: -1e300, center: 0, max: 1 } });
    const r = await unpack(await createPaperPackage(extreme, packet('demo'), { software: 'r', includeChart: false }));
    expect(r.text('studio_ggplot2.R')).toContain('(x - (0)) / 1');
    const python = await unpack(await createPaperPackage(extreme, packet('demo'), { software: 'python', includeChart: false }));
    expect(python.text('studio_matplotlib.py')).toContain('TwoSlopeNorm');
  });
  it('reproduces the same bytes on a later export date, including the figure and file headers', async () => {
    const recipe = readRecipe({ kind: 'cyclic' });
    const source = packet('demo');
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 1, 1));
      const first = await createPaperPackage(recipe, source);
      vi.setSystemTime(new Date(2027, 5, 1));
      const next = await createPaperPackage(recipe, source);
      expect(new Uint8Array(await first.arrayBuffer())).toEqual(new Uint8Array(await next.arrayBuffer()));
    } finally { vi.useRealTimers(); }
  });
  it('retains current group names, colours, credits and recoverable settings without historical states', async () => {
    const recipe = readRecipe({ groups: [{ name: '对照,甲' }, { name: '@实验 🧪' }], locks: [true] });
    const source = packet('demo');
    const { files, text, manifest } = await unpack(await createPaperPackage(recipe, source));
    expect(source.render).toHaveBeenCalledExactlyOnceWith('normal');
    expect(manifest).toMatchObject({ source: 'demo', previewMode: 'deuteranopia', colors: recipe.colors, groups: recipe.groups,
      figures: [{ path: 'figure-demo-normal.svg', mode: 'normal' }] });
    expect(text('figure-demo-normal.svg')).toContain('demo-normal');
    expect(importWork(text('palette.json'), 'qualitative').recipe).toEqual(recipe);
    expect(JSON.parse(text('palette.json'))).not.toHaveProperty('origin');
    expect([...files['groups.csv'].slice(0,3)]).toEqual([239,187,191]);
    expect(text('groups.csv')).toContain('"对照,甲"');
    expect(text('groups.csv')).toContain("'@实验 🧪");
    expect(text('swatches.svg')).toContain(recipe.colors[0]);
    expect(text('legend.svg')).toContain('对照,甲');
    expect(text('palette-sources.txt')).toContain('ColorBrewer 2.0');
    expect(text('palette-sources.txt')).toContain('Permission to use, copy, modify');
    expect(text('studio_matplotlib.py')).toContain(recipe.colors[0]);
    expect(text('studio_ggplot2.R')).toContain('对照,甲');
    expect(text('studio_colororder.m')).toContain('colororder(');
    expect(text('studio_origin.pal')).toContain('JASC-PAL');
    expect(text('studio_prism.tsv')).toContain('对照,甲');
  });

  it('rebases portable JSON to current colours without mutating the working recipe', async () => {
    const oldColour = '#FEEDBA';
    const recipe = readRecipe({
      colors: ['#111111', '#222222', '#333333'],
      adjustmentBase: [oldColour, '#222222', '#333333'],
      adjustments: { ...neutralAdjustments, hue: 12, chroma: 8, retention: 40 },
      settings: { widthMm: 180, legend: 'top' },
    });
    const before = structuredClone(recipe);
    const { files, text, manifest } = await unpack(await createPaperPackage(recipe, packet('demo'), { includeChart: false }));
    const portable = JSON.parse(text('palette.json'));
    const restored = importWork(text('palette.json'), 'qualitative').recipe;

    expect(recipe).toEqual(before);
    expect(manifest.colors).toEqual(recipe.colors);
    expect(portable).toMatchObject({
      colors: recipe.colors,
      adjustmentBase: recipe.colors,
      adjustments: neutralAdjustments,
      groups: recipe.groups,
      settings: recipe.settings,
    });
    expect(restored).toEqual(readRecipe({ ...recipe, adjustmentBase: recipe.colors, adjustments: neutralAdjustments }));
    expect(Object.values(files).map(bytes => strFromU8(bytes)).join('\n')).not.toContain(oldColour);
  });

  it.each([false, true])('excludes all local plots unless explicitly selected, even with simulation=%s', async includeSimulation => {
    const source = packet('xy');
    const recipe = { ...readRecipe({}), origin: { name: 'PRIVATE-PREVIOUS' }, sourceOrigin: 'PRIVATE-HISTORY', filename: 'PRIVATE.csv' };
    const { files, text, manifest } = await unpack(await createPaperPackage(recipe, source, { includeSimulation }));
    expect(source.render).not.toHaveBeenCalled();
    expect(manifest).toMatchObject({ source: 'xy', figures: [] });
    expect(Object.keys(files).filter(path => path.startsWith('figure-'))).toEqual([]);
    for (const path of Object.keys(files)) expect(text(path)).not.toContain('PRIVATE');
  });

  it('freezes the recipe, explicit XY permission, renderer and mode at click time', async () => {
    const recipe = readRecipe({});
    const expected = structuredClone(recipe);
    const source = packet('xy');
    const archive = createPaperPackage(recipe, source, { includeChart: true, includeSimulation: true, software: 'python' });
    recipe.colors[0] = '#112233';
    recipe.groups[0].name = '下一组';
    Object.assign(source, packet('demo'), { mode: 'grayscale' });
    const { files, text, manifest } = await unpack(await archive);
    expect(manifest).toMatchObject({ source: 'xy', previewMode: 'deuteranopia', colors: expected.colors, groups: expected.groups });
    expect(text('figure-xy-normal.svg')).toContain('xy-normal');
    expect(text('figure-xy-deuteranopia.svg')).toContain('xy-deuteranopia');
    expect(files).not.toHaveProperty('studio_ggplot2.R');
    expect(files).not.toHaveProperty('studio_colororder.m');
    expect(source.render).not.toHaveBeenCalled();
  });

  it('keeps package ticks consistent when the caller edits its array during an asynchronous figure render', async () => {
    const recipe = readRecipe({ kind: 'sequential', count: 3, scale: { min: 0, max: 100, ticks: [0, 50, 100] } });
    let finishRender!: (svg: string) => void;
    const figure = new Promise<string>(resolve => { finishRender = resolve; });
    const source: PaperPacket = { source: 'demo', batch: 1, mode: 'normal', render: () => figure };
    const archive = createPaperPackage(recipe, source, { software: 'origin', includeChart: true });
    recipe.scale.ticks[1] = 60;
    finishRender('<svg>synthetic snapshot</svg>');
    const { text, manifest } = await unpack(await archive);
    expect(JSON.parse(text('palette.json')).scale.ticks).toEqual([0, 50, 100]);
    expect(manifest.scale.ticks).toEqual([0, 50, 100]);
  });

  it('uses the effective correlation scale while retaining the editable field range', async () => {
    const recipe = readRecipe({ kind: 'diverging', chartKind: 'correlation', scale: { min: -3, max: 12, center: 0 } });
    const source = packet('demo');
    const { files, text } = await unpack(await createPaperPackage(recipe, source, { includeChart: false, software: 'matlab' }));
    expect(source.render).not.toHaveBeenCalled();
    expect(text('studio_colormap.m')).toContain('clim([-1 1])');
    expect(files).not.toHaveProperty('studio_colororder.m');
    expect(text('scale.csv')).toContain('1,-1,Control point');
    expect(importWork(text('palette.json'), 'diverging').recipe).toEqual(recipe);
  });
});
