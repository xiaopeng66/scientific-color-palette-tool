// @vitest-environment jsdom
import { act, createElement as h, Fragment, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { getPaletteColors } from '../src/palette-library';
import { PaletteDiagnostics } from '../src/PaletteDiagnostics';
import { Compare, Improve } from '../src/Compare';
import { exportMetadata, readRecipe, savedPalettesKey, type Recipe } from '../src/studio-model';
import { getPaletteProofs, type VisionMode } from '../src/accessibility';
import { exportPalette } from '../src/exporters';
import type { PairFocus } from '../src/pair-analysis';
import { useStudio } from '../src/use-studio';
import { usePaletteLibrary } from '../src/use-palette-library';

let host: HTMLDivElement;
let root: Root;
const initial = readRecipe({ kind: 'qualitative', paletteId: 'dark2', count: 5 });

function Harness({ recipe = initial }: { recipe?: Recipe }) {
  const studio = useStudio({ recipe });
  const { r } = studio;
  const [mode, change] = useState<VisionMode>('normal');
  const [focus, set] = useState<PairFocus>();
  const [panel, open] = useState<'improve' | 'compare' | undefined>();
  const library = usePaletteLibrary(panel === 'compare', () => {});
  const shared = { studio, mode, focus, close: () => open(undefined) };
  return h(Fragment, null,
    h(PaletteDiagnostics, { ...shared, colors: r.colors, kind: r.kind, selectedIndex: r.anchorIndex, background: r.settings.background,
      scale: r.scale, improve: () => open('improve'), onSelect: studio.select, onModeChange: change, onFocusPair: set }),
    h('output', null, JSON.stringify(r)),
    h('button', { onClick: () => studio.step('past') }, '撤销'),
    h('button', { onClick: () => open('compare') }, '对比'),
    panel === 'improve' && h(Improve, shared),
    panel === 'compare' && h(Compare, { ...shared, library, discipline: '通用实验' }),
  );
}

const state = () => JSON.parse(host.querySelector('output')!.textContent!) as Recipe;
const click = async (label: string) => {
  const button = [...host.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent) === label);
  expect(button?.disabled, label).toBe(false);
  await act(async () => button!.click());
};

async function waitForProofs(count: number) {
  await act(async () => vi.dynamicImportSettled());
  const deadline = Date.now() + 3000;
  while (host.querySelectorAll('article .duo-proof').length < count && Date.now() < deadline) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 8)); });
  }
  expect(host.querySelectorAll('article .duo-proof')).toHaveLength(count);
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('workbench pair focus', () => {
  async function openWorkbench(other = readRecipe({ kind: 'qualitative', paletteId: 'set2', count: 5 })) {
    localStorage.setItem(savedPalettesKey, JSON.stringify([{ ...other, id: 'other', recipe: other }]));
    await act(async () => root.render(h(App)));
    await act(async () => vi.dynamicImportSettled());
  }

  async function focusNonNearest() {
    expect(host.querySelector('.duo-nearest')?.textContent).toContain('组 A组 E');
    const list = host.querySelector<HTMLDetailsElement>('details.duo-table')!;
    await act(async () => { list.open = true; list.dispatchEvent(new Event('toggle')); });
    const pair = list.querySelector<HTMLButtonElement>('button[aria-label^="跟踪 组 B 与 组 D，"]')!;
    await act(async () => pair.click());
    expect(pair.getAttribute('aria-pressed')).toBe('true');
  }

  it.each([
    ['方案对比', 3, '采用方案 B'],
    ['智能改善', 2, '应用改善'],
  ] as const)('keeps a manually selected non-nearest pair in %s and after applying it', async (panel, count, apply) => {
    await openWorkbench();
    await focusNonNearest();
    await click(panel);
    await waitForProofs(count);
    const tracked = [...host.querySelectorAll('dialog .duo-proof > div:first-child b')];
    expect(tracked.map(node => node.textContent)).toEqual(Array(count).fill('组 B / 组 D'));
    await click(apply);
    expect([...host.querySelectorAll('.pair-actions b')].map(node => node.textContent)).toEqual(['组 B', '组 D']);
  });

  it('clears focus on loading an independent palette with the same group IDs', async () => {
    await openWorkbench();
    await focusNonNearest();
    await click('我的配色');
    await click('载入');
    expect(host.querySelector('.editor-color-value')?.textContent).toBe(getPaletteColors('set2', 5)![0]);
    expect(host.querySelector('.duo-inspection')).toBeNull();
    expect(host.querySelector('.pair-focused')).toBeNull();
  });

  it('opens a smaller saved palette from the library and applies only unlocked same-name matches', async () => {
    const source = readRecipe({ kind: 'qualitative', paletteId: 'set2', count: 3,
      groups: [{ name: '组 D' }, { name: '组 B' }, { name: '独立样品' }] });
    await openWorkbench(source);
    await click('锁定颜色 2');
    const colors = () => [...host.querySelectorAll('.editor-color-value')].map(node => node.textContent);
    const before = colors();
    await click('我的配色');
    await click('对比');
    await waitForProofs(3);
    const selection = host.querySelector<HTMLSelectElement>('dialog [aria-label="方案 B"]')!;
    expect(selection.value).toBe('saved-other');
    expect(selection.selectedOptions[0].textContent).toContain('同名 2/5');
    expect(host.querySelectorAll('dialog .duo-change')[1].textContent).toContain('改动 1 组');
    expect(colors()).toEqual(before);
    await click('采用方案 B');
    expect(colors()).toEqual([before[0], before[1], before[2], source.colors[0], before[4]]);
    await click('撤销');
    expect(colors()).toEqual(before);
  });
});

