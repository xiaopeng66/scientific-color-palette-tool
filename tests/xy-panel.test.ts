// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataPanel } from '../src/DataPanel';
import { xyPlot } from '../src/chart-xy';
import { readRecipe, type Recipe } from '../src/studio-model';
import { bindXY, parseXY, type XYSession } from '../src/xy-data';

let host: HTMLElement;
let root: Root;
const apply = vi.fn<(recipe: Recipe, session: XYSession) => void>();
const close = vi.fn();
const remove = vi.fn();
const button = (text: string) => [...host.querySelectorAll('button')].find(node => node.textContent === text)!;
const field = <T extends HTMLElement>(label: string) => host.querySelector<T>(`[aria-label="${label}"]`)!;
const click = (text: string) => act(() => button(text).click());
function type(label: string, text: string) {
  const node = field<HTMLInputElement | HTMLTextAreaElement>(label);
  act(() => {
    const proto = node instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(node, text);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function render(recipe: Recipe, current?: XYSession) {
  act(() => root.render(createElement(DataPanel, { recipe, current, apply, remove, close })));
}
async function file(bytes: BlobPart) {
  const target = field<HTMLInputElement>('选择实验数据文件');
  Object.defineProperty(target, 'files', { configurable: true, value: [new File([bytes], 'private-name.tsv')] });
  await act(async () => { target.dispatchEvent(new Event('change', { bubbles: true })); });
}

describe('local XY preview and binding', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows missing observations and swaps columns atomically, keeping private labels outside the recipe', () => {
    const original = readRecipe({ count: 4 });
    render(original);
    type('粘贴实验数据', 'private-x,private-1,private-2\n0,5,\n1,8,1\n2,9,4');
    click('预览数据');
    expect(host.textContent).toContain('5 个有效点');
    expect(host.textContent).toContain('1 个缺失');
    expect(host.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(apply).not.toHaveBeenCalled();
    const [first, second] = host.querySelectorAll<HTMLSelectElement>('.xy-binding select');
    const initial = [first.value, second.value];
    act(() => {
      first.value = initial[1];
      first.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect([first.value, second.value]).toEqual(initial.reverse());
    type('X 轴标题', 'private-axis');
    type('Y 轴单位', 'K');
    click('应用数据');
    const [recipe, data] = apply.mock.calls[0];
    expect(data.series.map(column => column.groupId)).toEqual(initial);
    expect(data).toMatchObject({ xTitle: 'private-axis', yUnit: 'K', pointCount: 5 });
    expect(JSON.stringify(recipe)).not.toContain('private');
    expect(original.groups).toHaveLength(4);
  });

  it('decodes UTF-8 files, warns before changing type and adopts names only on request', async () => {
    render(readRecipe({ kind: 'sequential', count: 3 }));
    await file(new Uint8Array([255, 254, 254]));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('UTF-8');
    await file('温度\t低温组\t高温组\n1\t3\t4\n2\t2\t1');
    expect(host.textContent).toContain('类别型');
    expect(host.textContent).not.toContain('private-name');
    act(() => field<HTMLInputElement>('采用列名作为组名').click());
    expect(host.textContent).toContain('保存');
    click('应用数据');
    const [recipe, data] = apply.mock.calls[0];
    expect(recipe.kind).toBe('qualitative');
    expect(recipe.groups.map(group => group.name)).toEqual(['低温组', '高温组']);
    expect(JSON.stringify(data)).not.toContain('private-name');
    expect(JSON.stringify(recipe)).not.toContain('温度');
  });

  it('imports quoted tabs but blocks name adoption when saving would merge two column names', () => {
    const original = readRecipe({ count: 2 });
    render(original);
    type('粘贴实验数据', 'time,"薄膜\tA",薄膜 A\n0,1,2');
    click('预览数据');
    const adopt = field<HTMLInputElement>('采用列名作为组名');
    expect(adopt.disabled).toBe(true);
    expect(host.textContent).toContain('列名规范化后会出现重复组名');
    expect(button('应用数据').disabled).toBe(true);
    act(() => field<HTMLInputElement>('已核对列与实验组对应关系').click());
    click('应用数据');
    const [recipe, data] = apply.mock.calls[0];
    expect(recipe.groups).toEqual(original.groups);
    expect(data.series.map(column => column.sourceName)).toEqual(['薄膜\tA', '薄膜 A']);
    expect(data.pointCount).toBe(2);
  });

  it('adopts unique names with the same spacing shown after a recipe round trip', () => {
    render(readRecipe({ count: 2 }));
    type('粘贴实验数据', 'time,"薄膜\t\tA",薄膜 B\n0,1,2');
    click('预览数据');
    act(() => field<HTMLInputElement>('采用列名作为组名').click());
    click('应用数据');
    const [recipe, data] = apply.mock.calls[0];
    expect(readRecipe(JSON.parse(JSON.stringify(recipe))).groups).toEqual(recipe.groups);
    expect(recipe.groups.map(group => group.name)).toEqual(['薄膜 A', '薄膜 B']);
    expect(data.series[0].sourceName).toBe('薄膜\t\tA');
  });

  it('names the displaced column, requires review, and invalidates it on a swap even after reopening', () => {
    render(readRecipe({ count: 3, groups: ['A', 'B', 'C'].map(name => ({ name })), locks: [true] }));
    type('粘贴实验数据', 'X,B,C\n0,2,3');
    click('预览数据');
    const review = () => field<HTMLInputElement>('已核对列与实验组对应关系');
    expect(host.querySelector('.xy-displaced')?.textContent).toContain('第 3 列「C」现对应「A」');
    expect(button('应用数据').disabled).toBe(true);
    act(() => review().click());
    click('应用数据');
    const [recipe, current] = apply.mock.calls[0];
    act(() => root.render(null));
    render(recipe, current);
    expect(review().checked).toBe(true);
    const second = field<HTMLSelectElement>('第 3 列对应实验组');
    act(() => {
      second.value = recipe.groups[1].id;
      second.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.querySelector('.xy-displaced')?.textContent).toContain('第 3 列「C」现对应「B」');
    expect(review().checked).toBe(false);
    expect(button('应用数据').disabled).toBe(true);
    act(() => review().click());
    click('应用数据');
    expect(apply.mock.calls[1][1].series[1].groupId).toBe(recipe.groups[1].id);
  });

  it('retains decimal coordinates when editing the axes of an existing table', () => {
    const recipe = readRecipe({ count: 2 });
    const table = parseXY('X,A,B\n1e12,1e12,1000000000000.00012\n1000000000000.00011,1e12,1e12');
    render(recipe, bindXY(table, recipe, recipe.groups.map(g => g.id)));
    type('X 轴标题', '测量时间');
    click('应用数据');
    const [, data] = apply.mock.calls[0];
    const { u, v } = xyPlot(data);
    expect(data.xTitle).toBe('测量时间');
    expect(u(data.series[0].segments[0][1][0])).toBeCloseTo(1.1, 12);
    expect(v(data.series[1].segments[0][0][1])).toBeCloseTo(1.2, 12);
  });

  it('preserves the existing binding during an invalid replacement and on cancellation', () => {
    const r = readRecipe({ count: 3, locks: [true, true, true] });
    const xy = bindXY(parseXY('x,a,b,c\n1,2,3,4'), r, r.groups.map(g => g.id));
    const before = JSON.stringify(xy);
    render(r, xy);
    type('粘贴实验数据', 'x,A,B\n1,2,3');
    click('预览数据');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('锁定');
    click('取消');
    expect(close).toHaveBeenCalledOnce();
    expect(apply).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(JSON.stringify(xy)).toBe(before);
    click('移除数据');
    expect(remove).toHaveBeenCalledOnce();
  });
});
