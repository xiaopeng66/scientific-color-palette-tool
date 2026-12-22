// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataPanel } from '../src/DataPanel';
import { MappingPanel } from '../src/MappingPanel';
import { decodeSavedPalettes, importWork, nextPaletteName, parseImportedPalette, restoreLibrary, updateLibraryItem } from '../src/saved-palettes';
import { exportPalette } from '../src/exporters';
import { exportMetadata, namedAlignment, readRecipe, readWork, type Recipe } from '../src/studio-model';
import { useStudio } from '../src/use-studio';

const original = { id: 'sample', name: '基准实验', kind: 'diverging' as const, colors: ['#CA0020', '#F7F7F7', '#0571B0'], locks: [true, false, true], centerValue: 1.5 };

const cleanRecipe = readRecipe({ kind: 'qualitative', colors: ['#112233', '#445566', '#778899'], groups: [
  { id: 'target-1', name: 'Control' }, { id: 'target-2', name: 'Control (2)' }, { id: 'target-3', name: '样品' },
] });
const ambiguousInput = { kind: 'qualitative', colors: ['#112233', '#445566', '#778899'], groups: [
  { id: 'source-1', name: 'Control' }, { id: 'source-2', name: ' Control ' }, { id: 'source-3', name: '样品' },
] };

it('refuses oversized library backups and preserves the existing library', () => {
  const current = [{ id: 'keep', name: '已保存样例', kind: 'qualitative' as const, colors: ['#123456', '#ABCDEF'], locks: [] }];
  const backup = JSON.stringify({ palettes: [{ ...current[0], id: 'incoming' }] }).padEnd(8 * 1024 * 1024 + 1, ' ');
  expect(() => restoreLibrary(backup, current)).toThrow(/8 MiB/);
  expect(current).toHaveLength(1);
  expect(current[0].id).toBe('keep');
});

