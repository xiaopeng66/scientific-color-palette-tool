// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { preferencesKey, readPreferences, savedPalettesKey } from '../src/studio-model';
import { relativeLuminance } from '../src/accessibility';
import { installBrowserLock } from './library-browser';
import * as ui from '../src/ui';

let host: HTMLDivElement;
let root: Root;

function find<T extends Element = HTMLElement>(selector: string, container: ParentNode = host): T {
  const node = container.querySelector<T>(selector);
  if (!node) throw new Error(`找不到 ${selector}`);
  return node;
}

function button(label: string, container: ParentNode = host): HTMLButtonElement {
  const node = Array.from(container.querySelectorAll('button')).find(b => (b.ariaLabel || b.textContent?.trim()) === label);
  if (!node) throw new Error(`找不到按钮 ${label}`);
  return node;
}

async function click(label: string, container?: ParentNode) {
  const target = button(label, container);
  expect(target.disabled, label).toBe(false);
  await act(async () => target.click());
}

async function input(selector: string, value: string) {
  const target = find<HTMLInputElement | HTMLTextAreaElement>(selector);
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
    expect(target.value, selector).toBe(value);
    target.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function swatches() {
  return [...host.querySelectorAll('.editor-color')].map(row => ({
    name: find('.swatch-name', row).textContent,
    color: find('.editor-color-value', row).textContent,
    locked: find('.editor-lock', row).getAttribute('aria-pressed') === 'true',
  }));
}
const colors = () => swatches().map(row => row.color);
const libraryItems = () => [...host.querySelectorAll('dialog .saved-row')];
const exportJSON = () => JSON.parse(find('.export-preview').textContent!);

async function importPalette(text: string) {
  await click('导入');
  await input('[aria-label="导入配色色值"]', text);
  await click('导入配色', find('dialog'));
  expect(host.querySelector('dialog')).toBeNull();
}

async function restoreFromFile(text: string) {
  const target = find<HTMLInputElement>('dialog [aria-label="恢复备份"]');
  const file = new File([text], 'library.json', { type: 'application/json' });
  Object.defineProperty(target, 'files', { value: [file], configurable: true });
  await act(async () => { target.dispatchEvent(new Event('change', { bubbles: true })); });
}

async function otherTab(key: string, value: unknown) {
  const oldValue = localStorage.getItem(key);
  const newValue = JSON.stringify(value);
  await act(async () => {
    localStorage.setItem(key, newValue);
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue }));
  });
}

