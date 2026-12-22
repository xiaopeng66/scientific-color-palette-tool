// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { getPaletteInterpolation } from '../src/color-engine';
import { disciplineOptions, getContinuousColor, getPaletteColors, getPaletteDefinition, listPalettes, recommendPalettes } from '../src/palette-library';
import { Resources, Sidebar, Sources } from '../src/StudioResources';
import { presetCandidate, readRecipe, type Recipe } from '../src/studio-model';
import * as ui from '../src/ui';

describe('bundled scientific palettes', () => {
  it.each(['rd-bu', 'twilight'])('enforces the three-stop minimum for %s for both sample APIs', id => {
    expect(getPaletteColors(id, 2)).toBeNull();
    expect(getPaletteInterpolation(id, 2)).toEqual([]);
    expect(getPaletteColors(id, 3)).toHaveLength(3);
    expect(getPaletteInterpolation(id, 3)).toHaveLength(3);
  });

  it('keeps known sRGB values from Matplotlib, cmcrameri and Paul Tol', () => {
    expect(getPaletteColors('coolwarm', 3)).toEqual(['#3B4CC0', '#DDDCDC', '#B40426']);
    expect(getPaletteColors('batlow', 3)).toEqual(['#011959', '#828231', '#FACCFA']);
    expect(getPaletteColors('tol-bright', 7)).toEqual(['#4477AA', '#EE6677', '#228833', '#CCBB44', '#66CCEE', '#AA3377', '#BBBBBB']);
    expect(getPaletteColors('tol-bright', 8)).toBeNull();
  });

  it('preserves the published High Contrast and Seaborn Dark sets in their original order', () => {
    expect(getPaletteColors('tol-high-contrast', 5)).toEqual(['#000000', '#004488', '#BB5566', '#DDAA33', '#FFFFFF']);
    expect(getPaletteColors('tol-high-contrast', 6)).toBeNull();
    expect(getPaletteColors('seaborn-dark', 10)).toEqual([
      '#001C7F', '#B1400D', '#12711C', '#8C0800', '#591E71', '#592F0D', '#A23582', '#3C3C3C', '#B8850A', '#006374',
    ]);
    expect(getPaletteColors('seaborn-dark', 11)).toBeNull();
  });

  it('retains all twenty tab20 source colors while limiting editable prefixes to twelve', () => {
    const tab20 = [
      '#1F77B4', '#AEC7E8', '#FF7F0E', '#FFBB78', '#2CA02C', '#98DF8A', '#D62728', '#FF9896', '#9467BD', '#C5B0D5',
      '#8C564B', '#C49C94', '#E377C2', '#F7B6D2', '#7F7F7F', '#C7C7C7', '#BCBD22', '#DBDB8D', '#17BECF', '#9EDAE5',
    ];
    expect(getPaletteDefinition('tableau20')).toMatchObject({ colors: tab20, maxColors: 12, version: 'Matplotlib 3.10.9' });
    expect(getPaletteColors('tableau20', 2)).toEqual(tab20.slice(0, 2));
    expect(getPaletteColors('tableau20', 12)).toEqual(tab20.slice(0, 12));
    expect(getPaletteColors('tableau20', 13)).toBeNull();
    expect(getPaletteColors('tableau20', 20)).toBeNull();
  });

  it('has unique IDs, provenance and usable samples for every published resource', () => {
    const catalog = listPalettes();
    expect(new Set(catalog.map(p => p.id)).size).toBe(catalog.length);
    expect(catalog.filter(p => p.collection === 'classic').length).toBeGreaterThanOrEqual(44);
    expect(catalog.filter(p => p.collection === 'original').length).toBeGreaterThanOrEqual(9);
    for (const p of catalog) {
      expect([p.license, p.version, p.attribution, p.source, p.description].every(text => text.trim().length > 0)).toBe(true);
      expect(p.sourceUrl).toMatch(p.collection === 'classic' ? /^https:\/\// : /^\/palette-sources\.txt$/);
      const colors = getPaletteColors(p.id, p.maxColors ?? 12)!;
      expect(new Set(colors).size, p.name).toBe(p.maxColors ?? 12);
      expect(colors.every(c => /^#[0-9A-F]{6}$/.test(c))).toBe(true);
    }
  });

  it('closes the continuous cycle but leaves the terminal bin out of discrete samples', () => {
    const twilight = getPaletteColors('twilight', 4)!;
    expect([twilight[0], twilight[2]]).toEqual(['#E2D9E2', '#2F1436']);
    expect(listPalettes('cyclic').length).toBeGreaterThanOrEqual(4);
    for (const p of listPalettes('cyclic')) {
      const colors = getPaletteColors(p.id, 8)!;
      expect(getContinuousColor(p.id, 1)).toBe(colors[0]);
      expect(getContinuousColor(p.id, .875)).toBe(colors[7]);
      expect(colors[7]).not.toBe(colors[0]);
    }
  });

  it('offers each discipline all four data types and ranks recommendations by chart and capacity', () => {
    expect(disciplineOptions).toHaveLength(10);
    for (const { id } of disciplineOptions) {
      for (const kind of ['qualitative', 'sequential', 'diverging', 'cyclic'] as const) {
        const options = recommendPalettes(kind, id, 'line', 5);
        expect(options.length).toBeGreaterThan(0);
        expect(options.every(p => p.kind === kind && p.disciplines.includes(id))).toBe(true);
      }
    }
    expect(recommendPalettes('qualitative', 'materials', 'xrd', 5)[0].id).toBe('studio-ink');
    expect(recommendPalettes('sequential', 'energy', 'temperature', 7)[0].id).toBe('inferno');
    const large = recommendPalettes('qualitative', 'optics', 'line', 12);
    expect(large.length).toBeGreaterThan(0);
    expect(large.every(p => getPaletteColors(p.id, 12)?.length === 12)).toBe(true);
  });
});

describe('paired resource candidate cache', () => {
  const pairedColors = ['#1B9E77', '#00533C', '#7570B3', '#BCBAF0', '#66A61E', '#345C00'];
  const paired = readRecipe({ colors: pairedColors, relation: 'paired' });
  const inversions = pairedColors.map((_, index) => pairedColors[index ^ 1]);
  const changes: [string, Recipe, Recipe][] = [
    ['relationship', readRecipe({ colors: pairedColors, relation: 'equal' }), paired],
    ['current colors', paired, { ...paired, colors: inversions }],
    ['role assignment', paired, { ...paired, groups: [paired.groups[0], paired.groups[2], paired.groups[1], ...paired.groups.slice(3)] }],
  ];

  it.each(changes)('refreshes the same sidebar when the %s changes', (_name, before, after) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const render = (recipe: Recipe) => act(() => root.render(createElement(Sidebar, {
      recipe, discipline: 'general', setDiscipline: vi.fn(), choose: vi.fn(), browse: vi.fn(), importFile: vi.fn(),
    })));
    const preview = () => [...host.querySelectorAll<HTMLButtonElement>('.palette-list button')]
      .find(node => node.textContent?.includes('Set3'))!.querySelectorAll<HTMLElement>('.mini-strip i');
    const cssColors = (recipe: Recipe) => presetCandidate('set3', recipe).colors!.map(color => {
      const sample = document.createElement('i');
      sample.style.backgroundColor = color;
      return sample.style.backgroundColor;
    });
    try {
      render(before);
      expect([...preview()].map(node => node.style.backgroundColor)).toEqual(cssColors(before));
      expect(cssColors(after)).not.toEqual(cssColors(before));
      render(after);
      expect([...preview()].map(node => node.style.backgroundColor)).toEqual(cssColors(after));
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });
});

it('explains an empty palette search and clears filters to recover the resource list', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const setDiscipline = vi.fn();
  try {
    act(() => root.render(createElement(Resources, {
      recipe: readRecipe({}), discipline: 'general', setDiscipline, choose: vi.fn(),
    })));
    const search = host.querySelector<HTMLInputElement>('[aria-label="搜索色板"]')!;
    const type = host.querySelector<HTMLSelectElement>('[aria-label="色板类型"]')!;
    act(() => {
      type.value = 'cyclic';
      type.dispatchEvent(new Event('change', { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, '不存在的科研色板-qa');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('.resource-grid article')).toHaveLength(0);
    expect(host.querySelector('[role="status"]')!.textContent).toContain('共 0 套');
    expect(host.querySelector('.resource-empty')!.textContent).toContain('没有找到符合条件的色板');
    const clear = [...host.querySelectorAll('button')].find(button => button.textContent === '清除筛选')!;
    act(() => clear.click());
    expect(search.value).toBe('');
    expect(type.value).toBe('');
    expect(setDiscipline).toHaveBeenCalledWith('general');
    expect(host.querySelector('.resource-empty')).toBeNull();
    expect(host.querySelectorAll('.resource-grid article').length).toBeGreaterThan(10);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each(['/', '/scientific-color-palette-tool/'])('resolves original palette source links under the %s website base', basePath => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubEnv('MODE', 'production');
  vi.stubEnv('BASE_URL', basePath);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    act(() => root.render(createElement(Sources, { recipe: readRecipe({ paletteId: 'studio-ink' }) })));
    const source = host.querySelector<HTMLAnchorElement>('a');
    expect(source!.getAttribute('href')).toBe(`${basePath}palette-sources.txt`);
    expect(source!.getAttribute('target')).toBe('_blank');
    expect(source!.hasAttribute('download')).toBe(false);
    expect(getPaletteDefinition('studio-ink')?.sourceUrl).toBe('/palette-sources.txt');
    act(() => root.render(createElement(Resources, {
      recipe: readRecipe({}), discipline: 'general', setDiscipline: vi.fn(), choose: vi.fn(),
    })));
    const links = [...host.querySelectorAll<HTMLAnchorElement>('.resource-grid a')];
    expect(links.some(link => link.getAttribute('href') === `${basePath}palette-sources.txt`)).toBe(true);
    expect(links.some(link => link.getAttribute('href') === 'https://colorbrewer2.org/')).toBe(true);
  } finally {
    act(() => root.unmount());
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

it('offers the embedded source text as a download in standalone mode', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubEnv('MODE', 'standalone');
  const host = document.createElement('div');
  const root = createRoot(host);
  const download = vi.spyOn(ui, 'download').mockImplementation(() => {});
  try {
    const recipe = readRecipe({ paletteId: 'studio-ink' });
    act(() => root.render(createElement(Sources, { recipe })));
    const source = host.querySelector<HTMLAnchorElement>('a[download="palette-sources.txt"]');
    expect(source).not.toBeNull();
    expect(source!.getAttribute('target')).toBeNull();
    const href = source!.getAttribute('href')!;
    expect(href).toMatch(/^data:text\/plain;charset=utf-8,/);
    expect(decodeURIComponent(href.slice(href.indexOf(',') + 1))).toContain('Permission to use, copy, modify');
    expect(getPaletteDefinition(recipe.paletteId)?.sourceUrl).toBe('/palette-sources.txt');
    act(() => source!.click());
    expect(download).toHaveBeenCalledOnce();
    const [blob, fileName] = download.mock.calls[0];
    expect(fileName).toBe('palette-sources.txt');
    expect(await blob.text()).toContain('Permission to use, copy, modify');
  } finally {
    act(() => root.unmount());
    download.mockRestore();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
