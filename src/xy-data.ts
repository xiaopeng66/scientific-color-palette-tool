import type { Point } from './preview-data';
import { roleLeader } from './palette-roles';
import { resizePalette } from './studio-engine';
import { asText, groupNameKey, inputFor, readRecipe, updatedRecipe, type Recipe } from './studio-model';

export const XY_MAX_BYTES = 2 * 1024 * 1024;
export const XY_MAX_POINTS = 20_000;
type Column = { sourceName: string; segments: Point[][]; count: number };
type ExactNumber = { canonical: string; line: number; column: number };
export type XYAxisValues = ReadonlyMap<number, ExactNumber>;
type Summary = {
  rowCount: number; pointCount: number; missingCount: number;
  xHeader: string; sample: (number | string | null)[][];
  // The collision check guarantees each plotted Number maps to just one decimal per axis.
  xValues: XYAxisValues; yValues: XYAxisValues;
};
export type XYTable = Summary & { columns: Column[] };
export type XYLabels = { xTitle: string; xUnit: string; yTitle: string; yUnit: string };
export const defaultXYLabels: XYLabels = { xTitle: 'X', yTitle: 'Y', xUnit: '', yUnit: '' };

/** Only the current page owns this object. Never spread it onto Recipe or Work. */
export type XYSession = Summary & XYLabels & {
  series: (Column & { groupId: string })[]; showXYCounts?: boolean; displacedColumns?: number[];
};
export type XYMappingBasis = 'name' | 'order';

function fail(line: number, column: number, reason: string): never {
  throw new RangeError(`第 ${line} 行，第 ${column} 列${reason}`);
}

function delimiter(header: string) {
  let quoted = false;
  for (const character of header) {
    if (character === '"') quoted = !quoted;
    else if (!quoted && character === '\t') return '\t';
  }
  return ',';
}

// A value (including any quoted header) must occupy a single physical line.
function cells(line: string, separator: string, number: number) {
  const fields: string[] = [];
  let cursor = 0;
  while (cursor <= line.length) {
    const col = fields.length + 1;
    if (col > 13) fail(number, col, '超出范围。应为一列 X 和 2–12 列 Y。');
    let value = '';
    if (line[cursor] === '"') {
      let start = ++cursor;
      while (true) {
        const end = line.indexOf('"', start);
        if (end < 0) fail(number, col, '引号未闭合。每个字段应在一行内。');
        value += line.slice(start, end);
        cursor = end + 1;
        if (line[cursor] !== '"') break;
        value += '"';
        start = ++cursor;
      }
      while (line[cursor] === ' ') cursor++;
      if (cursor < line.length && line[cursor] !== separator) fail(number, col, '引号后应为分隔符。');
    } else {
      const end = line.indexOf(separator, cursor);
      value = line.slice(cursor, end < 0 ? undefined : end);
      if (value.includes('"')) fail(number, col, '包含无效引号。');
      cursor = end < 0 ? line.length : end;
    }
    fields.push(value.trim());
    cursor++;
  }
  return fields;
}

export function exactDecimal(token: string) {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[Ee]([+-]?\d+))?$/.exec(token);
  if (!match) return token;
  const sign = match[1] === '-' ? '-' : '';
  const whole = match[2] || '';
  const fraction = match[3] || '';
  let digits = `${whole}${fraction}`.replace(/^0+/, '');
  if (!digits) return '0';
  let exponent = Number(match[4] || 0) - fraction.length;
  if (!Number.isSafeInteger(exponent)) return `${sign}${digits}e${match[4] || 0}`;
  let trailing = 0;
  while (digits[digits.length - trailing - 1] === '0') trailing++;
  if (trailing) {
    digits = digits.slice(0, -trailing);
    exponent += trailing;
  }
  return `${sign}${digits}e${exponent}`;
}

function subtract(value: string, offset: string) {
  const [digits, power = '0'] = value.split('e');
  if (offset === '0') return { digits, power: Number(power) };
  const [origin, originPower] = offset.split('e');
  const common = Math.min(Number(power), Number(originPower));
  const delta = BigInt(digits) * 10n ** BigInt(Number(power) - common)
    - BigInt(origin) * 10n ** BigInt(Number(originPower) - common);
  return { digits: String(delta), power: common };
}

/** The exact span of adjacent Number values can be smaller than Number.MIN_VALUE. */
export function decimalSpan(max: string, min: string) {
  const { digits, power } = subtract(max, min);
  return { value: Number(`${digits}e${power}`), exponent: digits.length - 1 + power };
}

/** Subtract two canonical decimals and shift by the displayed power before rounding to Number. */
export function decimalDifference(value: string, offset: string, exponent: number) {
  const { digits, power } = subtract(value, offset);
  return Number(`${digits}e${power - exponent}`);
}