describe('saved palette round trips', () => {
  it.each([
    [{ kind: 'sequental' }, /数据类型/],
    [{ scale: { min: -2, max: 42, scale: 'log' } }, /对数/],
    [{ scale: { min: 25, max: 10 } }, /上限/],
    [{ scale: { ticks: [0, 2, 1] } }, /刻度/],
    [{ scale: { ticks: '1,2' } }, /格式/],
    [{ fieldScale: { min: 1, max: 1 } }, /上限/],
    [{ locks: ['true', false] }, /锁定/],
    [{ kind: 'qualitative', chartKind: 'heatmap' }, /图型/],
    [{ chartKind: 'correlation' }, /图型/],
    [{ chartKind: 'xdr' }, /图型/],
    [{ kind: 'qualitative', relation: 'controll' }, /实验关系/],
    [{ anchorIndex: 9 }, /基准色/],
    [{ adjustmentAnchorIndex: -1 }, /基准色/],
    [{ adjustments: { lightness: 150 } }, /lightness/],
    [{ adjustmentBase: ['#123'] }, /原始色值/],
    [{ settings: { error: 'semm' } }, /error/],
    [{ settings: { widthMm: 2000 } }, /widthMm/],
    [{ settings: { fontSize: -2 } }, /fontSize/],
    [{ settings: { showTicks: 'false' } }, /showTicks/],
    [{ groups: [{}, {}, {}] }, /组数/],
    [{ groups: [{ name: 'A' }, null] }, /组名/],
    [{ origin: { kind: 'qualitative', colors: ['#bad0', '#345'] } }, /原始方案/],
    [{ sourceOrigin: { kind: 'qualitative', colors: ['#222', '#333'], settings: { error: 'std' } } }, /原始方案/],
    [{ origin: {} }, /原始方案/],
  ] as const)('rejects an explicit invalid field without rewriting its scientific meaning (%j)', (patch, reason) => {
    const bad = { schemaVersion: 2, name: '场强', id: 'bad', kind: 'sequential', colors: ['#000', '#FFF'], ...patch };
    expect(() => importWork(JSON.stringify(bad), 'qualitative')).toThrow(reason);
    expect(decodeSavedPalettes(JSON.stringify([bad, original])).map(item => item.id)).toEqual([original.id]);
    expect(() => restoreLibrary(JSON.stringify([bad]), [original])).toThrow(/损坏/);
  });

  it('keeps a single explicit correlation mode and rejects conflicting continuous and binned settings', () => {
    const input = { ...original, chartKind: 'correlation', centerValue: 0 };
    const field = { min: -8, center: 2, max: 25 };
    const effective = { min: -1, center: 0, max: 1 };
    for (const pair of [
      { scale: { ...effective, continuous: false }, fieldScale: field },
      { scale: effective, fieldScale: { ...field, continuous: false } },
      { scale: { ...field, continuous: false } },
    ]) {
      const work = importWork(JSON.stringify({ ...input, ...pair }), 'diverging');
      expect(work.recipe.scale).toMatchObject({ ...field, continuous: false });
      expect(exportMetadata(work)).toMatchObject({ scale: { ...effective, continuous: false }, fieldScale: { ...field, continuous: false } });
    }
    const text = JSON.stringify({ ...input, scale: { ...effective, continuous: false }, fieldScale: { ...field, continuous: true } });
    expect(() => importWork(text, 'diverging')).toThrow(/连续或离散/);
    expect(decodeSavedPalettes(`[${text}]`)).toEqual([]);
  });

  it('retains partial groups, lower case HEX backgrounds and generated legacy origins', () => {
    const work = importWork(JSON.stringify({ ...original, groups: [{ name: '对照' }], settings: { background: '#ffeebb' },
      origin: { paletteId: 'viridis', kind: 'sequential', count: 6 } }), 'diverging');
    expect(work.recipe.groups.map(group => group.name)).toEqual(['对照', '组 B', '组 C']);
    expect(work.recipe.settings.background).toBe('#FFEEBB');
    expect(work.sourceOrigin?.colors).toHaveLength(6);
  });

  it('requires explicit bounds when a legacy center cannot be expanded at double precision', () => {
    const legacy = { ...original, centerValue: 1e308 };
    expect(() => importWork(JSON.stringify(legacy), 'qualitative')).toThrow(/展开默认范围/);
    const scale = { min: 9e307, center: 1e308, max: 1.1e308 };
    expect(importWork(JSON.stringify({ ...legacy, scale }), 'qualitative').recipe.scale).toMatchObject(scale);
    const bounds = { min: scale.min, max: scale.max, ticks: [scale.min, scale.center, scale.max] };
    expect(importWork(JSON.stringify({ ...legacy, scale: bounds }), 'qualitative').recipe.scale).toMatchObject({ ...bounds, center: scale.center });
    const partial = { min: 8e307, center: 9e307 };
    expect(importWork(JSON.stringify({ ...legacy, scale: partial }), 'qualitative').recipe.scale).toMatchObject({ ...partial, max: legacy.centerValue });
  });

  it('rejects a visibly asymmetric domain despite a large offset of its center', () => {
    const scale = { min: 1e16, center: 1e16 + 2, max: 1e16 + 6, symmetric: true };
    expect(() => importWork(JSON.stringify({ ...original, scale }), 'qualitative')).toThrow(/对称/);
  });

  it('uses embedded locks and editing choices only where the outer entry has no explicit setting', () => {
    const inner = { locks: [true, false], linkRule: 'triadic', editMode: 'single', chartKind: 'raman' };
    const legacy = { name: '复测', id: 'A', kind: 'qualitative', colors: ['#123', '#456'], recipe: inner };
    const entries = restoreLibrary(JSON.stringify([legacy, { ...legacy, id: 'B', locks: [false, true], editMode: 'linked' }]), []);
    expect(entries[0].recipe).toMatchObject(inner);
    expect(entries[1].recipe).toMatchObject({ ...inner, locks: [false, true], editMode: 'linked' });
    expect(decodeSavedPalettes(JSON.stringify(entries))).toEqual(entries);
  });

  it('keeps a flat Raman recipe when restoring and reopening the normalized library', () => {
    const legacy = { id: 'a', name: '谱图', kind: 'qualitative', colors: ['#123', '#456'], chartKind: 'raman',
      settings: { widthMm: 180 }, anchorIndex: 1, relation: 'control', paletteId: 'set2', groups: [{ role: '样品' }, { role: '参比' }] };
    const restored = restoreLibrary(JSON.stringify({ schemaVersion: 1, palettes: [legacy] }), []);
    expect(restored[0].recipe).toMatchObject({ name: '谱图', colors: ['#112233', '#445566'], chartKind: 'raman',
      settings: { widthMm: 180 }, anchorIndex: 1, relation: 'control', paletteId: 'set2', groups: legacy.groups });
    expect(restoreLibrary(JSON.stringify(restored), [])).toEqual(restored);
  });

  it('rejects unsupported versions, ambiguous identities and duplicate family versions without touching the current library', () => {
    const current = [structuredClone(original)];
    const item = { ...original, family: 'f', version: 1 };
    const invalid = [{ schemaVersion: 999, palettes: [item] }, [{ ...item, schemaVersion: 999 }], [{ ...item, id: '  ' }],
      [{ ...item, family: '' }], [{ ...item, version: 0 }], [item, { ...item, id: 'b' }]];
    for (const backup of invalid) {
      expect(() => restoreLibrary(JSON.stringify(backup), current)).toThrow(RangeError);
      expect(current).toEqual([original]);
    }
    const valid = [item, { ...item, id: 'b', version: 2 }];
    expect(restoreLibrary(JSON.stringify({ schemaVersion: 2, palettes: valid }), current)).toHaveLength(3);
  });

  it('restores data meaning, center and locks from a JSON backup', () => {
    const backup = exportPalette(original.colors, 'json', { ...original, harmony: 'split', editMode: 'linked', linkRule: 'triadic' });
    const restored = parseImportedPalette(backup, 'qualitative');
    expect(restored.kind).toBe('diverging');
    expect(restored.centerValue).toBe(1.5);
    expect(restored.locks).toEqual([true, false, true]);
    expect(restored.colors).toEqual(original.colors);
    expect(restored.harmony).toBe('split');
    expect(restored.editMode).toBe('linked');
    expect(restored.linkRule).toBe('triadic');
  });

  it('migrates old records and isolates broken entries', () => {
    const legacy = { id: 'legacy', name: '旧色板', kind: 'qualitative', colors: ['#abc', '#336699'] };
    const decoded = decodeSavedPalettes(JSON.stringify([original, { ...legacy, id: 'broken', colors: ['bad'] }, legacy, original]));
    expect(decoded).toHaveLength(2);
    expect(decoded[0].centerValue).toBe(1.5);
    expect(decoded[1].colors).toEqual(['#AABBCC', '#336699']);
    expect(decoded[1].locks).toEqual([false, false]);
    expect(decoded[1].centerValue).toBe(0);
    expect(decoded[1].editMode).toBe('linked');
    expect(decoded[1].linkRule).toBe('preserve');
  });

  it('renames or removes one item while preserving other work and allows snapshot recovery', () => {
    const second = { ...original, id: 'second', name: '另一实验' };
    const snapshot = [original, second];
    const renamed = updateLibraryItem(snapshot, 'sample', ' 新名称 ');
    expect(renamed[0].name).toBe('新名称');
    expect(renamed[0].centerValue).toBe(1.5);
    expect(renamed[1]).toBe(second);
    expect(updateLibraryItem(renamed, 'sample', null)).toEqual([second]);
    expect(snapshot[0]).toEqual(original);
    expect(() => updateLibraryItem(snapshot, 'sample', ' ')).toThrow(RangeError);
  });

  it('does not overwrite a same-named palette or accept a two-color diverging import', () => {
    expect(nextPaletteName([original], original.name)).toBe('基准实验 (2)');
    expect(() => parseImportedPalette('{"kind":"diverging","colors":["#000000","#FFFFFF"]}', 'qualitative')).toThrow(RangeError);
  });

  it('reserves space for a copy suffix only on a collision without cutting a Unicode character', () => {
    const name = 'X'.repeat(32) + '-runA';
    expect(nextPaletteName([], name)).toBe(name);
    const full = '样'.repeat(35) + '🔬123';
    expect(nextPaletteName([], full)).toBe(full);
    const copy = '样'.repeat(35) + ' (2)';
    const library = [{ ...original, name: full }];
    expect(nextPaletteName(library, full)).toBe(copy);
    expect(nextPaletteName([...library, { ...original, name: copy }], full)).toBe('样'.repeat(35) + ' (3)');
  });

  it('marks both imported duplicates after preserving automatic numbering and schema 2 round trips', () => {
    const work = importWork(JSON.stringify(ambiguousInput), 'qualitative');
    expect(work.recipe.groups.map(group => group.name)).toEqual(['Control', 'Control (2)', '样品']);
    expect(work.recipe.groups.map(group => group.nameNeedsConfirmation ?? false)).toEqual([true, true, false]);
    const json = exportPalette(work.recipe.colors, 'json', exportMetadata(work));
    expect(JSON.parse(json).schemaVersion).toBe(2);
    expect(importWork(json, 'qualitative').recipe.groups).toEqual(work.recipe.groups);
    expect(readWork(JSON.parse(json))).toEqual(work);
    const ordinaryJson = exportPalette(cleanRecipe.colors, 'json', exportMetadata({ recipe: cleanRecipe, origin: cleanRecipe }));
    expect(JSON.parse(ordinaryJson).schemaVersion).toBe(2);
    expect(ordinaryJson).not.toContain('nameNeedsConfirmation');
  });

  it('does not align same-looking names when either imported side carries ambiguity', () => {
    const ambiguous = importWork(JSON.stringify(ambiguousInput), 'qualitative').recipe;
    expect(namedAlignment(ambiguous, cleanRecipe)).toEqual([-1, -1, 2]);
    expect(namedAlignment(cleanRecipe, ambiguous)).toEqual([-1, -1, 2]);
  });

  it('keeps ambiguous groups when migrating a flat library record and reloading the normalized library', () => {
    const legacy = { ...ambiguousInput, id: 'legacy-flat', name: '旧导入方案' };
    const migrated = decodeSavedPalettes(JSON.stringify([legacy]));
    const restored = decodeSavedPalettes(JSON.stringify(migrated))[0].recipe!;
    expect(restored.groups.map(group => group.name)).toEqual(['Control', 'Control (2)', '样品']);
    expect(namedAlignment(cleanRecipe, restored)).toEqual([-1, -1, 2]);
  });
});