async function choosePaletteFile(text: () => Promise<string>) {
  const picker = find<HTMLInputElement>('[aria-label="选择配色文件"]');
  Object.defineProperty(picker, 'files', { configurable: true, value: [{ name: 'scheme.json', size: 0,
    arrayBuffer: async () => new TextEncoder().encode(await text()).buffer }] });
  await act(async () => { picker.dispatchEvent(new Event('change', { bubbles: true })); });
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
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(['cancel', 'close'])('restores the connected opener after modal %s', async action => {
  const opener = button('导入');
  opener.focus();
  expect(document.activeElement).toBe(opener);
  await click('导入');
  const dialog = find<HTMLDialogElement>('dialog');
  dialog.open = true;
  const draft = find<HTMLTextAreaElement>('[aria-label="导入配色色值"]');
  draft.focus();
  expect(document.activeElement).toBe(draft);
  if (action === 'cancel') {
    await act(async () => dialog.dispatchEvent(new Event('cancel', { cancelable: true })));
  } else await click('关闭', dialog);
  expect(host.querySelector('dialog')).toBeNull();
  expect(document.activeElement).toBe(opener);
});

it.each(['palette', 'backup', 'repair'] as const)('rejects an oversized %s file before reading it', async target => {
  if (target === 'repair') await otherTab(savedPalettesKey, [{ id: 'damaged', name: '异常样例', kind: 'qualitative', colors: ['invalid'] }]);
  await click(target === 'palette' ? '导入' : '我的配色');
  const selector = target === 'palette' ? '[aria-label="选择配色文件"]' : target === 'backup' ? '[aria-label="恢复备份"]' : '.library-repair input[type="file"]';
  const picker = find<HTMLInputElement>(selector);
  const read = vi.fn().mockResolvedValue(target === 'palette' ? '["#123456","#ABCDEF"]' : '[]');
  const size = (target === 'palette' ? 1 : 8) * 1024 * 1024 + 1;
  const before = localStorage.getItem(savedPalettesKey);
  Object.defineProperty(picker, 'files', { configurable: true, value: [{ name: 'oversized.json', size, arrayBuffer: read }] });
  await act(async () => picker.dispatchEvent(new Event('change', { bubbles: true })));
  expect(read).not.toHaveBeenCalled();
  expect(find('dialog').textContent).toContain(target === 'palette' ? '1 MiB' : '8 MiB');
  expect(localStorage.getItem(savedPalettesKey)).toBe(before);
});

it('skips disconnected openers when a modal switches or the workspace unmounts', async () => {
  const opener = button('我的配色');
  const entry = { id: 'focus-source', name: '焦点样例', kind: 'qualitative', colors: ['#123456', '#ABCDEF'] };
  await otherTab(savedPalettesKey, [entry]);
  opener.focus();
  await click('我的配色');
  find<HTMLDialogElement>('dialog').open = true;
  const source = button('对比', find('dialog'));
  source.focus();
  expect(document.activeElement).toBe(source);
  const focusSource = vi.spyOn(source, 'focus');
  await click('对比', find('dialog'));
  await act(async () => vi.dynamicImportSettled());
  const dialog = find<HTMLDialogElement>('dialog');
  dialog.open = true;
  find<HTMLSelectElement>('[aria-label="方案 B"]').focus();
  await click('关闭', dialog);
  expect(source.isConnected).toBe(false);
  expect(focusSource).not.toHaveBeenCalled();
  opener.focus();
  await click('我的配色');
  const focusOpener = vi.spyOn(opener, 'focus');
  await act(async () => root.unmount());
  expect(opener.isConnected).toBe(false);
  expect(focusOpener).not.toHaveBeenCalled();
  root = createRoot(host);
});

describe('Workspace and palette sources across tabs', () => {
  const hide = () => act(async () => { window.dispatchEvent(new Event('pagehide')); });
  const waitForSave = () => act(async () => { await vi.advanceTimersByTimeAsync(300); });
  const source = { id: 'ref', name: '对照实验', kind: 'qualitative', colors: ['#003355','#C38252'] };

  it('checks for external changes before backing up, even before the storage event arrives', async () => {
    const download = vi.spyOn(ui, 'download').mockImplementation(() => {});
    await otherTab(savedPalettesKey, [source]);
    await click('我的配色');
    const latest = [source, { ...source, id: 'b', name: '第二组' }];
    localStorage.setItem(savedPalettesKey, JSON.stringify(latest));
    await click('备份全部');
    expect(download).not.toHaveBeenCalled();
    expect(button('备份全部').disabled).toBe(true);
    await click('刷新配色库');
    await click('备份全部');
    expect(JSON.parse(await download.mock.calls[0][0].text()).palettes).toMatchObject(latest);
    await otherTab(savedPalettesKey, [source]);
    expect(button('备份全部').disabled).toBe(true);
  });

  it('asks for an explicit choice after an identical comparison is moved to another family', async () => {
    await otherTab(savedPalettesKey, [source]);
    await click('我的配色');
    await click('对比');
    await act(async () => vi.dynamicImportSettled());
    const selector = '[aria-label="方案 B"]';
    expect(find<HTMLSelectElement>(selector).value).toBe('saved-ref');
    await otherTab(savedPalettesKey, [{ ...source, family: 'different' }]);
    await click('刷新配色库');
    expect(find<HTMLSelectElement>(selector).value).toBe('');
    expect(button('采用方案 B').disabled).toBe(true);
  });

  it('distinguishes restored copies across all three pickers and drops an empty history filter', async () => {
    await otherTab(savedPalettesKey, [source]);
    await click('我的配色');
    await restoreFromFile(JSON.stringify([source]));
    const labels = (items: Element[]) => items.map(item => item.textContent!.match(/版本组 \d+/)?.[0]).sort();
    const expected = ['版本组 1', '版本组 2'];
    expect(labels(libraryItems())).toEqual(expected);
    await click('关闭');
    await click('保存');
    expect(labels([...host.querySelectorAll('dialog option[value^="version:"]')])).toEqual(expected);
    await click('关闭');
    await click('方案对比');
    await act(async () => vi.dynamicImportSettled());
    expect(labels([...host.querySelectorAll('[aria-label="方案 B"] option[value^="saved-"]')])).toEqual(expected);
    await click('关闭');
    await click('我的配色');
    await click('版本历史', libraryItems()[0]);
    expect(libraryItems()).toHaveLength(1);
    await click('移除');
    expect(libraryItems()).toHaveLength(1);
    expect(find('dialog').textContent).not.toContain('显示全部版本组');
  });

  it('preserves the last representable version and offers an independent save', async () => {
    const last = { ...source, version: Number.MAX_SAFE_INTEGER };
    await otherTab(savedPalettesKey, [last]);
    await click('保存');
    await select('dialog select', 'version:ref');
    expect(button('保存方案').disabled).toBe(true);
    expect(find('dialog [role="alert"]').textContent).toContain('版本号已达上限');
    await select('dialog select', '');
    await click('保存方案');
    expect(JSON.parse(localStorage.getItem(savedPalettesKey)!)).toMatchObject([{ version: 1 }, last]);
  });

  it('clears a quota warning on undo only if the stored workspace still agrees', async () => {
    await click('提亮');
    await hide();
    const saved = localStorage.getItem(preferencesKey);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new DOMException('full', 'QuotaExceededError'); });
    await click('加深');
    await hide();
    expect(find('.storage-alert').textContent).toContain('未能记住');
    await click('撤销');
    expect(host.querySelector('.storage-alert')).toBeNull();
    expect(localStorage.getItem(preferencesKey)).toBe(saved);
    await click('重做');
    await otherTab(preferencesKey, { recipe: source });
    await click('撤销');
    expect(find('.storage-alert').textContent).toContain('暂停自动保存');
  });

  it.each([{ colors: ['#141414','#326898'] }, { family: 'another' }, { version: 2 }])('keeps a rename draft separate from a same-ID replacement %o', async change => {
    await otherTab(savedPalettesKey, [source]);
    await click('我的配色');
    await click('改名与分类');
    await input('[aria-label="名称"]', '草稿实验');
    const replacement = { ...source, ...change };
    await otherTab(savedPalettesKey, [replacement]);
    await click('刷新配色库');
    const draft = find('[aria-label="保留改名草稿"]');
    expect(find<HTMLInputElement>('input', draft).value).toBe('草稿实验');
    expect(host.querySelector('[aria-label="名称"]')).toBeNull();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } });
    await click('复制改名草稿');
    expect(find('dialog [role="status"].dialog-feedback').textContent).toBe('改名草稿已复制');
    await click('取消草稿');
    expect(localStorage.getItem(savedPalettesKey)).toBe(JSON.stringify([replacement]));
  });

  it('requires choosing the parent again after a same-ID replacement before appending a version', async () => {
    await otherTab(savedPalettesKey, [source]);
    await click('保存');
    const mode = find<HTMLSelectElement>('dialog select');
    const version = mode.options[1].value;
    await select('dialog select', version);
    await input('dialog input[required]', '待确认的新版本');
    const replacement = { ...source, colors: ['#112233','#445566'] };
    await otherTab(savedPalettesKey, [replacement]);
    await click('刷新配色库');
    expect(mode.selectedOptions[0].disabled).toBe(true);
    expect(button('保存方案').disabled).toBe(true);
    expect(localStorage.getItem(savedPalettesKey)).toBe(JSON.stringify([replacement]));
    await select('dialog select', version);
    await click('保存方案');
    expect(JSON.parse(localStorage.getItem(savedPalettesKey)!)[0]).toMatchObject({ name: '待确认的新版本', version: 2, family: source.id });
  });

  it('shows the whole library after moving the last entry out of the filtered project', async () => {
    await otherTab(savedPalettesKey, [{ ...source, project: '课题甲' }, { ...source, id: 'other', project: '课题乙' }]);
    await click('我的配色');
    await select('[aria-label="课题分类"]', '课题甲');
    expect(libraryItems()).toHaveLength(1);
    await click('改名与分类');
    await input('[aria-label="课题"]', '课题乙');
    await click('确定');
    expect(find<HTMLSelectElement>('[aria-label="课题分类"]').value).toBe('');
    expect(libraryItems()).toHaveLength(2);
  });

  it('keeps an idle tab from writing on startup or exit, and offers a separate save for an older draft', async () => {
    await act(async () => root.unmount());
    vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout'] });
    root = createRoot(host);
    await act(async () => root.render(createElement(App)));
    await waitForSave();
    expect(localStorage.getItem(preferencesKey)).toBeNull();
    const latest = { recipe: source };
    await otherTab(preferencesKey, latest);
    await hide();
    expect(localStorage.getItem(preferencesKey)).toBe(JSON.stringify(latest));
    await click('加深');
    const draft = colors();
    await waitForSave();
    expect(find('.storage-alert').textContent).toContain('另存');
    await click('保存');
    await click('保存方案');
    await hide();
    expect(JSON.parse(localStorage.getItem(savedPalettesKey)!)[0].colors).toEqual(draft);
    expect(localStorage.getItem(preferencesKey)).toBe(JSON.stringify(latest));
    expect(colors()).toEqual(draft);
  });

  it('flushes actual edits once, preserves subsequent edits and rechecks storage even without an event', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout'] });
    const writes = vi.spyOn(Storage.prototype, 'setItem');
    await click('加深');
    await hide();
    expect(JSON.parse(localStorage.getItem(preferencesKey)!).recipe.colors).toEqual(colors());
    await waitForSave();
    await hide();
    expect(writes.mock.calls.filter(([key]) => key === preferencesKey)).toHaveLength(1);
    await click('加深');
    await waitForSave();
    expect(JSON.parse(localStorage.getItem(preferencesKey)!).recipe.colors).toEqual(colors());
    await click('加深');
    const other = JSON.stringify({ recipe: source });
    localStorage.setItem(preferencesKey, other);
    await waitForSave();
    await hide();
    expect(localStorage.getItem(preferencesKey)).toBe(other);
    expect(find('.storage-alert').textContent).toContain('暂停自动保存');
  });

  it('restores the exact saved workspace on edit and undo in a fresh page', async () => {
    await click('加深');
    await hide();
    const original = localStorage.getItem(preferencesKey);
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(createElement(App)));
    await click('加深');
    await hide();
    expect(localStorage.getItem(preferencesKey)).not.toBe(original);
    await click('撤销');
    await hide();
    expect(localStorage.getItem(preferencesKey)).toBe(original);
  });

  it('resumes a pending draft only after the conflicting tab restores the saved bytes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout'] });
    await click('加深');
    await waitForSave();
    const baseline = JSON.parse(localStorage.getItem(preferencesKey)!);
    const other = { recipe: source };
    await otherTab(preferencesKey, other);
    await click('提亮');
    const draft = colors();
    await waitForSave();
    expect(find('.storage-alert').textContent).toContain('暂停自动保存');
    expect(JSON.parse(localStorage.getItem(preferencesKey)!)).toEqual(other);
    await otherTab(preferencesKey, baseline);
    await otherTab(preferencesKey, other);
    await waitForSave();
    expect(JSON.parse(localStorage.getItem(preferencesKey)!)).toEqual(other);
    await otherTab(preferencesKey, baseline);
    await waitForSave();
    expect(host.querySelector('.storage-alert')).toBeNull();
    expect(JSON.parse(localStorage.getItem(preferencesKey)!).recipe.colors).toEqual(draft);
  });

  it('resumes a legacy draft when another tab undoes to the same snapshot with reordered keys', async () => {
    await click('加深');
    await hide();
    const baseline = JSON.parse(localStorage.getItem(preferencesKey)!);
    const legacy = JSON.stringify({ ...baseline, recipe: Object.fromEntries(Object.entries(baseline.recipe).reverse()) });
    expect(legacy).not.toBe(JSON.stringify(baseline));
    await act(async () => root.unmount());
    localStorage.setItem(preferencesKey, legacy);
    root = createRoot(host);
    await act(async () => root.render(createElement(App)));
    vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout'] });
    await hide();
    expect(localStorage.getItem(preferencesKey)).toBe(legacy);
    await otherTab(preferencesKey, { recipe: source });
    await click('提亮');
    const draft = colors();
    expect(draft).not.toEqual(baseline.recipe.colors);
    const reversed = { ...baseline.recipe, colors: [...baseline.recipe.colors].reverse() };
    for (const changed of [{ ...baseline, extra: true }, { ...baseline, recipe: reversed }]) {
      await otherTab(preferencesKey, changed);
      await waitForSave();
      expect(find('.storage-alert').textContent).toContain('暂停自动保存');
      expect(JSON.parse(localStorage.getItem(preferencesKey)!)).toEqual(changed);
    }
    await otherTab(preferencesKey, baseline);
    await waitForSave();
    expect(host.querySelector('.storage-alert')).toBeNull();
    expect(JSON.parse(localStorage.getItem(preferencesKey)!).recipe.colors).toEqual(draft);
  });

  it.each(['unknown fields', 'damaged JSON'])('protects a legacy draft when normalization would drop %s', async issue => {
    await click('加深');
    await hide();
    await click('撤销');
    await hide();
    const baseline = JSON.parse(localStorage.getItem(preferencesKey)!);
    const legacy = issue === 'damaged JSON' ? '{' : JSON.stringify({ ...baseline, extra: true });
    await act(async () => root.unmount());
    localStorage.setItem(preferencesKey, legacy);
    root = createRoot(host);
    await act(async () => root.render(createElement(App)));
    vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout'] });
    await otherTab(preferencesKey, { recipe: source });
    await click('提亮');
    await otherTab(preferencesKey, baseline);
    await waitForSave();
    await hide();
    expect(find('.storage-alert').textContent).toContain('暂停自动保存');
    expect(JSON.parse(localStorage.getItem(preferencesKey)!)).toEqual(baseline);
  });

  it('discards a queued save after undo, and checks the disk again after acquiring the next lock', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout'] });
    const pending: (() => void)[] = [];
    const locks = { request: (_key: string, _options: LockOptions, run: () => void) =>
      new Promise<void>(resolve => pending.push(() => { run(); resolve(); })) };
    vi.stubGlobal('navigator', Object.create(navigator, { locks: { value: locks } }));
    await click('加深');
    await waitForSave();
    await click('撤销');
    await act(async () => { pending.shift()!(); });
    expect(localStorage.getItem(preferencesKey)).toBeNull();
    await click('重做');
    await waitForSave();
    const latest = JSON.stringify({ recipe: source });
    localStorage.setItem(preferencesKey, latest);
    await act(async () => { pending.shift()!(); });
    expect(localStorage.getItem(preferencesKey)).toBe(latest);
    expect(find('.storage-alert').textContent).toContain('另存');
  });

  it('ignores older reads, including failures, and lets typing supersede an in-flight file', async () => {
    await click('导入');
    const text = '[aria-label="导入配色色值"]';
    await input(text, '#123456,#222222');
    let finish!: (value: string) => void;
    await choosePaletteFile(() => new Promise(resolve => { finish = resolve; }));
    expect(button('导入配色').disabled).toBe(true);
    await choosePaletteFile(async () => '#ABCDEF,#654321');
    await act(async () => { finish('#333333,#555555'); });
    expect(find<HTMLTextAreaElement>(text).value).toBe('#ABCDEF,#654321');
    let fail!: () => void;
    await choosePaletteFile(() => new Promise((_,reject) => { fail = reject; }));
    await input(text,'#226633,#4455AA');
    await act(async () => { fail(); });
    expect(host.querySelector('dialog [role="alert"]')).toBeNull();
    await click('导入配色');
    expect(colors()).toEqual(['#226633','#4455AA']);
  });

  it('cannot import the previous file when the latest read fails, then accepts a retry', async () => {
    await click('导入');
    await choosePaletteFile(async () => '#332211,#555555');
    await choosePaletteFile(async () => { throw Error('unavailable'); });
    expect(find('dialog [role="alert"]').textContent).toContain('读取失败');
    expect(button('导入配色').disabled).toBe(true);
    await choosePaletteFile(async () => '#771133,#334400');
    await click('导入配色');
    expect(colors()).toEqual(['#771133','#334400']);
  });

  it('explains invalid UTF-8 files in the palette import dialog', async () => {
    await click('导入');
    const picker = find<HTMLInputElement>('[aria-label="选择配色文件"]');
    const file = new File([new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d])], 'palette.json');
    Object.defineProperty(picker, 'files', { configurable: true, value: [file] });
    await act(async () => picker.dispatchEvent(new Event('change', { bubbles: true })));
    expect(find('dialog [role="alert"]').textContent).toContain('有效的 UTF-8');
    expect(button('导入配色').disabled).toBe(true);
  });

  it('blocks stale library actions and refuses to apply removed group colours before the storage event arrives', async () => {
    const before = colors();
    await otherTab(savedPalettesKey, [source]);
    await click('我的配色');
    await otherTab(savedPalettesKey, [{ ...source, name: '改名后' }]);
    for (const name of ['载入','对比','复用组色']) expect(button(name).disabled).toBe(true);
    await click('刷新配色库');
    await click('复用组色');
    localStorage.removeItem(savedPalettesKey);
    await click('应用组色');
    expect(button('应用组色').disabled).toBe(true);
    await click('刷新配色库');
    expect(find('dialog [role="alert"]').textContent).toContain('移除');
    await click('返回');
    expect(libraryItems()).toHaveLength(0);
    expect(colors()).toEqual(before);
  });

  it('requires an explicit new comparison choice after replacing the same ID while the dialog is open', async () => {
    const before = colors();
    await otherTab(savedPalettesKey, [source]);
    await click('我的配色');
    await click('对比');
    await act(async () => vi.dynamicImportSettled());
    const selector = '[aria-label="方案 B"]';
    const box = find<HTMLSelectElement>(selector);
    expect(box.value).toBe('saved-ref');
    const replacement = { ...source, colors: ['#0957AA','#884411'] };
    localStorage.setItem(savedPalettesKey, JSON.stringify([replacement]));
    await click('采用方案 B');
    expect(colors()).toEqual(before);
    expect(box.value).toBe('');
    expect(button('采用方案 B').disabled).toBe(true);
    await click('刷新配色库');
    expect(box.value).toBe('');
    expect(box.closest('article')!.querySelector('.chart-preview')).toBeNull();
    expect(button('采用方案 B').disabled).toBe(true);
    await select(selector,'saved-ref');
    await click('采用方案 B');
    expect(colors()).toEqual([...replacement.colors,...before.slice(2)]);
  });

  it('keeps a missing choice visibly empty after another tab deletes the selected comparison', async () => {
    await otherTab(savedPalettesKey, [source]);
    await click('方案对比');
    await act(async () => vi.dynamicImportSettled());
    await select('[aria-label="方案 C"]', 'saved-ref');
    await otherTab(savedPalettesKey, []);
    expect(button('采用方案 C').disabled).toBe(true);
    await click('刷新配色库');
    const box = find<HTMLSelectElement>('[aria-label="方案 C"]');
    expect(box.selectedOptions[0].textContent).toContain('重新选择');
    expect(box.querySelector('[value="saved-ref"]')).toBeNull();
    await select('[aria-label="方案 C"]', 'set2');
    await click('采用方案 C');
    expect(host.querySelector('dialog')).toBeNull();
  });

  it('holds a locked numeric stop in place during single-color moves from either side', async () => {
    await click('连续型');
    await click('单色微调');
    await click('锁定颜色 1');
    const before = swatches();
    expect(before[0]).toMatchObject({ color: '#440154', locked: true });
    expect(button('将当前颜色右移').disabled).toBe(true);
    expect(button('反转').disabled).toBe(true);
    await act(async () => find<HTMLButtonElement>('[aria-label^="编辑颜色 2 "]').click());
    expect(button('将当前颜色左移').disabled).toBe(true);
    await click('将当前颜色右移');
    expect(swatches()[0]).toEqual(before[0]);
    expect(colors().slice(1, 3)).toEqual([before[2].color, before[1].color]);
    await click('撤销');
    expect(swatches()).toEqual(before);
  });

  it('keeps locks distinct in a preset preview and refuses incompatible explicit group matches', async () => {
    const initial = ['#D95F02','#000033','#557788'];
    await importPalette(JSON.stringify({ colors: initial, locks: [true] }));
    await otherTab(savedPalettesKey, [{ ...source, colors: ['#1B9E77','#D95F02','#7570B3'] }]);
    await click('我的配色');
    await click('复用组色');
    expect(button('应用组色').disabled).toBe(true);
    expect(find('.reuse-panel').textContent).toContain('重色');
    await click('返回');
    await click('对比');
    await act(async () => vi.dynamicImportSettled());
    expect(button('采用方案 B').disabled).toBe(true);
    await select('[aria-label="方案 B"]', 'dark2');
    const preview = [...find('[aria-label="方案 B"]').closest('article')!.querySelectorAll<HTMLElement>('.mini-strip i')].map(el => el.style.backgroundColor);
    await click('采用方案 B');
    expect(colors()).toEqual(['#D95F02','#1B9E77','#7570B3']);
    expect([...host.querySelectorAll<HTMLElement>('.editor-color')].map(el => el.style.backgroundColor)).toEqual(preview);
    await click('撤销');
    expect(colors()).toEqual(initial);
  });

  it('keeps paired directions in resource and comparison previews and refuses exact conflicting reuse', async () => {
    const initial = ['#1B9E77', '#00533C', '#7570B3', '#BCBAF0', '#66A61E', '#345C00'];
    await importPalette(JSON.stringify({ kind: 'qualitative', colors: initial, relation: 'paired' }));
    const directions = (values: (string | null)[]) => [0, 2, 4].map(index => Math.sign(relativeLuminance(values[index]!) - relativeLuminance(values[index + 1]!)));
    await click('色板资源');
    const resource = [...host.querySelectorAll<HTMLButtonElement>('.resource-grid button')].find(node => node.textContent?.includes('ColorBrewer Set3'))!;
    const preview = [...resource.querySelectorAll<HTMLElement>('.mini-strip i')].map(node => node.style.backgroundColor);
    await act(async () => resource.click());
    expect(directions(colors())).toEqual(directions(initial));
    expect([...host.querySelectorAll<HTMLElement>('.editor-color')].map(node => node.style.backgroundColor)).toEqual(preview);
    expect(find<HTMLSelectElement>('[aria-label="实验关系"]').value).toBe('paired');
    await click('撤销');
    expect(colors()).toEqual(initial);
    await click('方案对比');
    await act(async () => vi.dynamicImportSettled());
    await select('[aria-label="方案 B"]', 'set3');
    const comparison = [...find('[aria-label="方案 B"]').closest('article')!.querySelectorAll<HTMLElement>('.mini-strip i')].map(node => node.style.backgroundColor);
    await click('采用方案 B');
    expect(directions(colors())).toEqual(directions(initial));
    expect([...host.querySelectorAll<HTMLElement>('.editor-color')].map(node => node.style.backgroundColor)).toEqual(comparison);
    await click('撤销');
    const incompatible = ['#8DD3C7', '#FFFFB3', '#BEBADA', '#FB8072', '#80B1D3', '#FDB462'];
    await otherTab(savedPalettesKey, [{ id: 'paired-source', name: '原值配对来源', kind: 'qualitative', colors: incompatible }]);
    await click('我的配色');
    await click('复用组色');
    expect(button('应用组色').disabled).toBe(true);
    expect(find('.reuse-panel').textContent).toContain('配对明暗方向冲突');
    await click('返回');
    await click('对比');
    await act(async () => vi.dynamicImportSettled());
    expect(find<HTMLOptionElement>('[aria-label="方案 B"] option[value="saved-paired-source"]').disabled).toBe(true);
    expect(colors()).toEqual(initial);
  });

  it('uses the chosen ramp on the next drag without changing the experiment bounds or page width', async () => {
    await importPalette(JSON.stringify({ kind: 'sequential', colors: ['#112233','#445566','#778899'],
      settings: { widthMm: 157 }, scale: { min: 20, max: 75, ramp: 'mono' } }));
    await click('方案对比');
    await act(async () => vi.dynamicImportSettled());
    await select('[aria-label="方案 B"]', 'viridis');
    await click('采用方案 B');
    expect(colors().at(-1)).toBe('#FDE725');
    await input('.endpoints input', '#450154');
    expect(colors()[0]).toBe('#450154');
    expect(colors().at(-1)).toBe('#FDE725');
    await select('#export-format', 'json');
    expect(exportJSON()).toMatchObject({ settings: { widthMm: 157 }, scale: { min: 20, max: 75, ramp: 'multi' } });
  });

  it('keeps an ordered comparison monotone around a lock and disables infeasible directions', async () => {
    await click('连续型');
    await click('锁定颜色 2');
    const before = colors();
    await click('方案对比');
    await act(async () => vi.dynamicImportSettled());
    await select('[aria-label="方案 B"]', 'blues');
    const preview = [...find('[aria-label="方案 B"]').closest('article')!.querySelectorAll<HTMLElement>('.mini-strip i')].map(el => el.style.backgroundColor);
    await click('采用方案 B');
    expect(colors()[1]).toBe(before[1]);
    expect([...host.querySelectorAll<HTMLElement>('.editor-color')].map(el => el.style.backgroundColor)).toEqual(preview);
    const luminance = colors().map(hex => relativeLuminance(hex!));
    expect(luminance.slice(1).every((y, i) => y < luminance[i])).toBe(true);
    await click('撤销');
    await click('锁定颜色 4');
    await click('方案对比');
    const invalid = find<HTMLOptionElement>('[aria-label="方案 B"] option[value="blues"]');
    expect(invalid.disabled).toBe(true);
    expect(invalid.textContent).toContain('锁定');
    expect(colors()).toEqual(before);
  });
});

