// @vitest-environment jsdom
import { strFromU8, unzipSync } from 'fflate';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { preferencesKey, savedPalettesKey } from '../src/studio-model';
import * as ui from '../src/ui';
import { installBrowserLock } from './library-browser';

let host: HTMLDivElement;
let root: Root;

function find<ElementType extends Element = HTMLElement>(selector: string) {
  const target = host.querySelector<ElementType>(selector);
  if (!target) throw new Error(`找不到 ${selector}`);
  return target;
}

async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find(node => (node.ariaLabel || node.textContent?.trim()) === label);
  expect(button?.disabled, label).toBe(false);
  await act(async () => button!.click());
}

async function input(label: string, value: string) {
  const target = find<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`);
  const prototype = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function select(selector: string, value: string) {
  if (selector === '#export-format' && !find<HTMLDetailsElement>('.result-panel').open) await click('导出');
  const target = find<HTMLSelectElement>(selector);
  await act(async () => {
    target.value = value;
    expect(target.value).toBe(value);
    target.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function applyTable(values: string, axis: string) {
  await click(host.querySelector('[aria-label="管理实验数据"]') ? '管理实验数据' : '导入实验数据');
  await input('粘贴实验数据', values);
  await click('预览数据');
  await input('X 轴标题', axis);
  await click('应用数据');
  expect(find('.chart-paper svg').textContent).toContain(axis);
}

function expectDemo() {
  expect(find('.chart-paper svg title').textContent).toContain('演示数据');
  expect(host.querySelector('[aria-label="管理实验数据"]')).toBeNull();
}

beforeEach(async () => {
  localStorage.clear();
  installBrowserLock();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(App)));
  await act(async () => vi.dynamicImportSettled());
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('XY sessions in the studio', () => {
  it('sizes only isolated observations after hiding line markers on measured data', async () => {
    await applyTable('t,A,B\n0,1,3\n1,,4\n2,2,5', 'time');
    await act(async () => find<HTMLButtonElement>('.paper-options').click());
    await act(async () => vi.dynamicImportSettled());
    await select('[aria-label="点形"]', 'none');
    const symbols = () => find('dialog [data-group-index="0"][data-group] [data-isolated]').getAttribute('d');
    const initial = symbols();
    expect(initial?.match(/M/g)).toHaveLength(2);
    expect(host.querySelector('dialog [data-group-index="1"][data-group] [data-isolated]')).toBeNull();
    expect(host.querySelectorAll('dialog [data-for-isolated]')).toHaveLength(2);
    await input('孤立点', '7');
    expect(symbols()).not.toBe(initial);
    await select('[aria-label="点形"]', 'square');
    expect(host.querySelector('dialog [data-for-isolated], dialog [data-isolated]')).toBeNull();
  });

  it('requires renewed mapping confirmation and clears legend counts after a column swap', async () => {
    const ambiguous = 'x,Control  group,Control group\n0,1,3\n1,,4\n2,2,5';
    await click('导入实验数据');
    await input('粘贴实验数据', ambiguous);
    await click('预览数据');

    const confirmation = () => find<HTMLInputElement>('[aria-label="已核对列与实验组对应关系"]');
    const countOption = () => find<HTMLInputElement>('[aria-label="图例显示每组 n"]');
    const applyButton = () => [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '应用数据')!;
    expect(confirmation().checked).toBe(false);
    expect(applyButton().disabled).toBe(true);
    expect(find('.xy-map').textContent).toContain('列名');

    await act(async () => confirmation().click());
    await act(async () => countOption().click());
    expect(applyButton().disabled).toBe(false);
    expect(countOption().checked).toBe(true);

    await select('[aria-label="第 2 列对应实验组"]', 'group-02');
    expect(confirmation().checked).toBe(false);
    expect(applyButton().disabled).toBe(true);
    expect(countOption().checked).toBe(false);

    await act(async () => confirmation().click());
    await click('应用数据');
    const svg = find('.chart-paper svg');
    expect(svg.textContent).not.toContain('n =');
    expect(find('.chart-paper [data-group="group-01"] path').getAttribute('d')).toContain('L');
  });

  it('retains a reviewed ambiguous binding on reopen but requires review again after remapping', async () => {
    const confirmation = () => find<HTMLInputElement>('[aria-label="已核对列与实验组对应关系"]');
    const applyButton = () => [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '应用数据')!;
    await click('导入实验数据');
    await input('粘贴实验数据', 'x,Café,Cafe\u0301\n0,1,3\n1,,4\n2,2,5');
    await click('预览数据');
    await act(async () => confirmation().click());
    await click('应用数据');
    const original = find('.chart-paper [data-group="group-02"] path').getAttribute('d');

    await click('管理实验数据');
    await input('X 轴单位', 's');
    expect(applyButton().disabled).toBe(false);
    await select('[aria-label="第 2 列对应实验组"]', 'group-02');
    expect(applyButton().disabled).toBe(true);
    expect(confirmation().checked).toBe(false);
    await act(async () => confirmation().click());
    await click('应用数据');
    expect(find('.chart-paper [data-group="group-01"] path').getAttribute('d')).toBe(original);
    expect(find('.chart-paper svg').textContent).toContain('X (s)');
  });

  it('carries the explicitly enabled observed counts into the selected figures only, until a replacement', async () => {
    const download = vi.spyOn(ui,'download').mockImplementation(()=>{});
    await applyTable('x,private-1,private-2\n0,1,2\n1,,4\n2,3,6','X');
    expect(find('.chart-paper svg').textContent).not.toContain('n =');
    await click('管理实验数据');
    await act(async () => find<HTMLInputElement>('[aria-label="图例显示每组 n"]').click());
    await click('应用数据');
    await click('反转');
    await click('放大图表');
    expect(find('dialog svg desc').textContent).toContain('组 B (n = 3)，组 A (n = 2)');
    await click('关闭');
    await click('SVG');
    const single = await download.mock.calls[0][0].text();
    expect(single).toContain('组 A (n = 2)');
    expect(single).not.toContain('private-');
    await click('导出');
    await click('下载论文配色包 ZIP');
    await act(async () => vi.dynamicImportSettled());
    const omitted = unzipSync(new Uint8Array(await download.mock.calls[1][0].arrayBuffer()));
    expect(Object.values(omitted).map(bytes => strFromU8(bytes)).join('')).not.toMatch(/showXYCounts|有效观测点数|private-/);
    await act(async () => find<HTMLInputElement>('.paper-package-options input').click());
    await click('下载论文配色包 ZIP');
    await act(async () => vi.dynamicImportSettled());
    const withChart = unzipSync(new Uint8Array(await download.mock.calls[2][0].arrayBuffer()));
    expect(strFromU8(withChart['figure-xy-normal.svg'])).toContain('组 B (n = 3)，组 A (n = 2)');
    await applyTable('x,other1,other2\n1,2,3','X');
    expect(find('.chart-paper svg').textContent).not.toContain('n =');
    expect(find<HTMLInputElement>('.paper-package-options input').checked).toBe(false);
  });

  it('resets a comparison to the opening colours on the same measured curves and keeps one-step undo', async () => {
    await applyTable('x,A,B,C\n0,1,2,3\n1,2,1,4', 'axis-comparison');
    const swatches = () => [...host.querySelectorAll('.editor-color-value')].map(node => node.textContent);
    const path = () => find('.chart-paper [data-group="group-02"] path').getAttribute('d');
    const original = swatches();
    const measured = path();
    await click('聚焦色对');
    await click('加深');
    const darker = swatches();
    await click('方案对比');
    await act(async () => vi.dynamicImportSettled());
    await select('[aria-label="方案 B"]', 'set2');
    await click('采用方案 B');
    const candidate = swatches();
    expect(candidate).not.toEqual(original);
    await click('查看调整前');
    expect(find('.chart-paper [data-group="group-02"] path').getAttribute('stroke')).toBe(darker[1]);
    await click('重置');
    expect(swatches()).toEqual(original);
    expect(find('.chart-paper svg').textContent).toContain('axis-comparison');
    expect(path()).toBe(measured);
    expect(host.querySelector('.duo-inspection')).not.toBeNull();
    await click('撤销');
    expect(swatches()).toEqual(candidate);
    expect(path()).toBe(measured);
  });

  it('does not offer opening colours by recycled group number, even after a reload', async () => {
    await applyTable('x,A,B,C\n0,1,2,3\n1,2,1,4', 'axis-first');
    await act(async () => find<HTMLButtonElement>('.editor-color:last-child .editor-color-select').click());
    await click('删除');
    await click('＋ 添加');
    await click('实验组设置');
    await input('实验组 3 名称', '新样品');
    await click('应用组名');
    await click('加深');
    expectDemo();
    const checkChoices = async () => {
      await click('方案对比');
      await act(async () => vi.dynamicImportSettled());
      expect(find('[aria-label="方案 B"]').textContent).not.toContain('打开时的配色');
      await click('关闭');
    };
    await checkChoices();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(createElement(App)));
    await act(async () => vi.dynamicImportSettled());
    expect(find('.editor-color:last-child').textContent).toContain('新样品');
    await checkChoices();
    await click('重置');
    expect(find('.editor-color:last-child').textContent).toContain('组 C');
    expectDemo();
  });

  it('drops local curves on undo and redo across a replacement with an identical recipe', async () => {
    await applyTable('time,A,B\n0,1,3\n1,2,4', 'axis-first');
    await select('#export-format', 'json');
    const recipe = JSON.parse(find('.export-preview').textContent!);
    expect(recipe.groups).toHaveLength(2);
    const include = find<HTMLInputElement>('.paper-package-options input');
    await act(async () => include.click());
    expect(include.checked).toBe(true);
    await applyTable('time,A,B\n0,4,2\n1,3,1', 'axis-second');
    expect(JSON.parse(find('.export-preview').textContent!)).toEqual(recipe);
    expect(find<HTMLInputElement>('.paper-package-options input').checked).toBe(false);
    await click('撤销');
    expectDemo();
    expect(JSON.parse(find('.export-preview').textContent!)).toEqual(recipe);
    await click('重做');
    expectDemo();
    expect(JSON.parse(find('.export-preview').textContent!)).toEqual(recipe);
  });

  it('does not revive a removed series when its ID returns through insertion or undo', async () => {
    await applyTable('time,A,B,C\n0,1,3,5\n1,2,4,6', 'axis-deleted');
    const third = '.chart-paper [data-group="group-03"]';
    expect(host.querySelector(third)).not.toBeNull();
    await act(async () => find<HTMLButtonElement>('.editor-color:last-child .editor-color-select').click());
    await click('删除');
    expect(host.querySelector(third)).toBeNull();
    expectDemo();
    await click('＋ 添加');
    expect(host.querySelector(third)).not.toBeNull();
    expectDemo();
    await click('撤销');
    await click('撤销');
    expect(host.querySelector(third)).not.toBeNull();
    expectDemo();
  });

  it('retains the table through compatible chart changes but discards it after an unrelated chart', async () => {
    const selector = '[aria-label="预览图型"]';
    await applyTable('time,A,B\n0,1,3\n1,2,4', 'axis-shared');
    await select(selector, 'scatter');
    expect(find('.chart-paper [data-panel="scatter"]').textContent).toContain('axis-shared');
    await click('撤销');
    expect(find('.chart-paper [data-panel="line"]').textContent).toContain('axis-shared');
    await select(selector, 'xrd');
    expectDemo();
    await click('撤销');
    expectDemo();
    await select(selector, 'scatter');
    expectDemo();
  });

  it('keeps the current table when undoing a data panel chart change and skips axis edits in history', async () => {
    await applyTable('x,a,b\n0,1,2\n1,3,4', 'first-axis');
    const path = find('.chart-paper [data-group="group-01"] path').getAttribute('d');
    await click('聚焦色对');
    await click('管理实验数据');
    await select('[aria-label="本机数据图型"]', 'scatter');
    await click('应用数据');
    expect(find('.chart-paper [data-panel="scatter"]').textContent).toContain('first-axis');
    await click('管理实验数据');
    await input('X 轴标题', 'time');
    await input('X 轴单位', 'min');
    await click('应用数据');
    await click('撤销');
    expect(find('.chart-paper [data-panel="line"]').textContent).toContain('time (min)');
    expect(find('.chart-paper [data-group="group-01"] path').getAttribute('d')).toBe(path);
    expect(host.querySelector('.duo-inspection')).not.toBeNull();
    await click('重做');
    expect(find('.chart-paper [data-panel="scatter"]').textContent).toContain('time (min)');
    await click('撤销');
    await click('撤销');
    expectDemo();
  });

  it('starts a separate batch when reassigning the same columns to different groups', async () => {
    await applyTable('x,a,b\n0,1,2\n1,3,4', 'axis-reassigned');
    await click('导出');
    const path = find('.chart-paper [data-group="group-02"] path').getAttribute('d');
    const include = find<HTMLInputElement>('.paper-package-options input');
    await act(async () => include.click());
    await click('管理实验数据');
    await select('[aria-label="第 2 列对应实验组"]', 'group-02');
    await click('应用数据');
    expect(find('.chart-paper [data-group="group-01"] path').getAttribute('d')).toBe(path);
    expect(find<HTMLInputElement>('.paper-package-options input').checked).toBe(false);
    await click('撤销');
    expectDemo();
    await click('重做');
    expectDemo();
  });

  it('keeps the same measured path in the legend, zoom, paper preview, comparison and opted-in SVGs', async () => {
    const download = vi.spyOn(ui, 'download').mockImplementation(() => {});
    await applyTable('private-time,private-a,private-b,private-c\n0,0.857193264,2,5\n1,,3,6\n2,7,3,7', 'axis-visible');
    const series = '[data-group="group-01"] path';
    const path = find(`.chart-paper ${series}`).getAttribute('d');
    expect(path?.match(/M/g)).toHaveLength(2);
    await click('实验组设置');
    await input('实验组 1 名称', '对照');
    await click('应用组名');
    await click('反转');
    const checkFigure = (figure: ParentNode) => {
      const legend = figure.querySelector('[data-layer="legend"] [data-group-index="2"]');
      expect(legend?.querySelector('title')?.textContent).toBe('对照');
      expect(legend?.querySelector('path')?.getAttribute('stroke')).toBe(figure.querySelector(series)?.getAttribute('stroke'));
      expect(figure.querySelector(series)?.getAttribute('d')).toBe(path);
    };
    await click('放大图表');
    checkFigure(find('dialog .chart-preview svg'));
    await click('关闭');
    await act(async () => find<HTMLButtonElement>('.paper-options').click());
    await act(async () => vi.dynamicImportSettled());
    checkFigure(find('dialog .chart-preview svg'));
    await click('关闭');
    await click('方案对比');
    await act(async () => vi.dynamicImportSettled());
    const candidates = host.querySelectorAll('dialog .chart-preview svg');
    expect(candidates).toHaveLength(3);
    candidates.forEach(checkFigure);
    await click('采用方案 B');
    checkFigure(find('.chart-paper svg'));
    await select('[aria-label="视觉模式"]', 'grayscale');
    await click('聚焦色对');
    await click('导出');
    const [include, simulation] = host.querySelectorAll<HTMLInputElement>('.paper-package-options input');
    await act(async () => include.click());
    await act(async () => simulation.click());
    await click('下载论文配色包 ZIP');
    await act(async () => vi.dynamicImportSettled());
    const files = unzipSync(new Uint8Array(await download.mock.calls[0][0].arrayBuffer()));
    for (const mode of ['normal', 'grayscale']) {
      const svg = strFromU8(files[`figure-xy-${mode}.svg`]);
      expect(svg).toContain('axis-visible');
      expect(svg).not.toMatch(/private-|0\.857193264|pair-focused|drop-shadow/);
      checkFigure(new DOMParser().parseFromString(svg, 'image/svg+xml'));
    }
  });

  it('keeps private source fields out of preferences, saved palettes, backups, JSON and default ZIP', async () => {
    const download = vi.spyOn(ui, 'download').mockImplementation(() => {});
    const table = 'private-time,private-a,private-b\n0,0.857193264,5\n1,2,3';
    await click('导入实验数据');
    const upload = find<HTMLInputElement>('[aria-label="选择实验数据文件"]');
    Object.defineProperty(upload, 'files', { value: [new File([table], 'private-source.csv')] });
    await act(async () => { upload.dispatchEvent(new Event('change', { bubbles: true })); });
    await input('X 轴标题', 'private-axis');
    await input('Y 轴单位', 'private-unit');
    await click('应用数据');
    expect(find('.chart-paper svg').textContent).toContain('private-axis');
    await click('保存');
    await click('保存方案');
    await select('#export-format', 'json');
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    const preferences = localStorage.getItem(preferencesKey)!;
    const library = localStorage.getItem(savedPalettesKey)!;
    const json = find('.export-preview').textContent!;
    expect(JSON.parse(preferences).recipe.groups).toHaveLength(2);
    expect(JSON.parse(library)).toHaveLength(1);
    expect(JSON.parse(json).groups).toHaveLength(2);
    await click('我的配色');
    await click('备份全部');
    const backup = await download.mock.calls[0][0].text();
    expect(JSON.parse(backup).palettes).toHaveLength(1);
    await click('关闭');
    await click('下载论文配色包 ZIP');
    await act(async () => vi.dynamicImportSettled());
    const files = unzipSync(new Uint8Array(await download.mock.calls[1][0].arrayBuffer()));
    expect(JSON.parse(strFromU8(files['manifest.json']))).toMatchObject({ source: 'xy', figures: [] });
    expect(Object.keys(files).some(path => path.startsWith('figure-'))).toBe(false);
    for (const content of [preferences, library, json, backup, ...Object.values(files).map(bytes => strFromU8(bytes))]) {
      expect(content).not.toMatch(/private-|0\.857193264/);
    }
    await click('我的配色');
    await click('载入');
    expectDemo();
  });

  it('freezes the chart and the user’s data choice even if the active figure changes immediately after clicking ZIP', async () => {
    const download = vi.spyOn(ui, 'download').mockImplementation(() => {});
    await applyTable('time,X1,X2\n0,2,1\n3,1,6', 'fixed-axis');
    await click('导出');
    await select('[aria-label="视觉模式"]', 'grayscale');
    const [include, simulation] = host.querySelectorAll<HTMLInputElement>('.paper-package-options input');
    await act(async () => include.click());
    await act(async () => simulation.click());
    const chart = find<HTMLSelectElement>('[aria-label="预览图型"]');
    act(() => {
      find<HTMLButtonElement>('.paper-package > button').click();
      chart.value = 'xrd';
      chart.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expectDemo();
    expect(chart.value).toBe('xrd');
    await act(async () => vi.dynamicImportSettled());
    expect(download).toHaveBeenCalledTimes(1);
    const files = unzipSync(new Uint8Array(await download.mock.calls[0][0].arrayBuffer()));
    expect(JSON.parse(strFromU8(files['manifest.json']))).toMatchObject({ chartKind: 'line', source: 'xy', previewMode: 'grayscale' });
    for (const mode of ['normal', 'grayscale']) {
      expect(strFromU8(files[`figure-xy-${mode}.svg`])).toContain('fixed-axis');
    }
  });

  it('clears the simulation choice when the local figure is excluded or the preview returns to normal', async () => {
    await applyTable('t,A,B\n0,1,2\n1,3,4', 'visible-axis');
    await click('导出');
    const mode = '[aria-label="视觉模式"]';
    const [figure, simulation] = host.querySelectorAll<HTMLInputElement>('.paper-package-options input');
    await select(mode, 'grayscale');
    await act(async () => figure.click());
    await act(async () => simulation.click());
    expect(simulation.checked).toBe(true);
    await act(async () => figure.click());
    expect(simulation.disabled).toBe(true);
    expect(simulation.checked).toBe(false);
    await act(async () => figure.click());
    expect(simulation.checked).toBe(false);
    await act(async () => simulation.click());
    await select(mode, 'normal');
    expect(simulation.checked).toBe(false);
    await select(mode, 'grayscale');
    expect(simulation.checked).toBe(false);
  });

  it('exports the original and simulated colours separately while looking at the previous adjustment', async () => {
    const download = vi.spyOn(ui, 'download').mockImplementation(() => {});
    await applyTable('t,s1,s2\n0,1,4\n1,2,5', 'visible-axis');
    const strokes = (dom: ParentNode) => [...dom.querySelectorAll('[data-group]')].map(g => g.querySelector('path')!.getAttribute('stroke'));
    const initial = strokes(find('.chart-paper'));
    await click('加深');
    const previous = strokes(find('.chart-paper'));
    const marker = find<HTMLButtonElement>('[aria-label="色环选择颜色 1"]');
    for (const type of ['keydown','keyup']) {
      await act(async () => marker.dispatchEvent(new KeyboardEvent(type, { key: 'ArrowRight', shiftKey: true, bubbles: true })));
    }
    const current = strokes(find('.chart-paper'));
    expect(previous).not.toEqual(initial);
    expect(current).not.toEqual(previous);
    await click('查看调整前');
    expect(strokes(find('.chart-paper'))).toEqual(previous);
    await select('[aria-label="视觉模式"]', 'grayscale');
    const simulated = strokes(find('.chart-paper'));
    expect(simulated).not.toEqual(previous);
    await click('原色 SVG');
    await act(async () => vi.dynamicImportSettled());
    await click('模拟 SVG');
    const svg = async (i: number) => new DOMParser().parseFromString(await download.mock.calls[i][0].text(), 'image/svg+xml');
    expect(strokes(await svg(0))).toEqual(previous);
    expect(strokes(await svg(1))).toEqual(simulated);
    expect(strokes(find('.chart-paper'))).toEqual(simulated);
    await click('查看当前方案');
    await select('[aria-label="视觉模式"]', 'normal');
    expect(strokes(find('.chart-paper'))).toEqual(current);
    await click('撤销');
    expect(strokes(find('.chart-paper'))).toEqual(previous);
  });
});