// Keep the entered precision visible when the shortest Number string would
// show a different last digit. Only the four preview rows need this check.
function sampleValue(raw: string, value: number, values: XYAxisValues) {
  return exactDecimal(String(value)) === values.get(value)!.canonical ? value : raw;
}

function numeric(raw: string, line: number, column: number, axis: 'X' | 'Y', seen: Map<number, ExactNumber>) {
  if (raw.length > 1024) fail(line, column, '单个数值最多 1024 个字符，请减少无效位数或换算单位。');
  const token = raw.replaceAll('−', '-');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(token)) {
    fail(line, column, '需要数字。缺失的 Y 值请留空。');
  }
  const value = Number(token);
  if (!Number.isFinite(value) || (value === 0 && /[1-9]/.test(token.split(/[Ee]/)[0]))) {
    fail(line, column, '数值超过可表示范围，请换算单位。');
  }
  const canonical = exactDecimal(token);
  const previous = seen.get(value);
  if (previous && previous.canonical !== canonical) {
    fail(line, column, `${axis} 轴精度冲突：第 ${previous.line} 行第 ${previous.column} 列与本值是不同精确十进制数，但转换为同一 Number (${value})。请提高单位尺度或减少有效位数。`);
  }
  if (!previous) seen.set(value, { canonical, line, column });
  return value;
}

export function parseXY(input: string): XYTable {
  if (input.length > XY_MAX_BYTES || new TextEncoder().encode(input).length > XY_MAX_BYTES) {
    throw new RangeError('数据超过 2 MiB，请缩小表格后再导入。');
  }
  const rows = input.replace(/^\uFEFF/, '').matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g);
  let lineNumber = 0;
  let separator = ',';
  const columns: Column[] = [];
  const open: boolean[] = [];
  const sample: XYTable['sample'] = [];
  let xHeader = '';
  let rowCount = 0;
  let pointCount = 0;
  const xValues = new Map<number, ExactNumber>();
  const yValues = new Map<number, ExactNumber>();
  for (const [physical] of rows) {
    lineNumber++;
    const line = physical.replace(/[\r\n]+$/, '');
    if (!line.trim() && !line.includes('\t')) {
      open.fill(false);
      continue;
    }
    if (!columns.length) {
      separator = delimiter(line);
      const header = cells(line, separator, lineNumber);
      if (header.length < 3) fail(lineNumber, header.length + 1, '缺少表头。应为一列 X 和 2–12 列 Y。');
      header.forEach((name, i) => {
        if (!name || /[\u0000-\u0008\u000a-\u001f\ud800-\udfff\ufffd-\uffff]/u.test(name)) fail(lineNumber, i + 1, '表头为空或包含无效字符，请使用 UTF-8。');
        if (header.indexOf(name) !== i) fail(lineNumber, i + 1, '表头重复，请为每一列指定不同名称。');
      });
      xHeader = header[0];
      for (const sourceName of header.slice(1)) columns.push({ sourceName, count: 0, segments: [] });
      continue;
    }
    const row = cells(line, separator, lineNumber);
    if (row.every(value => !value)) {
      open.fill(false);
      continue;
    }
    if (row.length !== columns.length + 1) fail(lineNumber, Math.min(row.length + 1, columns.length + 2), '与表头列数不符。');
    const x = numeric(row[0], lineNumber, 1, 'X', xValues);
    const preview: Summary['sample'][number] | null = sample.length < 4 ? [sampleValue(row[0], x, xValues)] : null;
    rowCount++;
    for (const [i, column] of columns.entries()) {
      const raw = row[i + 1];
      if (!raw) {
        open[i] = false;
        preview?.push(null);
        continue;
      }
      const y = numeric(raw, lineNumber, i + 2, 'Y', yValues);
      if (++pointCount > XY_MAX_POINTS) fail(lineNumber, i + 2, '超过 20,000 个有效点，请减少行或列。');
      if (!open[i]) column.segments.push([]);
      column.segments.at(-1)!.push([x, y]);
      column.count++;
      open[i] = true;
      preview?.push(sampleValue(raw, y, yValues));
    }
    if (preview) sample.push(preview);
  }
  if (!rowCount) throw new RangeError('请提供一行表头和至少一行观测值。');
  const empty = columns.findIndex(column => !column.count);
  if (empty >= 0) throw new RangeError(`第 ${empty + 2} 列没有有效观测值。`);
  return { columns, xHeader, sample, rowCount, pointCount, xValues, yValues, missingCount: rowCount * columns.length - pointCount };
}

function sameGroups(ids: string[], groups: Recipe['groups']) {
  const keys = new Set(ids);
  return ids.length === groups.length && keys.size === groups.length && groups.every(g => keys.delete(g.id));
}