describe('pair inspection and comparison', () => {
  it.each([[false, '12.8%'], [true, '20.2%']] as const)('uses RdBu arm balance consistently with continuous=%s in diagnostics and all comparison cards', async (continuous, expected) => {
    const recipe = readRecipe({ kind: 'diverging', paletteId: 'rd-bu', count: 4, chartKind: 'heatmap', scale: { continuous } });
    await act(async () => root.render(h(Harness, { recipe })));
    expect(host.querySelector('.diagnostic-metrics')?.textContent).toContain(`两侧偏差${expected}`);
    expect(host.querySelector('.diagnostic-notes')?.textContent).toContain(continuous ? '中性过渡色' : '仅统计各臂内部');
    await click('对比');
    const cards = [...host.querySelectorAll('.compare-grid article')];
    expect(cards).toHaveLength(3);
    for (const card of cards) {
      const select = card.querySelector('select');
      if (select) await act(async () => { select.value = 'rd-bu'; select.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(card.querySelector('.proof-data')?.textContent).toContain(`原色两侧偏差${expected}`);
    }
  });

  it('shows modeled soft-fill contrast for all A/B/C palette proofs', async () => {
    const recipe = readRecipe({
      kind: 'qualitative', paletteId: 'set2', count: 5, chartKind: 'bar',
      settings: { barFill: 'soft', texture: false, background: '#213F7B' },
    });
    const candidateColors = [recipe.colors, getPaletteColors('dark2', 5)!, getPaletteColors('okabe-ito', 5)!];
    const background = recipe.settings.background;
    const views = candidateColors.map(colors => getPaletteProofs(colors, background, { opacity: .5 }));
    await act(async () => root.render(h(Harness, { recipe })));
    await click('查看绿色觉缺失模拟');
    expect(host.querySelector('.diagnostic-fill-row strong')?.textContent).toBe(`${views[0][3].fillContrast!.toFixed(2)} : 1`);
    await click('对比');
    const cards = [...host.querySelectorAll('.compare-grid article')];
    expect(cards).toHaveLength(3);
    for (const [index, value] of ['dark2', 'okabe-ito'].entries()) {
      const select = cards[index + 1].querySelector('select')!;
      await act(async () => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); });
    }
    for (const [index, card] of cards.entries()) {
      const proofs = views[index];
      const simulated = proofs[3];
      const metrics = Object.fromEntries([...card.querySelectorAll('.proof-data dt')].map(label =>
        [label.textContent, label.nextElementSibling?.textContent]));
      expect(metrics).toMatchObject({
        '绿色觉缺失填充主体对比': `${simulated.fillContrast!.toFixed(2)} : 1`,
        '三类色觉最低填充对比': `${Math.min(...proofs.slice(2).map(proof => proof.fillContrast!)).toFixed(2)} : 1`,
        '绿色觉缺失组色最低背景对比': `${simulated.contrast.toFixed(2)} : 1`,
      });
    }
    expect(new Set(views.map(proofs => proofs[3].fillContrast!.toFixed(2))).size).toBeGreaterThan(1);
    const current = state();
    const output = exportPalette(current.colors, 'json', exportMetadata({ recipe: current, origin: recipe }));
    expect(JSON.parse(output)).toMatchObject({ colors: recipe.colors, settings: { barFill: 'soft', texture: false } });
    expect(output).not.toMatch(/fillContrast|fillColors|fillModel|visionFillContrast/);
  });

  it('reports sampled 257-point continuous-ramp metrics in diagnostics and A/B/C proofs', async () => {
    const recipe = readRecipe({ kind: 'sequential', paletteId: 'viridis', count: 5, chartKind: 'heatmap', scale: { continuous: true } });
    await act(async () => root.render(h(Harness, { recipe })));
    const sampleStats = host.querySelector('.ramp-sample-stats')!;
    expect(sampleStats.getAttribute('aria-label')).toBe('连续色标采样色差统计');
    expect(sampleStats.textContent).toContain('实际色标 · 257 点');
    expect(sampleStats.textContent).toContain('ΔE₀₀ 中位数');
    expect(sampleStats.textContent).toContain('P95');
    expect(sampleStats.textContent).toMatch(/相邻色差 CV [\d.]+%/);
    expect(sampleStats.textContent).toContain('重复步数');
    expect(sampleStats.textContent).toContain('最长连续同色');
    await click('对比');
    const cards = [...host.querySelectorAll('.compare-grid article')];
    expect(cards).toHaveLength(3);
    for (const card of cards) {
      const metrics = card.querySelector('.proof-data')!;
      expect(metrics.textContent).toContain('实际色标 ΔE₀₀ 中位数');
      expect(metrics.textContent).toContain('实际色标相邻色差 P95');
      expect(metrics.textContent).toContain('实际色标相邻色差 CV');
      expect(metrics.textContent).toContain('实际色标重复步数 / 最长平台');
    }
  });

  it('omits dense sampling metrics for discrete ramps in diagnostics and comparison', async () => {
    const recipe = readRecipe({ kind: 'sequential', paletteId: 'viridis', count: 5, chartKind: 'heatmap', scale: { continuous: false } });
    await act(async () => root.render(h(Harness, { recipe })));
    expect(host.querySelector('.ramp-sample-stats')).toBeNull();
    await click('对比');
    const cards = [...host.querySelectorAll('.compare-grid .proof-data')];
    expect(cards).toHaveLength(3);
    for (const metrics of cards) {
      expect(metrics.textContent).toContain('相邻色差 CV · 控制点');
      expect(metrics.textContent).not.toContain('实际色标');
    }
  });

  it('keeps the gray C/D comparison visible when the improved closest pair moves to A/E', async () => {
    await act(async () => root.render(h(Harness, {})));
    await click('查看灰度');
    await click('聚焦色对');
    expect(host.querySelector('.duo-inspection')?.textContent).toContain('1.96');
    await click('查看绿色觉缺失模拟');
    expect(host.querySelector('.duo-nearest')?.textContent).toContain('组 B组 E');
    expect(host.querySelector('.duo-inspection')?.textContent).toContain('组 C');
    await click('查看灰度');
    await click('智能改善');
    await waitForProofs(2);
    const [before, after] = host.querySelectorAll('article .duo-proof');
    expect(before.textContent).toContain('组 C / 组 D1.96');
    expect(after.textContent).toContain('组 C / 组 D6.24');
    expect(after.textContent).toContain('组 A / 组 E3.06');
    expect(after.textContent).toContain('改动 4 组');
    expect(state()).toEqual(initial);
    await click('取消');
    expect(state()).toEqual(initial);
  });

  it('makes overlapping marker styles distinct without changing locked colours, then undoes in one operation', async () => {
    const recipe = readRecipe({ ...initial, chartKind: 'scatter', locks: initial.colors.map(() => true), settings: { marker: 'square' } });
    await act(async () => root.render(h(Harness, { recipe })));
    await click('聚焦色对');
    const before = host.querySelector('.diagnostic-metrics')!.textContent;
    await click('区分点形');
    expect(state().settings.marker).toBe('auto');
    expect(state().colors).toEqual(recipe.colors);
    expect(host.querySelector('.diagnostic-metrics')!.textContent).toBe(before);
    expect(host.querySelector('.duo-note')!.textContent).toContain('已有不同点形');
    await click('撤销');
    expect(state()).toEqual(recipe);
  });

  it('can inspect all 66 pairs on a twelve-group plot, including non-nearest selections', async () => {
    const recipe = readRecipe({ kind: 'qualitative', paletteId: 'paired', count: 12 });
    await act(async () => root.render(h(Harness, { recipe })));
    const list = host.querySelector('details.duo-table') as HTMLDetailsElement;
    await act(async () => { list.open = true; list.dispatchEvent(new Event('toggle')); });
    const buttons = [...list.querySelectorAll('button')];
    expect(buttons.length).toBe(66);
    await act(async () => buttons.at(-1)!.click());
    expect(buttons.at(-1)!.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('.duo-inspection')!.textContent).toContain(buttons.at(-1)!.lastChild!.textContent);
    expect(state()).toEqual(recipe);
  });

  it('only applies unique same-name saved colours, even with equal default IDs or a smaller source', async () => {
    const recipe = readRecipe({ ...initial, locks: [false, true] });
    const foreign = readRecipe({ ...initial, colors: getPaletteColors('set2', 3), groups: [
      { id: 'group-01', name: '组 B' }, { id: 'group-02', name: '组 A' }, { id: 'group-03', name: '独立实验' },
    ] });
    const saved = [{ id: 'foreign', name: '旧实验', kind: foreign.kind, colors: foreign.colors, locks: [], recipe: foreign }];
    localStorage.setItem(savedPalettesKey, JSON.stringify(saved));
    await act(async () => root.render(h(Harness, { recipe })));
    await click('对比');
    const selection = host.querySelector<HTMLSelectElement>('[aria-label="方案 B"]')!;
    await act(async () => { selection.value = 'saved-foreign'; selection.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(selection.value).toBe('saved-foreign');
    expect(host.querySelectorAll('article .duo-change')[1].textContent).toContain('改动 1 组');
    await click('采用方案 B');
    expect(state().groups).toEqual(recipe.groups);
    expect(state().colors).toEqual([foreign.colors[1], ...recipe.colors.slice(1)]);
    await click('撤销');
    expect(state()).toEqual(recipe);
  });
});
