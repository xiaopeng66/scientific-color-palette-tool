// @vitest-environment jsdom
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createPaperPackage } from '../src/paper-package';
import { renderFigure } from '../src/Preview';
import { bindXY, parseXY, previewXY } from '../src/xy-data';
import { readRecipe } from '../src/studio-model';

describe('XY paper artifacts', () => {
  it('shows repeated observations once in marker-free line figures, with all observations counted', async () => {
    const table = parseXY('private-X,private-A,private-B\n1,2,3\n1,2,4');
    const { recipe, binding } = previewXY(readRecipe({}), table);
    recipe.settings = { ...recipe.settings, marker: 'none' };
    const xy = bindXY(table, recipe, binding);
    const blob = await createPaperPackage(recipe, {
      source: 'xy', batch: 1, mode: 'grayscale', render: mode => renderFigure(recipe, mode, xy, true),
    }, { includeChart: true, includeSimulation: true, software: 'python' });
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    for (const mode of ['normal', 'grayscale']) {
      const svg = strFromU8(files[`figure-xy-${mode}.svg`]);
      expect(svg).not.toContain('private-');
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      const [line, mark] = doc.querySelectorAll('[data-group-index="0"][data-group] path');
      expect(mark.getAttribute('d')!.match(/M/g)).toHaveLength(1);
      expect(mark.getAttribute('fill')).toBe(line.getAttribute('stroke'));
      expect(doc.querySelector('desc')?.textContent).toContain('组 A (n = 2)');
    }
  });

  it('keeps long visible names and observed counts in the opted-in ZIP', async () => {
    const headers = Array.from({ length: 12 }, (_, index) => `private-source-${index + 1}`);
    const values = Array.from({ length: 12 }, (_, index) => index + 1);
    const secondRow = values.map(value => value % 2 === 0 ? value + 1 : '');
    const table = parseXY(`private-time,${headers.join(',')}\n0,${values.join(',')}\n1,${secondRow.join(',')}`);
    const preview = previewXY(readRecipe({}), table);
    const names = values.map(index => `复合薄膜试样温度梯度实验批次 ${index}`);
    const recipe = {
      ...preview.recipe,
      groups: preview.recipe.groups.map((group, index) => ({ ...group, name: names[index] })),
      settings: { ...preview.recipe.settings, widthMm: 65 as const },
    };
    const xy = bindXY(table, recipe, preview.binding, {
      xTitle: '时间', xUnit: 's', yTitle: '应力', yUnit: 'MPa',
    }, true);
    const blob = await createPaperPackage(recipe, {
      source: 'xy', batch: 1, mode: 'grayscale',
      render: mode => renderFigure(recipe, mode, xy, true),
    }, { includeChart: true, includeSimulation: true, software: 'python' });
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const manifest = JSON.parse(strFromU8(files['manifest.json']));
    expect(manifest.figures.map((figure: { path: string }) => figure.path)).toEqual([
      'figure-xy-normal.svg', 'figure-xy-grayscale.svg',
    ]);
    for (const path of ['figure-xy-normal.svg', 'figure-xy-grayscale.svg']) {
      const svg = strFromU8(files[path]);
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      expect(doc.querySelector('parsererror')).toBeNull();
      const index = doc.querySelectorAll('[data-layer="legend-index"] g');
      expect(index).toHaveLength(12);
      expect([...index].map(entry => entry.querySelectorAll('text')[0]?.textContent)).toEqual(values.map(String));
      expect([...index].map(entry => entry.querySelectorAll('text')[1]?.textContent))
        .toEqual(names.map((name, index) => `${name} (n = ${index % 2 === 0 ? 1 : 2})`));
      expect(svg).not.toContain('private-source-');
      expect(svg).not.toContain('private-time');
    }
    const archiveText = Object.values(files).map(bytes => strFromU8(bytes)).join('\n');
    expect(archiveText).not.toMatch(/private-source-|private-time|showXYCounts/);
  });
});
