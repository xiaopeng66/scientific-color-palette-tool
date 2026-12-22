import { describe, expect, it } from 'vitest';
import { bindXY, fitsXY, parseXY, previewXY, XY_MAX_BYTES } from '../src/xy-data';
import { readRecipe } from '../src/studio-model';

describe('XY import without implicit sorting, imputation or reassignment', () => {
  it('handles UTF-8 BOM, quoted separators, escaped quotes, CRLF, exponents, reversals, repeats and gaps', () => {
    const table = parseXY('\uFEFFX,"control, low","1"" film"\r\n2,-1.42e-2,3\r\n1,+.5,\r\n1,-5,6\r\n3,,1\r\n4,−1,5\r\n');
    expect(table).toMatchObject({ rowCount: 5, pointCount: 8, missingCount: 2 });
    expect(table.columns[0].sourceName).toBe('control, low');
    expect(table.columns[1].sourceName).toBe('1" film');
    expect(table.columns[0].segments).toEqual([[[2, -0.0142], [1, 0.5], [1, -5]], [[4, -1]]]);
    expect(table.columns[1].segments).toEqual([[[2, 3]], [[1, 6], [3, 1], [4, 5]]]);
  });

  it('uses unquoted tabs even when the X title contains a comma', () => {
    const table = parseXY('Time, s\tcontrol, low\ttreated\n0\t1\t2');
    expect(table.xHeader).toBe('Time, s');
    expect(table.columns.map(column => column.sourceName)).toEqual(['control, low', 'treated']);
    expect(table.sample).toEqual([[0, 1, 2]]);
  });

  it('keeps quoted tabs inside CSV headers', () => {
    const table = parseXY('"Time\ts","control\tlow",treated\n0,1,2');
    expect(table.xHeader).toBe('Time\ts');
    expect(table.columns.map(column => column.sourceName)).toEqual(['control\tlow', 'treated']);
    expect(table.sample).toEqual([[0, 1, 2]]);
  });

  it.each([',', '\t'])('breaks every series at empty spreadsheet rows separated by %j', separator => {
    const input = ['x,a,b', '1,2,3', ',,', '2,4,5', ' ,"", ', '3,6,7'].join('\r\n').replaceAll(',', separator);
    const table = parseXY(input);
    expect(table).toMatchObject({ rowCount: 3, pointCount: 6, missingCount: 0 });
    expect(table.columns[0].segments).toEqual([[[1, 2]], [[2, 4]], [[3, 6]]]);
    expect(table.columns[1].segments).toEqual([[[1, 3]], [[2, 5]], [[3, 7]]]);
    expect(() => parseXY(input + `\n${separator}${separator}8`)).toThrow(/第 7 行.*第 1 列.*数字/);
    expect(() => parseXY(input + `\n4${separator}8`)).toThrow(/第 7 行.*第 3 列.*列数/);
    expect(() => parseXY(',,\n1,2,3\n4,5,6'.replaceAll(',', separator))).toThrow(/第 1 行.*第 1 列.*表头/);
  });

  it.each([
    ['x,a,a\n0,1,2', /第 1 行.*第 3 列.*重复/], ['x,a,\n0,1,2', /第 1 行.*第 3 列/],
    ['x,a,b\n,3,2', /第 2 行.*第 1 列/], ['x,a,b\n0,4', /第 2 行.*第 3 列/],
    ['x,a,b\n0,4,2,5', /第 2 行.*第 4 列/], ['x,a,b\n0,"2,5', /第 2 行.*第 2 列/],
    ['x,a,b\n3,5,\n4,2,', /第 3 列.*有效/], ['x,a,b\n3,5,1e400', /第 2 行.*第 3 列/],
    ['x,a,b\n1,3,5\n2,NaN,7', /第 3 行.*第 2 列/], ['x,a,b\n3,0x2,3', /第 2 行.*第 2 列/],
    ['x,a,b\n1,4,2\n2,1e-500,7', /第 3 行.*第 2 列/], ['x,a\n1,2', /2.*12/],
  ])('rejects an invalid table %s', (text, expected) => expect(() => parseXY(text)).toThrow(expected));

  it('accepts exactly 2 MiB and 20,000 points and rejects the first extra byte or value', () => {
    const body = 'x,a,b\n' + '1,2,3\n'.repeat(10000);
    const exact = body.padEnd(XY_MAX_BYTES, ' ');
    const start = performance.now();
    expect(parseXY(exact)).toMatchObject({ pointCount: 20000, rowCount: 10000 });
    console.info('2 MiB / 20,000 points parsed in', Math.round(performance.now() - start), 'ms');
    expect(() => parseXY(exact + ' ')).toThrow(/2 MiB/);
    expect(() => parseXY(body + '1,2,')).toThrow(/20.?000/);
  });

  it('previews a resize with the locked last group and prioritises unique names before column order', () => {
    const r = readRecipe({ count: 4, locks: [false, false, false, true] });
    const table = parseXY('time\tunmatched\t组 A\n0\t4\t1\n1\t6\t3');
    const { recipe, binding } = previewXY(r, table);
    expect(binding).toEqual([r.groups[3].id, r.groups[0].id]);
    expect(recipe.locks).toEqual([false, true]);
    expect(recipe.colors).toEqual([r.colors[0], r.colors[3]]);
    expect(JSON.stringify(recipe)).not.toContain('unmatched');
    expect(r.colors).toHaveLength(4);
    const data = bindXY(table, recipe, binding);
    expect(fitsXY(data, { ...recipe, groups: [...recipe.groups].reverse(), chartKind: 'scatter' })).toBe(true);
    expect(fitsXY(data, { ...recipe, chartKind: 'xrd' })).toBe(false);
    expect(fitsXY(data, { ...recipe, kind: 'sequential' })).toBe(false);
    expect(fitsXY(data, { ...recipe, groups: [r.groups[1], r.groups[3]] })).toBe(false);
    expect(() => bindXY(table, recipe, [binding[0], binding[0]])).toThrow();
    expect(() => previewXY({ ...r, locks: [true, true, true, false] }, table)).toThrow(/锁定/);
  });

  it('switches numerical palettes to category mode while preserving existing colours and locks', () => {
    const r = readRecipe({ kind: 'diverging', paletteId: 'rd-bu', count: 3, locks: [false, true, false] });
    const { recipe } = previewXY(r, parseXY('x,one,two,three\n0,1,1,1\n1,2,2,2'));
    expect(recipe).toMatchObject({ kind: 'qualitative', chartKind: 'line', colors: r.colors, locks: r.locks });
    expect(r.kind).toBe('diverging');
  });

  it('keeps late same-name groups when the incoming table has fewer series than the palette', () => {
    const r = readRecipe({ count: 5 });
    const table = parseXY('X,组 E,组 C\n1,4,5\n2,3,4');
    const { recipe, binding } = previewXY(r, table);
    expect(binding).toEqual([r.groups[4].id, r.groups[2].id]);
    expect(recipe.colors).toEqual([r.colors[2], r.colors[4]]);
    const mustKeep = readRecipe({ count: 5, relation: 'control', anchorIndex: 0, locks: [false, true] });
    const reduced = previewXY(mustKeep, table).recipe;
    expect(reduced.colors).toEqual(mustKeep.colors.slice(0, 2));
    expect(reduced.locks).toEqual([false, true]);
  });

  it.each(['locked', 'primary', 'control', 'focus'])('flags the exact column displaced by a %s group', protection => {
    const r = readRecipe({ count: 3, groups: ['A', 'B', 'C'].map(name => ({ name })),
      relation: protection, locks: [protection === 'locked'] });
    const preview = previewXY(r, parseXY('X,B,C\n0,1,2'));
    expect(preview.binding).toEqual([r.groups[1].id, r.groups[0].id]);
    expect(preview.displacedColumns).toEqual([1]);
    expect(preview.needsReview).toBe(true);
    expect(previewXY(r, parseXY('X,B,new\n0,1,2')).needsReview).toBe(false);
    expect(previewXY(r, parseXY('X,B,A\n0,1,2')).needsReview).toBe(false);
  });

  it('matches normalized Unicode and whitespace names while retaining their displayed names', () => {
    const r = readRecipe({ count: 3, groups: [
      { id: 'control', name: 'Control\u00a0  A' },
      { id: 'sample', name: 'e\u0301chantillon' },
      { id: 'other', name: 'other' },
    ] });
    const table = parseXY('x,Control A,échantillon\n0,1,2');
    const { recipe, binding } = previewXY(r, table);
    expect(binding).toEqual([r.groups[0].id, r.groups[1].id]);
    expect(recipe.groups.map(group => group.name)).toEqual(['Control\u00a0  A', 'e\u0301chantillon']);
  });

  it('does not guess when table names collide after Unicode and whitespace normalization', () => {
    const r = readRecipe({ count: 3, groups: [
      { id: 'a', name: 'Control A' }, { id: 'b', name: 'Sample' }, { id: 'c', name: 'Other' },
    ] });
    const table = parseXY('x,"Control A"," Control\t A"\n0,1,2');
    const { binding, needsReview, mappingBasis } = previewXY(r, table);
    expect(needsReview).toBe(true);
    expect(mappingBasis).toEqual(['order', 'order']);
    expect(binding).toEqual([r.groups[0].id, r.groups[1].id]);
  });

  it('rejects different exact X values that collapse to one Number but accepts equivalent decimal spellings', () => {
    expect(() => parseXY('x,a,b\n9007199254740992,1,2\n9007199254740993,3,4')).toThrow(/第 3 行，第 1 列X 轴精度冲突：第 2 行第 1 列/);
    expect(() => parseXY('x,a,b\n1,1,2\n1.0,3,4\n1e0,5,6')).not.toThrow();
  });

  it('checks exact Y values across series sharing the same plotted axis', () => {
    expect(() => parseXY('x,a,b\n0,9007199254740992,1\n1,2,9007199254740993')).toThrow(/第 3 行，第 3 列Y 轴精度冲突：第 2 行第 2 列/);
    expect(() => parseXY('x,a,b\n0,1,1.0')).not.toThrow();
  });

  it.each(['X', 'Y'])('bounds each %s numeric token before exact-decimal arithmetic', axis => {
    const oversized = `1.${'0'.repeat(4096)}1`;
    const input = axis === 'X' ? `x,a,b\n${oversized},1,2` : `x,a,b\n0,${oversized},2`;
    expect(() => parseXY(input)).toThrow(/1024.*字符/);
    const precise = `1.${'0'.repeat(100)}1`;
    expect(parseXY(`x,a,b\n${precise},1,2`).columns[0].segments[0][0][0]).toBe(1);
  });
});