describe('confirming duplicate group names', () => {
  let host: HTMLDivElement;
  let root: Root;
  const click = (text: string) => act(() => [...host.querySelectorAll('button')].find(button => button.textContent === text)!.click());
  const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent === text)!;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it('lets users confirm the normalized names in the group editor', () => {
    const work = importWork(JSON.stringify(ambiguousInput), 'qualitative');
    let studio: ReturnType<typeof useStudio>;
    function GroupEditor() {
      studio = useStudio(work);
      return createElement(MappingPanel, { studio, close: vi.fn() });
    }
    act(() => root.render(createElement(GroupEditor)));
    expect(host.textContent).toContain('待确认');
    click('应用组名');
    const json = exportPalette(studio!.r.colors, 'json', exportMetadata(studio!.work));
    const confirmed = importWork(json, 'qualitative').recipe;
    expect(confirmed.groups.map(group => group.name)).toEqual(['Control', 'Control (2)', '样品']);
    expect(namedAlignment(confirmed, cleanRecipe)).toEqual([0, 1, 2]);
    act(() => studio.step('past'));
    expect(namedAlignment(studio!.r, cleanRecipe)).toEqual([-1, -1, 2]);
  });

  it('restores name matching when the user explicitly adopts unique XY column names', () => {
    const recipe = importWork(JSON.stringify(ambiguousInput), 'qualitative').recipe;
    const apply = vi.fn();
    act(() => root.render(createElement(DataPanel, { recipe, apply, remove: vi.fn(), close: vi.fn() })));
    const textarea = host.querySelector<HTMLTextAreaElement>('[aria-label="粘贴实验数据"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'x\tControl\tControl (2)\t样品\n0\t1\t2\t3');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    click('预览数据');
    expect(host.textContent).toContain('请在实验组设置中核对');
    expect(button('应用数据').disabled).toBe(true);
    act(() => host.querySelector<HTMLInputElement>('[aria-label="已核对列与实验组对应关系"]')!.click());
    click('应用数据');
    expect(namedAlignment(apply.mock.calls[0][0], cleanRecipe)).toEqual([-1, -1, 2]);
    act(() => host.querySelector<HTMLInputElement>('[aria-label="采用列名作为组名"]')!.click());
    click('应用数据');
    const adopted = apply.mock.calls[1][0] as Recipe;
    expect(adopted.groups.map(group => group.name)).toEqual(['Control', 'Control (2)', '样品']);
    expect(adopted.groups.some(group => group.nameNeedsConfirmation)).toBe(false);
    expect(namedAlignment(adopted, cleanRecipe)).toEqual([0, 1, 2]);
  });
});
