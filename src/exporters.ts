import type { HarmonyMode } from './palette-editor';
import { chartScale, parseScale, pointValues, scaleFraction, scalePosition, scaleTicks } from './scale';
import type { PaletteKind } from './palette-library';
import type { Recipe } from './studio-model';
import type { Group, ScaleSettings } from './studio-types';
import { encodeAse, scaleLegendSvg, swatchesSvg } from './swatch-files';
import { ggplotCode, matplotlibCode, matlabCode, rgbChannels } from './color-map-code';

const text = 'text/plain;charset=utf-8';
const tsv = 'text/tab-separated-values;charset=utf-8';
const csv = 'text/csv;charset=utf-8';
const svg = 'image/svg+xml;charset=utf-8';
function format<T extends string>(id: T, label: string, extension: string, hint: string, mimeType = text) {
  return { id, label, extension, mimeType, hint };
}

export const exportOptions = [
  format('hex', 'HEX 色值', 'txt', '每行一个 sRGB 色值，可重新粘贴到工作台。'),
  format('rgb', 'RGB 色值', 'txt', '每行一组红、绿、蓝通道值，范围为 0 至 255。'),
  format('json', '完整方案 JSON', 'json', '保留实验组、颜色、锁定、映射、图表参数与来源，可导入恢复。', 'application/json;charset=utf-8'),
  format('csv', 'CSV 色值表', 'csv', '提供序号、HEX 和 RGB 五列，适合脚本读取。', csv),
  format('origin', 'Origin RGB 表', 'tsv', '将三列整数粘贴至 Origin 工作表。导入颜色管理器可选 JASC-PAL 或 ASE。', tsv),
  format('jasc', 'Origin · JASC-PAL', 'pal', '在 Origin 的 Color Manager 中选择 Import from Files，导入 .pal 文件。'),
  format('python', 'Python 列表', 'py', '按色卡顺序生成 Python 字符串列表。'),
  format('matplotlib', 'Matplotlib 色循环', 'py', '设置随后创建的坐标轴的线条颜色顺序。'),
  format('listed', 'ListedColormap', 'py', '直接使用每张色卡生成离散色图。'),
  format('colormap', 'Matplotlib 数值色图', 'py', '将 cmap 和 norm 一并传给 imshow。周期数据先用 wrap_phase 回绕，连续色图使用 257 个采样点。'),
  format('seaborn', 'Seaborn', 'py', '生成 Seaborn 调色板，按当前色卡顺序设置默认配色。'),
  format('matlab', 'MATLAB colororder', 'm', '在绘图前设置曲线用色顺序，适用于 MATLAB R2019b 及以上。'),
  format('matlab-map', 'MATLAB colormap', 'm', '离散、周期、非对称发散，以及窄量程或极小数值色图需先定义原始矩阵 data。代码出现 studioMap 时先载入 data；其余在绘图后运行。旧版 MATLAB 可将 clim 改为 caxis。'),
  format('r', 'R 向量', 'R', '生成可用于基础绘图的 R 颜色向量。'),
  format('ggplot', 'ggplot2', 'R', '把 colour_scale 或 fill_scale 加到图层中。类别按组名匹配，数值按色标映射。'),
  format('excel', 'Excel 分组表', 'csv', 'UTF-8 CSV 含组名、角色和色值，下载文件带 BOM。', csv),
  format('prism', 'GraphPad Prism 对照表', 'tsv', '在 Format Graph 中按系列填写 RGB，可将当前配色保存为 Color Scheme。', tsv),
  format('ase', 'Adobe ASE 色板', 'ase', '预览包含组名和 HEX，下载生成二进制 ASE，供 Illustrator 或 Origin 导入。', 'application/octet-stream'),
  format('svg', 'SVG 色卡', 'svg', '包含组名和 HEX 的矢量色卡。', svg),
  format('legend', 'SVG 图例', 'svg', '类别配色生成分组图例，数值配色生成带刻度的色标。', svg),
  format('css', 'CSS 变量', 'css', '按色卡顺序生成可复用的 CSS 自定义属性。', 'text/css;charset=utf-8'),
  format('latex', 'LaTeX xcolor', 'tex', '导言区加载 xcolor 后，即可按名称引用颜色。'),
];

export type ExportFormat = typeof exportOptions[number]['id'];
export type Software = 'all' | 'python' | 'r' | 'matlab' | 'origin' | 'prism';
export function paperTools(kind: PaletteKind): Record<Exclude<Software, 'all'>, [string, ExportFormat]> {
  const grouped = kind === 'qualitative';
  return {
    python: ['studio_matplotlib.py', grouped ? 'matplotlib' : 'colormap'],
    r: ['studio_ggplot2.R', 'ggplot'],
    matlab: grouped ? ['studio_colororder.m', 'matlab'] : ['studio_colormap.m', 'matlab-map'],
    origin: ['studio_origin.pal', 'jasc'],
    prism: ['studio_prism.tsv', 'prism'],
  };
}
export const exportFileTypes = Object.fromEntries(exportOptions.map(({ id, extension, mimeType }) => [id, { extension, mimeType }])) as
  Record<ExportFormat, { extension: string; mimeType: string }>;

