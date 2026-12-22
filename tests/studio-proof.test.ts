// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../src/App';

let host: HTMLElement;
let root: Root;
const all = (selector: string) => Array.from(host.querySelectorAll(selector));
const texts = (selector: string) => all(selector).map(el => el.textContent);
const colors = () => texts('.editor-color-value');
const field = (name: string) => host.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${name}"]`)!;
const button = (name: string) => [...host.querySelectorAll('button')].find(b => (b.ariaLabel || b.textContent?.trim()) === name)!;
async function click(name: string) {
  const target = button(name);
  expect(target?.disabled, name).toBe(false);
  await act(async () => target.click());
}
async function select(name: string, value: string) {
  const input = field(name);
  await act(async () => {
    input.value = value;
    expect(input.value).toBe(value);
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function openPaper() {
  await act(async () => host.querySelector<HTMLButtonElement>('.paper-options')!.click());
  await act(async () => { await vi.dynamicImportSettled(); });
}

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(App)));
  await act(async () => { await vi.dynamicImportSettled(); });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('proofs the pre-adjustment figure on matching axes without editing the working palette or its history', async () => {
  const start = colors();
  await click('提亮');
  const changed = colors();
  expect(changed).not.toEqual(start);
  await click('查看调整前');
  await click('同图校样');
  expect(texts('.proof-meta strong')).toEqual(['调整前配色']);
  const [a, b] = all('.proof-sheets svg');
  expect(a.getAttribute('viewBox')).toBe(b.getAttribute('viewBox'));
  expect(texts('.proof-sheets figure:first-child svg text').slice(0, -1)).toEqual(texts('.proof-sheets figure:last-child svg text').slice(0, -1));
  expect(a.outerHTML).toContain(start[0]);
  expect(a.outerHTML).not.toContain(changed[0]);
  expect(texts('.proof-measure b')).toEqual(['组 C', '组 D', '组 C', '组 D']);
  expect(texts('.proof-measure strong')).toEqual(['ΔE₀₀ 27.97', 'ΔE₀₀ 1.96']);
  const original = a.outerHTML;
  for (const mode of ['红色觉缺失', '绿色觉缺失', '蓝黄色觉缺失']) {
    await click(mode);
    expect(texts('.proof-sheets h3')).toEqual(['原色', `${mode}模拟`]);
    expect(all('.proof-sheets svg')[0].outerHTML).toEqual(original);
  }
  await click('关闭');
  expect(field('视觉模式').value).toBe('normal');
  expect(button('查看当前方案').getAttribute('aria-pressed')).toBe('true');
  expect(colors()).toEqual(changed);
  await click('撤销');
  expect(colors()).toEqual(start);
});

it('retains the focused pair when changing simulation and explains what the fill comparison measures', async () => {
  await select('预览图型', 'bar');
  await select('视觉模式', 'protanopia');
  const pair = texts('.duo-nearest .duo-names > span');
  expect(pair).toHaveLength(2);
  await click('聚焦色对');
  await click('同图校样');
  expect(texts('.proof-sheets h3')[1]).toBe('红色觉缺失模拟');
  await click('灰度');
  expect(texts('.proof-measure b')).toEqual([...pair, ...pair]);
  expect(texts('.figure-proof p')[0]).toContain('色差不计填充透明度和纹理');
  await click('关闭');
  expect(field('视觉模式').value).toBe('protanopia');
});

it.each(['scatter', 'prediction', 'residual'])('reports fixed markers and restores distinct shapes in the %s plot and legend together', async kind => {
  await select('预览图型', kind);
  await openPaper();
  await select('点形', 'square');
  await click('应用版式');
  const toggle = host.querySelector<HTMLInputElement>('.chart-tools input')!;
  const first = '.chart-paper [data-group-index="0"]';
  expect(toggle.checked).toBe(false);
  expect(all(`${first} circle`)).toHaveLength(0);
  expect(all(`${first} rect`).length).toBeGreaterThan(1);
  await act(async () => toggle.click());
  expect(toggle.checked).toBe(true);
  expect(all(`${first} circle`).length).toBeGreaterThan(1);
  expect(all(`${first} rect`)).toHaveLength(0);
  expect(all('.chart-paper [data-group-index="1"] rect').length).toBeGreaterThan(1);
  await click('撤销');
  expect(toggle.checked).toBe(false);
  expect(all(`${first} circle`)).toHaveLength(0);
  expect(all(`${first} rect`).length).toBeGreaterThan(1);
});

it('restores automatic dashes in one step without re-enabling hidden line markers', async () => {
  await select('预览图型', 'line');
  await openPaper();
  await select('点形', 'none');
  await select('线型', 'solid');
  await click('应用版式');
  const toggle = host.querySelector<HTMLInputElement>('.chart-tools input')!;
  const dashes = () => all('.chart-paper [data-group-index="1"] path[stroke-dasharray]');
  expect(toggle.checked).toBe(false);
  expect(dashes()).toHaveLength(0);
  await act(async () => toggle.click());
  expect(toggle.checked).toBe(true);
  expect(dashes()).toHaveLength(2);
  expect(all('.chart-paper [data-group] circle')).toHaveLength(0);
  await click('撤销');
  expect(toggle.checked).toBe(false);
  expect(dashes()).toHaveLength(0);
});

it('explains that multi-panel colour differences exclude soft fill and texture effects', async () => {
  await select('预览图型', 'multipanel');
  await openPaper();
  await select('柱填充', 'soft');
  await click('应用版式');
  await click('同图校样');
  expect(all('.proof-sheets [data-panel="errorbar"] rect[fill-opacity="0.5"]')).toHaveLength(2 * colors().length);
  expect(texts('.figure-proof p')[0]).toContain('色差不计填充透明度和纹理');
});

it('uses a sampled ramp only for continuous fields and actual group colors for line plots', async () => {
  await click('连续型');
  await click('同图校样');
  expect(texts('.proof-measure > span')).toEqual(['连续色标','连续色标']);
  expect(all('.proof-sheets figure:first-child .mini-strip i')).toHaveLength(257);
  await click('关闭');
  await select('预览图型', 'line');
  expect(host.textContent).toContain(`检查 ${colors().length} 个离散色阶`);
  await click('同图校样');
  expect(all('.proof-sheets figure:first-child .mini-strip i')).toHaveLength(colors().length);
  expect(texts('.figure-proof p')[0]).toContain('图中各组用色');
});

it('resets only overall adjustments, preserving locks, harmony and one-step undo', async () => {
  await select('联动搭配规则', 'complementary');
  await click('锁定颜色 2');
  const base = colors();
  await click('提亮');
  await click('柔和');
  const adjusted = colors();
  expect(adjusted[1]).toBe(base[1]);
  expect(adjusted).not.toEqual(base);
  await click('整体调整归零');
  expect(colors()).toEqual(base);
  expect(field('联动搭配规则').value).toBe('complementary');
  expect(field('色相跨度').disabled).toBe(true);
  expect(button('整体调整归零').disabled).toBe(true);
  expect(all('.editor-lock')[1].getAttribute('aria-pressed')).toBe('true');
  await click('撤销');
  expect(colors()).toEqual(adjusted);
  expect(field('彩度').value).toBe('-12');
  for (const i of [1,3,4,5]) await click(`锁定颜色 ${i}`);
  expect(button('提亮').disabled).toBe(true);
  expect(all('.sliders input:enabled')).toHaveLength(0);
});