function nameCounts(names: readonly string[]) {
  const counts = new Map<string, number>();
  names.forEach(name => {
    const key = groupNameKey(name);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  return counts;
}

export function analyzeXYNames(table: XYTable, recipe: Recipe) {
  const tableNames = table.columns.map(column => column.sourceName);
  const groupNames = recipe.groups.map(group => group.name);
  const tableCounts = nameCounts(tableNames);
  const groupCounts = nameCounts(groupNames);
  const hasAmbiguousGroups = recipe.groups.some(group => group.nameNeedsConfirmation)
    || [...groupCounts.values()].some(count => count > 1);
  const hasAmbiguousColumns = [...tableCounts.values()].some(count => count > 1);
  const groupIndexByKey = new Map<string, number>();
  recipe.groups.forEach((group, index) => {
    const key = groupNameKey(group.name);
    if (key && !group.nameNeedsConfirmation && groupCounts.get(key) === 1) groupIndexByKey.set(key, index);
  });
  const matches = table.columns.map(column => {
    const key = groupNameKey(column.sourceName);
    return key && tableCounts.get(key) === 1 && groupCounts.get(key) === 1 && groupIndexByKey.has(key)
      ? groupIndexByKey.get(key)!
      : -1;
  });
  return { matches, needsReview: hasAmbiguousGroups || hasAmbiguousColumns };
}

export function fitsXY(data: XYSession, recipe: Recipe) {
  return recipe.kind === 'qualitative' && (recipe.chartKind === 'line' || recipe.chartKind === 'scatter')
    && sameGroups(data.series.map(c => c.groupId), recipe.groups);
}

export function previewXY(original: Recipe, table: XYTable) {
  const base = original.kind === 'qualitative' ? original : readRecipe({
    kind: 'qualitative', colors: original.colors, locks: original.locks, groups: original.groups,
    settings: original.settings, anchorIndex: original.anchorIndex, redundantEncoding: original.redundantEncoding,
    chartKind: original.chartKind, name: '实验分组',
  });
  const input = inputFor(base);
  const count = table.columns.length;
  const initialNames = analyzeXYNames(table, base);
  if (count < base.groups.length) {
    // Before pruning a large palette, reserve exact matches after locked/lead
    // groups. These temporary reservations must not become permanent locks.
    const keep = new Set(base.locks.flatMap((locked, i) => locked ? [i] : []));
    if (['control', 'focus', 'primary'].includes(base.relation)) {
      keep.add(roleLeader(base.groups, base.relation, base.anchorIndex));
    }
    for (const i of initialNames.matches) {
      if (i >= 0 && keep.size < count) keep.add(i);
    }
    if (keep.size <= count) input.locks = base.groups.map((_, i) => keep.has(i));
  }
  const resized = resizePalette(input, count);
  if (!resized.applied) throw new RangeError(resized.notice);
  const { groups, colors, anchorIndex } = resized;
  const locks = groups.map(g => base.locks[base.groups.findIndex(original => original.id === g.id)] ?? false);
  const patch = base.colors.length === count ? {} : { groups, colors, locks, anchorIndex };
  const recipe = updatedRecipe(base, { ...patch, chartKind: base.chartKind === 'scatter' ? 'scatter' : 'line' });
  const available = new Set(recipe.groups.map(g => g.id));
  const recipeNames = analyzeXYNames(table, recipe);
  const matches = table.columns.map((_, index) => {
    const matchIndex = recipeNames.matches[index];
    const match = recipe.groups[matchIndex];
    if (match && available.delete(match.id)) return match.id;
  });
  const other = available.values();
  const binding = matches.map(id => id ?? other.next().value!);
  const mappingBasis = matches.map(id => id ? 'name' as const : 'order' as const);
  const displacedColumns = initialNames.matches.flatMap((index, column) =>
    index >= 0 && base.groups[index].id !== binding[column] ? [column] : []);
  const needsReview = initialNames.needsReview || recipeNames.needsReview || displacedColumns.length > 0;
  return { recipe, binding, mappingBasis, displacedColumns, needsReview };
}

export function bindXY(table: XYTable, recipe: Recipe, binding: string[], labels = defaultXYLabels, showXYCounts = false): XYSession {
  if (binding.length !== table.columns.length || !sameGroups(binding, recipe.groups)) {
    throw new RangeError('每一列数据须对应不同实验组。');
  }
  const { columns, ...summary } = table;
  const series = columns.map((column, i) => ({ ...column, groupId: binding[i] }));
  const result = {
    ...summary, series, showXYCounts,
    xTitle: asText(labels.xTitle, 36) || 'X', xUnit: asText(labels.xUnit, 16),
    yTitle: asText(labels.yTitle, 36) || 'Y', yUnit: asText(labels.yUnit, 16),
  };
  if (!fitsXY(result, recipe)) throw new RangeError('本机数据仅适用于类别型折线图和散点图。');
  return result;
}
