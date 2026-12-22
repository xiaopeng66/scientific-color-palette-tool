// @vitest-environment jsdom
import { act, createElement } from 'react';
import { converter, formatHex } from 'culori';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';

vi.mock('../src/ChartPreview', () => ({ ChartPreview: () => null }));

let root: Root;
let host: HTMLDivElement;
const colors = () => Array.from(host.querySelectorAll('.editor-color-value'), element => element.textContent!);
const button = (label: string) => Array.from(host.querySelectorAll('button')).find(element => element.getAttribute('aria-label') === label)
  ?? Array.from(host.querySelectorAll('button')).find(element => element.textContent?.includes(label))!;
const change = (input: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

beforeEach(async () => {
  window.localStorage.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('min-width'), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(App)));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('linked palette workflow', () => {
  it('defaults to linked editing, changes all colors, and undoes a complete input gesture in one step', async () => {
    const initial = colors();
    expect(button('整套联动').getAttribute('aria-pressed')).toBe('true');
    const input = host.querySelector<HTMLInputElement>('[aria-label="当前颜色 HEX"]')!;
    await act(async () => { input.focus(); change(input, '#2866A4'); });
    const first = colors();
    expect(first.every((color, index) => color !== initial[index])).toBe(true);
    await act(async () => change(input, '#884477'));
    await act(async () => input.blur());
    expect(colors()[0]).toBe('#884477');
    await act(async () => button('撤销').click());
    expect(colors()).toEqual(initial);
    await act(async () => button('重做').click());
    expect(colors()[0]).toBe('#884477');
  });

  it('keeps single-color editing explicit and leaves other colors unchanged', async () => {
    await act(async () => button('单色微调').click());
    const initial = colors();
    const input = host.querySelector<HTMLInputElement>('[aria-label="当前颜色 HEX"]')!;
    await act(async () => { input.focus(); change(input, '#2866A4'); input.blur(); });
    expect(colors()).toEqual(['#2866A4', ...initial.slice(1)]);
  });

  it('retains a numeric draft through HEX rounding and undoes all its keystrokes together', async () => {
    await act(async () => button('OKLCH').click());
    const initial = colors();
    const input = host.querySelector<HTMLInputElement>('[aria-label="彩度数值"]')!;
    await act(async () => input.focus());
    for (const value of ['', '0', '0.1', '0.12', '0.123']) {
      await act(async () => change(input, value));
      expect(input.value).toBe(value);
    }
    const expected = formatHex({ ...converter('oklch')(initial[0])!, c: .123 })!.toUpperCase();
    expect(colors()[0]).toBe(expected);
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(document.activeElement).not.toBe(input);
    expect(input.valueAsNumber).toBeCloseTo(converter('oklch')(expected)!.c, 3);
    await act(async () => button('撤销').click());
    expect(colors()).toEqual(initial);

    const red = host.querySelector<HTMLInputElement>('[aria-label="R 通道"]')!;
    await act(async () => { red.focus(); change(red, ''); });
    expect(red.value).toBe('');
    await act(async () => { change(red, '75'); red.blur(); });
    expect(colors()[0]).toBe(`#4B${initial[0].slice(3)}`);
  });

  it.each(['整套联动', '单色微调'])('restores the adjustments and reset target after a round trip in %s', async mode => {
    await act(async () => button('锁定颜色 4').click());
    const base = colors();
    const hue = host.querySelector<HTMLInputElement>('[aria-label="整体色相"]')!;
    await act(async () => change(hue, '37'));
    const adjusted = colors();
    if (mode === '单色微调') await act(async () => button(mode).click());
    const input = host.querySelector<HTMLInputElement>('[aria-label="当前颜色 HEX"]')!;
    await act(async () => { input.focus(); change(input, '#2A6181'); });
    expect(colors()).not.toEqual(adjusted);
    await act(async () => change(input, adjusted[0]));
    await act(async () => input.blur());
    expect(colors()).toEqual(adjusted);
    if (mode === '单色微调') await act(async () => button('整套联动').click());
    expect(host.querySelector<HTMLInputElement>('[aria-label="整体色相"]')!.value).toBe('37');
    await act(async () => button('整体调整归零').click());
    expect(colors()).toEqual(base);
    expect(button('解锁颜色 4').getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps the redo branch across an unchanged gesture, including a change in group count', async () => {
    const initial = colors();
    await act(async () => button('＋ 添加').click());
    const expanded = colors();
    await act(async () => button('撤销').click());
    const input = host.querySelector<HTMLInputElement>('[aria-label="当前颜色 HEX"]')!;
    await act(async () => { input.focus(); change(input, '#AF418A'); });
    await act(async () => change(input, initial[0]));
    await act(async () => input.blur());
    expect(button('撤销').disabled).toBe(true);
    expect(button('重做').disabled).toBe(false);
    await act(async () => button('重做').click());
    expect(colors()).toEqual(expanded);
    expect(host.querySelector('.before-tools')).toBeNull();
    await act(async () => button('撤销').click());
    expect(colors()).toEqual(initial);
  });

  it('does not create an undo step when a slider returns to its initial value', async () => {
    const initial = colors();
    const hue = host.querySelector<HTMLInputElement>('[aria-label="整体色相"]')!;
    await act(async () => { hue.dispatchEvent(new Event('pointerdown', { bubbles: true })); change(hue, '60'); });
    expect(colors()).not.toEqual(initial);
    await act(async () => { change(hue, '0'); hue.dispatchEvent(new Event('pointerup', { bubbles: true })); });
    expect(colors()).toEqual(initial);
    expect(button('撤销').disabled).toBe(true);
  });

  it('restores a complete adjusted ramp when its endpoint returns to the starting color', async () => {
    await act(async () => button('连续型').click());
    const original = colors();
    const hue = host.querySelector<HTMLInputElement>('[aria-label="整体色相"]')!;
    await act(async () => change(hue, '37'));
    const adjusted = colors();
    const endpoint = host.querySelector<HTMLInputElement>('.endpoints input[type="color"]')!;
    await act(async () => { endpoint.focus(); change(endpoint, '#de6054'); });
    expect(colors()).not.toEqual(adjusted);
    await act(async () => change(endpoint, adjusted[0]));
    await act(async () => endpoint.blur());
    expect(colors()).toEqual(adjusted);
    expect(hue.value).toBe('37');
    await act(async () => button('撤销').click());
    expect(colors()).toEqual(original);
  });

  it('keeps a complementary edit of the second group independent of the route through the color space', async () => {
    const rule = host.querySelector<HTMLSelectElement>('[aria-label="联动搭配规则"]')!;
    await act(async () => { rule.value = 'complementary'; rule.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(host.querySelector<HTMLInputElement>('[aria-label="色相跨度"]')!.disabled).toBe(true);
    await act(async () => button('锁定颜色 4').click());
    await act(async () => button('色环选择颜色 2').click());
    const input = host.querySelector<HTMLInputElement>('[aria-label="当前颜色 HEX"]')!;
    const original = colors();
    await act(async () => { input.focus(); change(input, '#77A341'); });
    await act(async () => input.blur());
    const direct = colors();
    expect(direct[1]).toBe('#77A341');
    expect(direct[3]).toBe(original[3]);
    expect(direct.filter((color, i) => color !== original[i])).toHaveLength(4);
    await act(async () => button('撤销').click());
    expect(colors()).toEqual(original);
    await act(async () => { input.focus(); change(input, '#012CEF'); });
    await act(async () => change(input, '#F9FEFF'));
    await act(async () => change(input, original[1]));
    expect(colors()).toEqual(original);
    await act(async () => change(input, '#77A341'));
    await act(async () => input.blur());
    expect(colors()).toEqual(direct);
    await act(async () => button('撤销').click());
    expect(colors()).toEqual(original);
  });

  it('synchronizes the protected Blues preview and conflicts between recommendations and all resources', async () => {
    const blues = (section: string) => Array.from(host.querySelectorAll<HTMLButtonElement>(`${section} button`)).find(b => b.textContent?.includes('Blues'))!;
    const strip = (b: HTMLButtonElement) => Array.from(b.querySelectorAll<HTMLElement>('.mini-strip i'), element => formatHex(element.style.backgroundColor)!.toUpperCase());
    const browse = () => host.querySelector<HTMLButtonElement>('.palette-title button')!.click();
    await act(async () => button('连续型').click());
    const original = colors();
    await act(async () => button('锁定颜色 2').click());
    const preview = strip(blues('.palette-list'));
    expect(preview[1]).toBe(original[1]);
    await act(async () => button('锁定颜色 5').click());
    expect(blues('.palette-list').disabled).toBe(true);
    expect(blues('.palette-list').textContent).toContain('锁色冲突');
    await act(async () => browse());
    expect(blues('.resource-grid').disabled).toBe(true);
    expect(blues('.resource-grid').textContent).toContain('锁定色');
    await act(async () => button('关闭').click());
    expect(colors()).toEqual(original);
    await act(async () => button('解锁颜色 5').click());
    expect(blues('.palette-list').disabled).toBe(false);
    expect(strip(blues('.palette-list'))).toEqual(preview);
    await act(async () => browse());
    expect(strip(blues('.resource-grid'))).toEqual(preview);
    await act(async () => blues('.resource-grid').click());
    expect(colors()).toEqual(preview);
    expect(host.querySelector('.link-feedback')?.textContent).toContain('明暗方向');
  });

  it('applies a visible relationship immediately and includes the editing recipe in JSON', async () => {
    const initial = colors();
    const rule = host.querySelector<HTMLSelectElement>('[aria-label="联动搭配规则"]')!;
    await act(async () => { rule.value = 'triadic'; rule.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(colors()[0]).toBe(initial[0]);
    expect(colors().slice(1)).not.toEqual(initial.slice(1));
    await act(async () => button('导出').click());
    const format = host.querySelector<HTMLSelectElement>('#export-format')!;
    await act(async () => { format.value = 'json'; format.dispatchEvent(new Event('change', { bubbles: true })); });
    const exported = JSON.parse(host.querySelector('.export-preview')!.textContent!);
    expect(exported.colors).toEqual(colors());
    expect(exported.editMode).toBe('linked');
    expect(exported.linkRule).toBe('triadic');
  });

  it('retains a numerical constraint explanation after the adjusted HEX input loses focus', async () => {
    const scenario = host.querySelector<HTMLSelectElement>('[aria-label="常用实验场景"]')!;
    await act(async () => { scenario.value = 'field'; scenario.dispatchEvent(new Event('change', { bubbles: true })); });
    const original = colors();
    await act(async () => button('锁定颜色 4').click());
    await act(async () => host.querySelectorAll<HTMLButtonElement>('.editor-color-select')[2].click());
    const input = host.querySelector<HTMLInputElement>('[aria-label="当前颜色 HEX"]')!;
    await act(async () => { input.focus(); change(input, '#FFFFFF'); });
    const constrained = colors();
    expect(constrained[2]).not.toBe('#FFFFFF');
    expect(constrained[3]).toBe(original[3]);
    expect(host.querySelector('.link-feedback')?.textContent).toContain('限制明暗');
    await act(async () => input.blur());
    expect(colors()).toEqual(constrained);
    expect(host.querySelector('.link-feedback')?.textContent).toContain('限制明暗');
    expect(button('将当前颜色右移').disabled).toBe(true);
  });

  it('keeps an explicit categorical relationship when adding a color', async () => {
    const rule = host.querySelector<HTMLSelectElement>('[aria-label="联动搭配规则"]')!;
    await act(async () => { rule.value = 'triadic'; rule.dispatchEvent(new Event('change', { bubbles: true })); });
    const anchor = colors()[0];
    await act(async () => button('＋ 添加').click());
    expect(colors()).toHaveLength(6);
    expect(colors()[0]).toBe(anchor);
    const oklch = converter('oklch');
    const offset = (oklch(colors()[5])!.h! - oklch(anchor)!.h! + 360) % 360;
    expect(Math.abs(offset - 240)).toBeLessThan(2);
    expect(rule.value).toBe('triadic');
  });

  it('inspects a pair without resetting a gesture or selecting a new anchor until explicitly requested', async () => {
    const input = host.querySelector<HTMLInputElement>('[aria-label="整体色相"]')!;
    const initial = colors();
    await act(async () => change(input, '24'));
    const moved = colors();
    const selected = () => host.querySelector('.editor-color-select[aria-pressed="true"]')!.getAttribute('aria-label');
    const anchor = selected();
    await act(async () => button('聚焦色对').click());
    expect(input.value).toBe('24');
    expect(selected()).toBe(anchor);
    expect(colors()).toEqual(moved);
    await act(async () => button('撤销').click());
    expect(colors()).toEqual(initial);
    await act(async () => button('重做').click());
    expect(colors()).toEqual(moved);
    if (!host.querySelector('.pair-actions')) await act(async () => button('聚焦色对').click());
    const nearest = host.querySelectorAll<HTMLButtonElement>('.pair-actions button[aria-label^="设为基准"]')[1];
    const index = Number(nearest.dataset.index);
    await act(async () => nearest.click());
    expect(host.querySelectorAll<HTMLButtonElement>('.editor-color-select[aria-pressed="true"]')[0].getAttribute('aria-label')).toContain(`编辑颜色 ${index + 1}`);
    expect(host.querySelectorAll('.editor-lock[aria-pressed="true"]')).toHaveLength(0);
  });

  it('switches the figure and diagnostic together from the proofing matrix', async () => {
    const proofing = host.querySelector<HTMLDetailsElement>('.vision-proofing')!;
    const originalColors = colors();
    await act(async () => button('导出').click());
    const originalCode = host.querySelector('.export-preview')!.textContent;
    await act(async () => { proofing.open = true; proofing.dispatchEvent(new Event('toggle')); });
    const grayscale = host.querySelector<HTMLButtonElement>('.proof-row[aria-label="查看灰度"]')!;
    await act(async () => grayscale.click());
    expect(grayscale.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('.diagnostics-title')?.textContent).toContain('灰度计算');
    const activeTable = host.querySelector<HTMLButtonElement>('.proof-row.is-active')!;
    expect(activeTable.getAttribute('aria-label')).toBe('查看灰度');
    expect(colors()).toEqual(originalColors);
    expect(host.querySelector('.export-preview')!.textContent).toBe(originalCode);
  });
});