export type PaletteExportMetadata = Partial<Omit<Recipe, 'groups' | 'colors' | 'locks'>> & {
  groups?: readonly Group[];
  colors?: readonly string[];
  source?: string;
  centerValue?: number;
  locks?: readonly boolean[];
  harmony?: HarmonyMode;
  origin?: Recipe;
  schemaVersion?: number;
  algorithmVersion?: string;
  provenance?: { id: string; version: string; source: string; original: boolean; url: string; license: string; attribution: string };
};

function normalizeColors(colors: readonly string[]): string[] {
  return colors.map((color) => {
    const normalized = color.trim().replace(/^#/, '');
    if (!/^[\da-fA-F]{6}$/.test(normalized)) {
      throw new RangeError(`无效的 HEX 颜色：${color}`);
    }
    return `#${normalized.toUpperCase()}`;
  });
}

const collapsed = (values: number[]) => values.some((v, i) => !Number.isFinite(v) || (i > 0 && v <= values[i-1]));

// Use the same checks before enabling a download and before serializing it.
export function exportIssue(format: ExportFormat, count: number, kind: PaletteKind, scale: ScaleSettings): string {
  if (kind === 'qualitative') return '';
  if (['excel', 'prism', 'svg', 'ase'].includes(format) && collapsed(pointValues(count, kind, scale))) {
    return '相邻色阶的数值无法区分。请减少色阶或扩大数值范围，再导出带标签的色表。';
  }
  if (['colormap', 'matlab-map', 'ggplot'].includes(format)) {
    const bins = scale.continuous ? 1 : count;
    const edges = Array.from({ length: bins + 1 }, (_, i) => scaleFraction(i, bins, kind, scale));
    const transformed = scale.scale === 'log' && scale.max - scale.min > scale.min ? edges.map(Math.log10) : edges;
    if (collapsed(transformed)) {
      return '绘图软件无法区分相邻映射边界。请扩大数值范围、减少色阶或改用线性映射。';
    }
    if (format === 'matlab-map' && (!scale.continuous || (scale.scale === 'log' && scale.max - scale.min <= scale.min)
        || (kind === 'diverging' && scale.center - scale.min !== scale.max - scale.center))
        && collapsed(scaleTicks(kind, scale).map(t => scalePosition(t, kind, scale)))) {
      return 'MATLAB 无法区分映射后的相邻刻度。请增大刻度间隔。';
    }
  }
  return '';
}

export function packageIssue(software: Software, count: number, kind: PaletteKind, scale: ScaleSettings): string {
  const table = exportIssue('excel', count, kind, scale);
  if (table) return table;
  for (const [id, [, format]] of Object.entries(paperTools(kind))) {
    if (software !== 'all' && id !== software) continue;
    const reason = exportIssue(format, count, kind, scale);
    if (reason) return `${exportOptions.find(o => o.id === format)!.label} · ${reason}也可选择仅打包 Origin 或 Prism。`;
  }
  return '';
}

function groupNames(colors: string[], metadata: PaletteExportMetadata, format: ExportFormat, kind: PaletteKind, scale: ScaleSettings) {
  const issue = exportIssue(format, colors.length, kind, scale);
  if (issue) throw new RangeError(issue);
  if (kind === 'qualitative') return colors.map((_, i) => metadata.groups?.[i]?.name?.trim().replace(/[\u0000-\u001f]+/g, ' ') || `组 ${i + 1}`);
  const unit = kind === 'cyclic' && format !== 'excel' && format !== 'prism' ? '°' : '';
  return pointValues(colors.length, kind, scale).map(value => `${value}${unit}`);
}

function spreadsheetCell(raw: string): string {
  const value = raw.replace(/[\u0000-\u001f]+/g, ' ').trim();
  return /^[=+\-@＝＋－＠]/.test(value) ? `'${value}` : value;
}

export function exportTable(inputColors: readonly string[], format: 'excel' | 'prism', metadata: PaletteExportMetadata) {
  const colors = normalizeColors(inputColors);
  const kind = metadata.kind ?? 'qualitative';
  const scale = chartScale(metadata.chartKind, parseScale(kind, metadata.scale, metadata.centerValue));
  const labels = groupNames(colors, metadata, format, kind, scale);
  const separator = format === 'excel' ? ',' : '\t';
  const rows = [
    ['Index', kind === 'qualitative' ? 'Group' : kind === 'cyclic' ? 'Value (deg)' : 'Value', 'Role', 'HEX', 'Red', 'Green', 'Blue'],
    ...colors.map((color, i) => [
      String(i + 1), kind === 'qualitative' ? spreadsheetCell(labels[i]) : labels[i],
      kind === 'qualitative' ? spreadsheetCell(metadata.groups?.[i]?.role ?? '') : scale.continuous ? 'Control point' : 'Bin midpoint',
      color, ...rgbChannels(color).map(String),
    ]),
  ];
  const escape = (cell: string) => cell.includes(separator) || cell.includes('"') ? `"${cell.replaceAll('"', '""')}"` : cell;
  return { rows, code: rows.map(row => row.map(escape).join(separator)).join('\r\n') };
}

export function exportPalette(
  inputColors: readonly string[],
  format: ExportFormat,
  metadata: PaletteExportMetadata = {},
): string {
  if (format === 'excel' || format === 'prism') return exportTable(inputColors, format, metadata).code;
  const colors = normalizeColors(inputColors);
  const channels = colors.map(rgbChannels);
  const title = metadata.name || 'Scientific Palette Studio';
  const kind = metadata.kind ?? 'qualitative';
  const scale = chartScale(metadata.chartKind, parseScale(kind, metadata.scale, metadata.centerValue));
  const labels = groupNames(colors, metadata, format, kind, scale);
  const literals = colors.map(color => JSON.stringify(color)).join(', ');

  switch (format) {
    case 'hex':
      return colors.join('\n');
    case 'rgb':
      return channels.map((rgb) => rgb.join(', ')).join('\n');
    case 'json':
      return JSON.stringify(
        {
          ...metadata,
          ...(metadata.locks ? { locks: colors.map((_, index) => metadata.locks?.[index] === true) } : {}),
          colors,
        },
        null,
        2,
      );
    case 'csv':
      return [
        'index,hex,red,green,blue',
        ...colors.map((color, index) => `${index + 1},${color},${channels[index].join(',')}`),
      ].join('\n');
    case 'origin':
      return channels.map(rgb => rgb.join('\t')).join('\r\n');
    case 'jasc':
      return ['JASC-PAL', '0100', colors.length, ...channels.map(rgb => rgb.join(' ')), ''].join('\r\n');
    case 'python':
      return `palette = [${literals}]`;
    case 'matplotlib':
      return `import matplotlib as mpl\nfrom cycler import cycler\n\npalette = [${literals}]\n` +
        (kind === 'qualitative' ? `groups = ${JSON.stringify(labels)}\nby_group = dict(zip(groups, palette))\n` : '') +
        'mpl.rcParams["axes.prop_cycle"] = cycler(color=palette)';
    case 'listed':
      return `from matplotlib.colors import ListedColormap\n\ncmap = ListedColormap([${literals}], name="studio")`;
    case 'colormap':
      return matplotlibCode(colors, kind, scale);
    case 'seaborn':
      return `import seaborn as sns\n\npalette = sns.color_palette([${literals}])\nsns.set_palette(palette)` + (kind === 'qualitative'
        ? `\ngroups = [${labels.map(s => JSON.stringify(s)).join(', ')}]\nby_group = dict(zip(groups, palette))\n# sns.scatterplot(data=df, x="x", y="y", hue="group", palette=by_group)` : '');
    case 'r':
      return `palette <- c(${literals})`;
    case 'ggplot':
      return ggplotCode(colors, labels, kind, scale);
    case 'matlab':
      return `colororder([${channels.map((rgb) => rgb.join(' ')).join('; ')}] / 255)`;
    case 'matlab-map':
      return matlabCode(colors, kind, scale);
    case 'ase':
      return colors.map((color, i) => `${labels[i]}\t${color}`).join('\n');
    case 'svg':
      return swatchesSvg(title, colors, labels, false);
    case 'legend':
      return kind === 'qualitative' ? swatchesSvg(title, colors, labels, true) : scaleLegendSvg(title, colors, kind, scale);
    case 'css':
      return [':root {', ...colors.map((color, i) => `  --series-${i + 1}: ${color};`), '}'].join('\n');
    case 'latex':
      return ['% \\usepackage{xcolor}', ...colors.map((color, i) => `\\definecolor{series${i + 1}}{HTML}{${color.slice(1)}}`)].join('\n');
  }
}

export function exportPaletteBlob(
  inputColors: readonly string[],
  format: ExportFormat,
  metadata: PaletteExportMetadata = {},
): Blob {
  const type = exportFileTypes[format].mimeType;
  if (format === 'ase') {
    const colors = normalizeColors(inputColors);
    const kind = metadata.kind ?? 'qualitative';
    const scale = chartScale(metadata.chartKind, parseScale(kind, metadata.scale, metadata.centerValue));
    return new Blob([encodeAse(colors.map(rgbChannels), groupNames(colors, metadata, format, kind, scale))], { type });
  }
  return new Blob([format === 'excel' ? '\uFEFF' : '', exportPalette(inputColors, format, metadata)], { type });
}