describe('Scientific Palette Studio workflows', () => {
  it('reports the actual editing scope for linked, single and locked colors', async () => {
    const scope = () => find('.participant-count').textContent;
    expect(scope()).toBe(colors().length + ' 色联动');
    await click('锁定颜色 1');
    expect(scope()).toBe((colors().length - 1) + ' 色联动 · 1 色锁定');
    await click('单色微调');
    expect(scope()).toBe('当前色已锁定 · 1 色锁定');
    await click('解锁颜色 1');
    expect(scope()).toBe('仅调当前色');
  });

  it('blocks ambiguous tables, keeps the exact recipe and restores export options after reopening', async () => {
    const details = find<HTMLDetailsElement>('.result-panel');
    expect(details.open).toBe(false);
    expect(find('.export-preview').textContent).toBe('');
    await click('连续型');
    await click('数值映射');
    await input('dialog .filters:first-child label:last-child input', '1000000000000.0002');
    await input('dialog .filters:first-child label:first-child input', '1000000000000');
    await select('dialog .filters select', 'log');
    await click('应用映射');
    await select('#export-format', 'excel');
    expect(find('.export-block [role="alert"]').textContent).toContain('无法区分');
    expect(button('复制内容').disabled).toBe(true);
    expect(find<HTMLButtonElement>('.export-block .primary').disabled).toBe(true);
    expect(button('复制整表').disabled).toBe(true);
    expect(button('下载论文配色包 ZIP').disabled).toBe(true);
    expect(find('.paper-package [role="alert"]').textContent).toContain('无法区分');
    await select('#export-format', 'json');
    expect(find<HTMLButtonElement>('.export-block .primary').disabled).toBe(false);
    const recipe = exportJSON();
    expect(recipe).toMatchObject({ colors: colors(), scale: { scale: 'log', min: 1e12, max: 1000000000000.0002 } });
    await select('[aria-label="配色包软件"]', 'matlab');
    await act(async () => {
      details.open = false;
      details.dispatchEvent(new Event('toggle'));
    });
    expect(find('.export-preview').textContent).toBe('');
    await click('导出');
    expect(exportJSON()).toEqual(recipe);
    expect(find<HTMLSelectElement>('[aria-label="配色包软件"]').value).toBe('matlab');
    await select('#color-count', '3');
    expect(button('复制整表').disabled).toBe(false);
    expect(button('下载论文配色包 ZIP').disabled).toBe(false);
    expect(host.querySelector('.paper-package [role="alert"]')).toBeNull();
    await select('[aria-label="配色包软件"]', 'all');
    expect(button('下载论文配色包 ZIP').disabled).toBe(false);
    await select('[aria-label="配色包软件"]', 'origin');
    expect(button('下载论文配色包 ZIP').disabled).toBe(false);
    expect(host.querySelector('.paper-package [role="alert"]')).toBeNull();
  });

  it('copies the entire current palette even while previewing an earlier grayscale figure', async () => {
    const copy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator,'clipboard',{value:{writeText:copy}});
    await click('加深');
    const expected = colors();
    await select('[aria-label="视觉模式"]', 'grayscale');
    await click('查看调整前');
    await click('复制整套 HEX');
    expect(copy).toHaveBeenCalledWith(expected.join(', '));
    await click('我的配色');
    expect(host.querySelector('dialog .dialog-feedback')).toBeNull();
  });

  it('keeps the remote project when a renamed local draft is resubmitted after a refresh', async () => {
    await click('保存');
    await click('保存方案');
    await click('我的配色');
    await click('改名与分类');
    await input('[aria-label="名称"]', '本地的改名草稿');
    const old = localStorage.getItem(savedPalettesKey)!;
    const remote = JSON.stringify([{...JSON.parse(old)[0],project:'远端论文'}]);
    await act(async () => {
      localStorage.setItem(savedPalettesKey,remote);
      window.dispatchEvent(new StorageEvent('storage',{key:savedPalettesKey, oldValue:old, newValue:remote}));
    });
    expect(button('确定').disabled).toBe(true);
    await click('刷新配色库');
    expect(find<HTMLInputElement>('[aria-label="课题"]').value).toBe('远端论文');
    await click('确定');
    expect(JSON.parse(localStorage.getItem(savedPalettesKey)!)[0]).toMatchObject({name:'本地的改名草稿',project:'远端论文'});
  });

  it('requires a raw backup and a separate acknowledgement before repairing a partly damaged library', async () => {
    const valid = { id:'kept', name:'真实色板', kind:'qualitative', colors:['#1B9E77','#D95F02'] };
    const raw = JSON.stringify([valid,{ id:'bad' }]);
    await act(async () => {
      localStorage.setItem(savedPalettesKey, raw);
      window.dispatchEvent(new StorageEvent('storage',{key:savedPalettesKey,newValue:raw}));
    });
    const download = vi.spyOn(ui,'download').mockImplementation(()=>{});
    await click('我的配色');
    expect(button('收藏 真实色板').disabled).toBe(true);
    expect(button('确认重建配色库').disabled).toBe(true);
    await click('下载原始备份');
    expect(await download.mock.calls[0][0].text()).toBe(raw);
    expect(button('确认重建配色库').disabled).toBe(true);
    await act(async () => find<HTMLInputElement>('.library-repair [type=checkbox]').click());
    expect(localStorage.getItem(savedPalettesKey)).toBe(raw);
    await click('确认重建配色库');
    expect(JSON.parse(localStorage.getItem(savedPalettesKey)!)).toMatchObject([valid]);
    expect(button('收藏 真实色板').disabled).toBe(false);
  });

  it('undoes a focused range change but leaves text input undo to the browser', async () => {
    const original = colors();
    await input('[aria-label="整体色相"]', '30');
    const adjusted = colors();
    expect(adjusted).not.toEqual(original);
    const press = async (selector: string, key: string) => {
      await act(async () => {
        find(selector).dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true }));
      });
    };
    await press('[aria-label="当前颜色 HEX"]','z');
    expect(colors()).toEqual(adjusted);
    await press('[aria-label="整体色相"]','z');
    expect(colors()).toEqual(original);
    await press('[aria-label="整体色相"]','y');
    expect(colors()).toEqual(adjusted);
  });

  it('retains the most recent distinct comparison through locks, renaming and reversing group order', async () => {
    const strokes = () => [...host.querySelectorAll('.chart-paper [data-layer="legend"] [data-group-index]')]
      .map(group => group.querySelector('path')?.getAttribute('stroke'));
    const original = colors();
    await click('加深');
    const edited = colors();
    await click('锁定颜色 3');
    await click('实验组设置');
    await input('[aria-label="实验组 1 名称"]', '空白对照');
    await click('应用组名');
    await click('反转');
    await click('查看调整前');
    expect(strokes()).toEqual([...original].reverse());
    expect(colors()).toEqual([...edited].reverse());
    await click('查看当前方案');
    expect(strokes()).toEqual([...edited].reverse());
    await click('撤销');
    expect(colors()).toEqual(edited);
    await click('＋ 添加');
    expect(host.textContent).not.toContain('查看调整前');
  });

  it('refuses a stale save and preserves the draft while reloading the other tab’s entries', async () => {
    const other = { id: 'other', kind: 'qualitative', name: '外部结果', colors: ['#204080','#80B020'] };
    await click('保存');
    await input('dialog input[required]', '未提交结果');
    localStorage.setItem(savedPalettesKey, JSON.stringify([other]));
    await click('保存方案');
    expect(localStorage.getItem(savedPalettesKey)).toEqual(JSON.stringify([other]));
    expect(find<HTMLInputElement>('dialog input[required]').value).toBe('未提交结果');
    await click('刷新配色库');
    await click('保存方案');
    expect(JSON.parse(localStorage.getItem(savedPalettesKey)!).map((entry:{name:string})=>entry.name)).toEqual(['未提交结果', '外部结果']);
    expect(host.querySelector('dialog')).toBeNull();
  });

  it('invalidates an old undo when another tab writes and never commits a delayed restore from the stale library', async () => {
    await click('保存');
    await click('保存方案');
    await click('我的配色');
    const old = localStorage.getItem(savedPalettesKey)!;
    const latest = JSON.stringify([{...JSON.parse(old)[0],name:'远端更新'}]);
    const target = find<HTMLInputElement>('dialog [aria-label="恢复备份"]');
    let resolveFile!: (value: string) => void;
    const pending = new Promise<string>(resolve => { resolveFile = resolve; });
    Object.defineProperty(target,'files',{value:[{size:0,arrayBuffer:async()=>new TextEncoder().encode(await pending).buffer}]});
    await act(async () => { target.dispatchEvent(new Event('change',{bubbles:true})); });
    await act(async () => {
      localStorage.setItem(savedPalettesKey,latest);
      window.dispatchEvent(new StorageEvent('storage',{key:savedPalettesKey,oldValue:old,newValue:latest}));
      resolveFile(old);
    });
    expect(button('撤销库操作').disabled).toBe(true);
    expect(localStorage.getItem(savedPalettesKey)).toBe(latest);
    await click('刷新配色库');
    expect(libraryItems()[0].textContent).toContain('远端更新');
    await click('重试恢复');
    expect(libraryItems()).toHaveLength(2);
  });

  it.each(['{ unreadable', '[{"id":"bad"}]'])('allows a byte-faithful original backup without overwriting damaged data: %s', async raw => {
    await act(async () => root.unmount());
    localStorage.setItem(savedPalettesKey,raw);
    root=createRoot(host);
    await act(async () => root.render(createElement(App)));
    const download = vi.spyOn(ui,'download').mockImplementation(()=>{});
    await click('我的配色');
    await click('下载原始备份');
    expect(await download.mock.calls[0][0].text()).toBe(raw);
    expect(localStorage.getItem(savedPalettesKey)).toBe(raw);
    await click('关闭');
    await click('保存');
    expect(button('保存方案').disabled).toBe(true);
    expect(localStorage.getItem(savedPalettesKey)).toBe(raw);
  });

  it('recovers a library with no valid entries after a failed repair-file read', async () => {
    await click('保存');
    await click('保存方案');
    const saved = JSON.parse(localStorage.getItem(savedPalettesKey)!)[0];
    await act(async () => root.unmount());
    const damaged = '[{"id":"broken","kind":"qualitative","name":"损坏记录","colors":["BAD"]}]';
    localStorage.setItem(savedPalettesKey, damaged);
    root = createRoot(host);
    await act(async () => root.render(createElement(App)));
    await click('我的配色');
    const download = vi.spyOn(ui, 'download').mockImplementation(() => {});
    await click('下载原始备份');
    expect(await download.mock.calls[0][0].text()).toBe(damaged);
    expect(find('.library-repair').textContent).toContain('保留 0 条可读记录');
    expect(host.querySelector('.library-repair [type="checkbox"]')).toBeNull();
    expect(find('.library-repair').textContent).not.toContain('确认重建配色库');

    const picker = find<HTMLInputElement>('.library-repair input[type="file"]');
    Object.defineProperty(picker, 'files', { configurable: true, value: [{ size: 0,
      arrayBuffer: () => Promise.reject(new Error('模拟读取失败')) }] });
    await act(async () => picker.dispatchEvent(new Event('change', { bubbles: true })));
    expect(find('.library-repair [role="alert"]').textContent).toContain('模拟读取失败');
    expect(localStorage.getItem(savedPalettesKey)).toBe(damaged);

    Object.defineProperty(picker, 'files', { configurable: true, value: [{ size: 0,
      arrayBuffer: async () => new TextEncoder().encode(JSON.stringify([saved])).buffer }] });
    await act(async () => picker.dispatchEvent(new Event('change', { bubbles: true })));
    expect(find('.library-repair').textContent).toContain('从备份追加 1 条');
    await act(async () => find<HTMLInputElement>('.library-repair [type="checkbox"]').click());
    await click('确认重建配色库');
    expect(JSON.parse(localStorage.getItem(savedPalettesKey)!)).toMatchObject([{ id: saved.id, name: saved.name }]);
  });

  it('keeps the draft open and does not mark the working palette saved when storage is full', async () => {
    await click('保存');
    await input('dialog input[required]', '等待保存');
    const original = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype,'setItem').mockImplementation(function(this: Storage,key,value) {
      if (key === savedPalettesKey) throw new DOMException('full','QuotaExceededError');
      original.call(this,key,value);
    });
    await click('保存方案');
    expect(localStorage.getItem(savedPalettesKey)).toBeNull();
    expect(find<HTMLInputElement>('dialog input[required]').value).toBe('等待保存');
    expect(find('.palette-name').textContent).not.toContain('等待保存');
    expect(find('dialog [role="alert"]').textContent).toMatch(/存储|写入|空间/);
  });

  it('falls through structurally damaged preferences without discarding generated legacy palettes', () => {
    const legacy = { kind: 'qualitative', editedColors: ['#000001', '#FFEE42'] };
    localStorage.setItem('scientific-palette-preferences:v2', JSON.stringify(legacy));
    for (const recipe of [null, {}, { colors: ['BAD'] }, { colors: legacy.editedColors, kind: 'unknown' }]) {
      expect(readPreferences(JSON.stringify({ recipe }))).toEqual(legacy);
    }
    for (const key of ['origin','sourceOrigin']) {
      const damaged = { kind: 'qualitative', colors: ['#bad0', '#334'] };
      expect(readPreferences(JSON.stringify({ recipe: legacy, [key]: damaged }))).toEqual(legacy);
    }
    for (const valid of [{ custom: true, count: 7, seedHue: 41 }, { kind: 'sequential', paletteId: 'viridis', count: 6, editedColors: null }]) {
      expect(readPreferences(JSON.stringify(valid))).toEqual(valid);
    }
  });

  it.each([undefined, { retention: 30 }])('resets whole-palette edits to visible imported colors with no active changes (%j)', async adjustments => {
    const visible = ['#112233', '#445566'];
    await importPalette(JSON.stringify({ colors: visible, adjustmentBase: ['#557799','#AA7733'], adjustments }));
    await click('提亮');
    expect(colors()).not.toEqual(visible);
    await click('整体调整归零');
    expect(colors()).toEqual(visible);
  });

  it.each(['v1','v2'])('loads %s preferences behind an unreadable newer version and keeps the original saved library untouched', async version => {
    await act(async () => root.unmount());
    const legacy = { kind: 'qualitative', name: '论文基准', id: 'legacy', colors: ['#225690','#E49332','#458765'], locks:[false,true,false] };
    const backup = JSON.stringify([legacy]);
    localStorage.setItem('scientific-palette-library:v1',backup);
    localStorage.setItem('scientific-palette-preferences:v3','{');
    localStorage.setItem(`scientific-palette-preferences:${version}`,JSON.stringify({ ...legacy, colors: undefined, editedColors:legacy.colors, chartKind:'scatter', anchorIndex:2 }));
    root = createRoot(host);
    await act(async () => root.render(createElement(App)));
    expect(colors()).toEqual(legacy.colors);
    expect(swatches()[1].locked).toBe(true);
    expect(find<HTMLSelectElement>('[aria-label="预览图型"]').value).toBe('scatter');
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    expect(localStorage.getItem(preferencesKey)).toBe('{');
    await click('加深');
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    expect(JSON.parse(localStorage.getItem(preferencesKey)!).recipe.colors).toEqual(colors());
    await click('我的配色');
    await click('载入', libraryItems()[0]);
    expect(colors()).toEqual(legacy.colors);
    expect(localStorage.getItem('scientific-palette-library:v1')).toBe(backup);
  });

  it('protects a locked colour even if an imported adjustment baseline contains a different value', async () => {
    const original = colors();
    await importPalette(JSON.stringify({ schemaVersion: 1, kind: 'qualitative', colors: original, locks: [true],
      adjustmentBase: ['#222222', ...original.slice(1)] }));
    await click('提亮');
    expect(colors()[0]).toBe(original[0]);
    expect(colors()[1]).not.toBe(original[1]);
  });

  it('emphasizes the selected group regardless of whether retention or selection was set first', async () => {
    const original = colors();
    await input('[aria-label="原色保留"]', '40');
    await act(async () => find<HTMLButtonElement>('[aria-label^="编辑颜色 2 "]').click());
    expect(colors()).toEqual(original);
    await input('[aria-label="强调程度"]', '50');
    const after = colors();
    expect(after).not.toEqual(original);
    await click('整体调整归零');
    await input('[aria-label="原色保留"]', '40');
    await input('[aria-label="强调程度"]', '50');
    expect(colors()).toEqual(after);
  });

  it('retains the whole-palette pivot across selection, library reload and subsequent adjustments until reset', async () => {
    await select('#export-format', 'json');
    const original = colors();
    await input('[aria-label="整体色相"]', '20');
    await input('[aria-label="色相跨度"]', '24');
    const current = colors();
    await click('提亮');
    const brighter = colors();
    await click('撤销');
    await act(async () => find<HTMLButtonElement>('[aria-label^="编辑颜色 2 "]').click());
    const selected = { colors: current, anchorIndex: 1, adjustmentAnchorIndex: 0, adjustments: { hue: 20, span: 24 } };
    expect(exportJSON()).toMatchObject(selected);
    await click('保存');
    await click('保存方案');
    await click('加深');
    await click('我的配色');
    await click('载入', libraryItems()[0]);
    expect(exportJSON()).toMatchObject(selected);
    await click('提亮');
    expect(colors()).toEqual(brighter);
    await click('整体调整归零');
    expect(colors()).toEqual(original);
    expect(exportJSON()).not.toHaveProperty('adjustmentAnchorIndex');
  });

  it('keeps the mobile floating preview and main figure on the same side of the before/after switch', async () => {
    const initial = colors()[0];
    await click('提亮');
    const after = colors()[0];
    expect(after).not.toBe(initial);
    await click('查看调整前');
    await click('悬浮预览');
    const strokes = () => ['.chart-paper', '.preview-dock'].map(selector =>
      find(`${selector} [data-group="group-01"] path`).getAttribute('stroke'));
    expect(strokes()).toEqual([initial, initial]);
    expect(find('.preview-dock').textContent).toContain('调整前');
    await click('查看当前方案');
    expect(strokes()).toEqual([after, after]);
    expect(find('.preview-dock').textContent).not.toContain('调整前');
  });

  it('moves the selected group, lock, stable ID and figure sample together, including reverse and undo', async () => {
    await select('#export-format', 'json');
    await click('实验组设置');
    await input('[aria-label="实验组 1 名称"]', '空白对照');
    await input('[aria-label="实验组 2 名称"]', '空白对照');
    expect(button('应用组名').disabled).toBe(true);
    await input('[aria-label="实验组 2 名称"]', '处理样品');
    await click('应用组名');
    await click('锁定颜色 1');
    const before = swatches();
    expect(before[0]).toMatchObject({ name: '空白对照', locked: true });
    const id = exportJSON().groups[0].id;
    const geometry = () => find(`[data-group="${id}"] path`).getAttribute('d');
    const path = geometry();
    expect(path).toContain('L');
    await click('将当前颜色右移');
    expect(swatches()).toEqual([before[1], before[0], ...before.slice(2)]);
    expect(exportJSON()).toMatchObject({ anchorIndex: 1, locks: [false, true, false, false, false] });
    expect(exportJSON().groups[1]).toMatchObject({ id, name: '空白对照' });
    expect(geometry()).toBe(path);
    expect(find(`[data-group="${id}"] path`).getAttribute('stroke')).toBe(before[0].color);
    expect(button('删除').disabled).toBe(true);
    await click('反转');
    expect(swatches()[3]).toEqual(before[0]);
    await click('撤销');
    expect(swatches()[1]).toEqual(before[0]);
    await click('撤销');
    expect(swatches()).toEqual(before);
  });

  it.each(['field', 'difference', 'phase'])('compares the reversed %s colour scale by numeric position, then undoes once', async scenario => {
    await select('[aria-label="常用实验场景"]', scenario);
    const stops = () => [...host.querySelectorAll('.chart-paper [data-layer="colorbar"] stop')].map(stop => stop.getAttribute('stop-color'));
    const original = colors();
    const initial = stops();
    expect(initial).toHaveLength(257);
    await click('反转');
    const reversed = stops();
    expect(reversed).not.toEqual(initial);
    await click('查看调整前');
    expect(stops()).toEqual(initial);
    expect(colors()).toEqual([...original].reverse());
    await click('查看当前方案');
    expect(stops()).toEqual(reversed);
    await click('撤销');
    expect(colors()).toEqual(original);
    expect(stops()).toEqual(initial);
  });

  it('keeps the explicit lower tick of a decimal symmetric scale through import, mapping and export', async () => {
    const scale = { min: 0.1, center: 0.2, max: 0.3, symmetric: true, ticks: [0.1, 0.2, 0.3] };
    await importPalette(JSON.stringify({ kind: 'diverging', colors: ['#A00', '#FFF', '#00A'], scale }));
    await click('数值映射');
    expect(find<HTMLInputElement>('dialog input[type="number"]:disabled').value).toBe('0.1');
    await click('应用映射');
    await select('#export-format', 'json');
    expect(exportJSON().scale).toMatchObject(scale);
    await importPalette(JSON.stringify(exportJSON()));
    expect(exportJSON().scale).toMatchObject(scale);
  });

  it('retains field limits and custom ticks when switching scenes through a Pearson preset', async () => {
    await select('[aria-label="常用实验场景"]', 'difference');
    await select('#export-format', 'json');
    const r = exportJSON();
    const scale = { ...r.scale, min: -20, max: 60, ticks: [-20, 0, 60] };
    await importPalette(JSON.stringify({ ...r, scale }));
    await select('[aria-label="常用实验场景"]', 'correlation');
    expect(exportJSON()).toMatchObject({ scale: { min: -1, center: 0, max: 1 }, fieldScale: scale });
    await select('[aria-label="常用实验场景"]', 'difference');
    expect(exportJSON().scale).toEqual(scale);
  });

  it('keeps all Pearson labels and code on the fixed domain and restores the other field after a JSON round trip', async () => {
    await select('[aria-label="常用实验场景"]', 'difference');
    const labels = () => swatches().map(s => s.name);
    expect(labels()).toEqual(['-5', '-2.5', '0', '6', '12']);
    await select('[aria-label="预览图型"]', 'correlation');
    expect(labels()).toEqual(['-1','-0.5','0','0.5','1']);
    expect(find('.chart-preview desc').textContent).toBe('-1 至 1，中心 0');
    await click('数值映射');
    expect(host.querySelectorAll('dialog input[type="number"]:disabled')).toHaveLength(3);
    await click('应用映射');
    await select('#export-format', 'colormap');
    expect(find('.export-preview').textContent).toContain('TwoSlopeNorm(vmin=-1, vcenter=0, vmax=1)');
    await select('#export-format', 'excel');
    expect(Array.from(host.querySelectorAll('.export-preview tbody tr'), row => row.children[1].textContent)).toEqual(labels());
    await click('原文');
    expect(find('.export-preview').textContent).toContain('1,-1,Control point');
    await select('#export-format', 'json');
    const saved = exportJSON();
    expect(saved.scale).toMatchObject({ min: -1, center: 0, max: 1 });
    await importPalette(JSON.stringify(saved));
    await select('[aria-label="预览图型"]', 'heatmap');
    expect(labels()).toEqual(['-5','-2.5','0','6','12']);
  });

  it('reserves named matches for locked groups and requires manual assignment for unrelated groups with the same number', async () => {
    await click('保存');
    await click('保存方案');
    const source = colors();
    const target = ['#102030','#203040','#304050','#405060','#506070'];
    await importPalette(JSON.stringify({ colors: target, kind: 'qualitative', locks: [false,false,true],
      groups: ['额外样品', '组 A', '组 C', '改名样品', '组 E'].map(name => ({ name })) }));
    await click('我的配色');
    await click('复用组色');
    expect(colors()).toEqual(target);
    const sourceFor = (index: number) => find<HTMLSelectElement>(`[aria-label="实验组 ${index} 的来源"]`);
    expect(sourceFor(4).value).toBe('-1');
    expect(sourceFor(3).disabled).toBe(true);
    expect(sourceFor(4).querySelector<HTMLOptionElement>('option[value="0"]')?.disabled).toBe(true);
    expect(sourceFor(4).querySelector<HTMLOptionElement>('option[value="2"]')?.disabled).toBe(true);
    await select('[aria-label="实验组 4 的来源"]','3');
    await click('应用组色');
    expect(colors()).toEqual([target[0],source[0],target[2],source[3],source[4]]);
    await click('撤销');
    expect(colors()).toEqual(target);
  });

  it('applies the actual sidebar colours without losing the locked colour, active group, roles or plot', async () => {
    await select('[aria-label="预览图型"]','raman');
    await select('#export-format','json');
    await click('色环选择颜色 3');
    await select('[aria-label="实验关系"]','control');
    await click('锁定颜色 2');
    const before = exportJSON();
    const choice = find<HTMLButtonElement>('.sidebar .palette-list button:nth-child(4)');
    const target = [...choice.querySelectorAll<HTMLElement>('.mini-strip i')].map(el => el.style.backgroundColor);
    expect(target).toHaveLength(5);
    await act(async () => choice.click());
    expect(exportJSON()).toMatchObject({ chartKind:'raman',locks:before.locks, anchorIndex:2,relation:'control', groups:before.groups });
    expect(colors()[1]).toBe(before.colors[1]);
    expect([...host.querySelectorAll<HTMLElement>('.editor-color')].map(el => el.style.backgroundColor)).toEqual(target);
    await click('撤销');
    expect(exportJSON()).toEqual(before);
  });

  it('offers only usable recommendations after expanding a smaller source palette and explains its limit in the catalog', async () => {
    await select('[aria-label="颜色数量"]','12');
    await click('锁定颜色 2');
    const strips = [...host.querySelectorAll('.palette-list button .mini-strip')];
    expect(strips.length).toBeGreaterThan(0);
    for (const strip of strips) {
      expect(strip.children).toHaveLength(12);
      expect((strip.children[1] as HTMLElement).style.backgroundColor).toBe(find<HTMLElement>('.editor-color:nth-child(2)').style.backgroundColor);
    }
    await click('色板资源');
    const cards = [...host.querySelectorAll<HTMLButtonElement>('.resource-grid button')];
    const source = cards.find(b => b.textContent?.includes('Dark2'))!;
    expect(source.disabled).toBe(true);
    expect(source.textContent).toContain('最多 8 色');
    const compatible = cards.find(b => b.textContent?.includes('Paired'))!;
    const preview = [...compatible.querySelectorAll<HTMLElement>('i')].map(i => i.style.backgroundColor);
    await act(async () => compatible.click());
    expect([...host.querySelectorAll<HTMLElement>('.editor-color')].map(el => el.style.backgroundColor)).toEqual(preview);
    await click('连续型');
    await click('类别型');
    expect(colors()).toHaveLength(12);
    expect(button('类别型').getAttribute('aria-pressed')).toBe('true');
    expect(find<HTMLSelectElement>('[aria-label="预览图型"]').value).toBe('line');
  });

  it('clears the leader relationship on explicit deletion without assigning another sample as the control', async () => {
    await select('[aria-label="实验关系"]','control');
    await select('#export-format', 'json');
    const prior = exportJSON();
    expect(prior.groups[0].role).toBe('对照组');
    await click('删除');
    expect(exportJSON().relation).toBe('equal');
    expect(colors()).toEqual(prior.colors.slice(1));
    expect(find('.link-feedback').textContent).toContain('已删除对照组');
    await click('撤销');
    expect(exportJSON()).toEqual(prior);
  });

  it('retains locked tail groups on resize, rejects infeasible counts and restores a full resize in one undo', async () => {
    for (const i of [3, 4, 5]) await click(`锁定颜色 ${i}`);
    const before = swatches();
    await select('select[aria-label="颜色数量"]', '2');
    expect(swatches()).toEqual(before);
    expect(find('.link-feedback').textContent).toContain('锁定');
    await click('减少颜色');
    expect(swatches()).toEqual([before[0], ...before.slice(2)]);
    await click('撤销');
    expect(swatches()).toEqual(before);
    await select('select[aria-label="颜色数量"]', '8');
    expect(swatches()).toHaveLength(8);
    expect(swatches().slice(0, 5)).toEqual(before);
    expect(new Set(colors()).size).toBe(8);
    expect(new Set(swatches().map(row => row.name)).size).toBe(8);
    await click('撤销');
    expect(swatches()).toEqual(before);
  });

  it('coalesces slider movement into one undo and keeps vision, export and wheel views independent', async () => {
    const before = colors();
    const slider = find<HTMLInputElement>('[aria-label="整体色相"]');
    await act(async () => { slider.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    for (const value of ['8', '21', '63']) await input('[aria-label="整体色相"]', value);
    await act(async () => { slider.dispatchEvent(new Event('pointerup', { bubbles: true })); });
    const after = colors();
    expect(after.every((color, i) => color !== before[i])).toBe(true);
    await select('[aria-label="视觉模式"]', 'grayscale');
    await select('#export-format', 'json');
    await click('OKLCH');
    expect(exportJSON().colors).toEqual(after);
    await click('撤销');
    expect(colors()).toEqual(before);
    expect(slider.value).toBe('0');
    expect(button('撤销').disabled).toBe(true);
    expect(find('.chart-preview svg title').textContent).toContain('灰度');
    expect(button('OKLCH').getAttribute('aria-pressed')).toBe('true');
    expect(exportJSON().colors).toEqual(before);
    await click('重做');
    expect(colors()).toEqual(after);
    expect(slider.value).toBe('63');
  });

  it('uses the focused wheel marker for keyboard adjustments and undoes a held key as one gesture', async () => {
    await click('锁定颜色 4');
    const before = colors();
    const marker = button('色环选择颜色 3');
    for (const type of ['keydown','keydown','keyup']) {
      await act(async () => { marker.dispatchEvent(new KeyboardEvent(type, { key: 'ArrowRight', shiftKey: true, bubbles: true })); });
    }
    expect(marker.getAttribute('aria-pressed')).toBe('true');
    expect(colors().map((c,i) => c === before[i])).toEqual([false,false,false,true,false]);
    await click('撤销');
    expect(colors()).toEqual(before);
  });

  it('resets to the actual imported JSON with its own groups, locks and paper settings, even after a later edit', async () => {
    const original = colors();
    const imported = {
      schemaVersion: 2, name: '光谱样品', kind: 'qualitative', colors: ['#376A89', '#A96520', '#2E9155'],
      locks: [false, false, true], anchorIndex: 1, chartKind: 'raman', settings: { widthMm: 180 },
      groups: ['空白', '配方 A', '配方 B'].map((name, i) => ({ id: `sample-${i}`, name })),
      origin: { kind: 'qualitative', colors: original },
    };
    await importPalette(JSON.stringify(imported));
    await select('#export-format', 'json');
    const before = swatches();
    expect(colors()).toEqual(imported.colors);
    expect(before.map(row => row.name)).toEqual(imported.groups.map(g => g.name));
    await click('提亮');
    const modified = colors();
    expect(modified[0]).not.toBe(imported.colors[0]);
    expect(modified[2]).toBe(imported.colors[2]);
    await click('反转');
    await click('重置');
    expect(swatches()).toEqual(before);
    expect(exportJSON()).toMatchObject({ name: imported.name, chartKind: 'raman', anchorIndex: 1, locks: imported.locks });
    expect(exportJSON().origin.colors).toEqual(original);
    expect(find('.chart-preview svg').getAttribute('width')).toBe('180mm');
    await click('撤销');
    expect(colors()).toEqual([...modified].reverse());
  });

  it('preserves the last library undo after confirming an unchanged name and project', async () => {
    await click('保存');
    await input('dialog input[required]', '循环实验');
    await click('保存方案');
    await click('我的配色');
    await click('改名与分类');
    await click('确定');
    await click('改名与分类');
    await input('[aria-label="名称"]', ' 循环实验 ');
    await input('[aria-label="课题"]', ' ');
    await click('确定');
    await click('撤销库操作');
    expect(libraryItems()).toHaveLength(0);
  });

  it('keeps the latest saved name and version through color undo and redo within one scheme', async () => {
    const initial = colors();
    await select('#export-format', 'json');
    await click('加深');
    const edited = colors();
    await click('保存');
    await input('dialog input[required]', 'XRD A');
    await click('保存方案');
    await click('撤销');
    expect(exportJSON()).toMatchObject({ name: 'XRD A', version: 1, colors: initial });
    await click('保存');
    await select('dialog select', find<HTMLSelectElement>('dialog select').options[1].value);
    await input('dialog input[required]', 'XRD B');
    await click('保存方案');
    await click('重做');
    expect(exportJSON()).toMatchObject({ name: 'XRD B', version: 2, colors: edited });
    await click('连续型');
    await click('保存');
    await input('dialog input[required]', '光强梯度');
    await click('保存方案');
    await click('撤销');
    expect(exportJSON()).toMatchObject({ name: 'XRD B', version: 2, colors: edited });
    await click('重置');
    expect(exportJSON()).toMatchObject({ name: 'ColorBrewer Dark2', version: 1, colors: initial });
    await click('撤销');
    expect(exportJSON()).toMatchObject({ name: 'XRD B', version: 2, colors: edited });
  });

  it('backs up both versions, appends a collision-safe family, undoes the restore and reloads the right version', async () => {
    const files: Blob[] = [];
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL(blob: Blob) { files.push(blob); return 'blob:backup'; }
      static revokeObjectURL() {}
    });
    const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const first = swatches();
    await click('保存');
    await input('dialog input[required]', '循环实验');
    await input('dialog input[list="projects"]', '储能论文');
    await click('保存方案');
    await click('锁定颜色 3');
    await click('加深');
    const second = swatches();
    expect(second[0].color).not.toBe(first[0].color);
    await click('保存');
    const familySelect = find<HTMLSelectElement>('dialog select');
    await select('dialog select', familySelect.options[1].value);
    await click('保存方案');
    await select('#export-format', 'json');
    expect(exportJSON()).toMatchObject({name: '循环实验', version: 2});
    await click('我的配色');
    expect(libraryItems()).toHaveLength(2);
    const version = (v: number) => libraryItems().find(row => row.textContent?.includes(`v${v}`))!;
    expect(version(2).textContent).toContain('储能论文');
    await click('收藏 循环实验', version(2));
    await click('备份全部');
    expect(anchor).toHaveBeenCalledTimes(1);
    const backup = await files[0].text();
    const [newest, oldest] = JSON.parse(backup).palettes;
    expect(newest).toMatchObject({ version: 2, family: oldest.family, favorite: true, colors: second.map(row => row.color) });
    expect(oldest).toMatchObject({ version: 1, favorite: false, colors: first.map(row => row.color) });
    await restoreFromFile(backup);
    expect(libraryItems()).toHaveLength(4);
    await click('版本历史', libraryItems()[0]);
    expect(libraryItems()).toHaveLength(2);
    expect(version(1).textContent).toContain('循环实验');
    expect(version(2).textContent).toContain('循环实验');
    await click('显示全部版本组');
    await click('撤销库操作');
    expect(libraryItems()).toHaveLength(2);
    await restoreFromFile(JSON.stringify({ palettes: [newest, { ...oldest, colors: ['#BAD'] }] }));
    expect(find('dialog [role="status"]').textContent).toContain('损坏');
    expect(libraryItems()).toHaveLength(2);
    await select('[aria-label="收藏筛选"]', '已收藏');
    expect(libraryItems()).toHaveLength(1);
    expect(libraryItems()[0].textContent).toContain('v2');
    await click('版本历史', libraryItems()[0]);
    await click('载入', version(1));
    expect(swatches()).toEqual(first);
    await click('我的配色');
    await select('[aria-label="收藏筛选"]', '最近使用');
    expect(libraryItems().map(row => row.textContent?.match(/v\d+/)?.[0])).toEqual(['v1','v2']);
    await click('载入', version(2));
    expect(swatches()).toEqual(second);
    await click('提亮');
    await click('重置');
    expect(swatches()).toEqual(second);
  });

  it('shows the actual improved colours before committing, preserves the anchor and lock, and undoes once', async () => {
    await importPalette('#23547E, #245580, #9F421D, #45815A');
    await click('锁定颜色 3');
    const before = swatches();
    const preview = async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        await click('智能改善');
        await act(async () => vi.dynamicImportSettled());
        await select('[aria-label="改善目标"]', 'distinction');
        await act(async () => {
          await vi.dynamicImportSettled();
          await vi.runAllTimersAsync();
        });
      } finally {
        vi.useRealTimers();
      }
      expect(button('应用改善').disabled).toBe(false);
      expect(swatches()).toEqual(before);
      const [current, proposed] = [...host.querySelectorAll('dialog article')];
      const metric = (node: Element) => Number(find('dd', node).textContent);
      expect(metric(proposed)).toBeGreaterThan(metric(current));
      const series = [...proposed.querySelectorAll('[data-group] > path:first-of-type')].map(p => p.getAttribute('stroke'));
      expect(series).toHaveLength(4);
      expect(series[0]).toBe(before[0].color);
      expect(series[2]).toBe(before[2].color);
      return series;
    };
    await preview();
    await click('取消');
    expect(swatches()).toEqual(before);
    const expected = await preview();
    await click('应用改善');
    expect(colors()).toEqual(expected);
    expect(swatches()[2]).toEqual(before[2]);
    await click('撤销');
    expect(swatches()).toEqual(before);
  });

  it('applies B exactly as previewed without changing the chosen chart, then returns to A in one undo', async () => {
    await select('[aria-label="预览图型"]', 'xrd');
    await click('锁定颜色 2');
    const before = swatches();
    await click('方案对比');
    await act(async () => vi.dynamicImportSettled());
    await select('[aria-label="方案 B"]', 'set2');
    const [a, b, c] = [...host.querySelectorAll('dialog article')];
    const curves = (panel: Element) => [...panel.querySelectorAll('[data-panel="xrd"] [data-group] > path')];
    expect(curves(a)).toHaveLength(before.length);
    const paths = (panel: Element) => curves(panel).map(path => path.getAttribute('d'));
    expect(paths(b)).toEqual(paths(a));
    expect(paths(c)).toEqual(paths(a));
    const candidate = curves(b).map(path => path.getAttribute('stroke'));
    expect(candidate[1]).toBe(before[1].color);
    expect(candidate).not.toEqual(colors());
    await click('采用方案 B');
    expect(colors()).toEqual(candidate);
    expect(find<HTMLSelectElement>('[aria-label="预览图型"]').value).toBe('xrd');
    await click('撤销');
    expect(swatches()).toEqual(before);
  });

  it('offers the exact pre-adjustment colours in comparison B including 12 editable colours', async () => {
    await select('#color-count', '12');
    const original = colors();
    await importPalette(original.join(', '));
    await click('加深');
    const dark = colors();
    await click('方案对比');
    await act(async () => vi.dynamicImportSettled());
    expect(find<HTMLSelectElement>('[aria-label="方案 B"]').selectedOptions[0].textContent).toContain('调整前');
    expect(find<HTMLSelectElement>('[aria-label="方案 C"]').value).toBeTruthy();
    await click('采用方案 B');
    expect(colors()).toEqual(original);
    await click('撤销');
    expect(colors()).toEqual(dark);
  });
});

it.each(['ascending', 'descending'])('uses the latest version when appending to a restored family in %s order', async order => {
  const base = { kind: 'qualitative', colors: ['#143550', '#A55436'] };
  const v1 = { ...base, family: 'spectrum', id: 'old', version: 1, name: '光谱初稿', project: '预实验' };
  const v2 = { ...base, family: 'spectrum', id: 'new', version: 2, name: '光谱定稿', project: '薄膜研究' };
  const other = { ...base, id: 'other', name: '对照组' };
  const palettes = order === 'ascending' ? [v1, other, v2] : [v2, other, v1];
  await click('我的配色');
  await restoreFromFile(JSON.stringify({ schemaVersion: 2, palettes }));
  await click('关闭');
  await click('保存');
  const choices = find<HTMLSelectElement>('dialog select').options;
  expect(choices).toHaveLength(3);
  expect(choices[1].textContent).toContain('光谱定稿 薄膜研究');
  await select('dialog select', choices[1].value);
  await click('保存方案');
  expect(JSON.parse(localStorage.getItem(savedPalettesKey)!)[0]).toMatchObject({
    family: v2.family, version: 3, name: v2.name, project: v2.project,
  });
});
