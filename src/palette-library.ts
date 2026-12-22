import {
  interpolateBlues,
  interpolateBrBG,
  interpolateBuGn,
  interpolateCividis,
  interpolateCubehelixDefault,
  interpolateInferno,
  interpolateMagma,
  interpolatePlasma,
  interpolatePuBuGn,
  interpolatePuOr,
  interpolateRdBu,
  interpolateRdYlBu,
  interpolateSpectral,
  interpolateViridis,
  interpolateYlGnBu,
  schemeAccent,
  schemeDark2,
  schemePaired,
  schemeBrBG,
  schemePuOr,
  schemeRdBu,
  schemeRdYlBu,
  schemeSet1,
  schemeSet2,
  schemeSet3,
  schemeSpectral,
  schemeTableau10,
} from 'd3-scale-chromatic';
import { formatHex, interpolate as mix } from 'culori';
import tables from './palette-data.json';

export type PaletteKind = 'qualitative' | 'sequential' | 'diverging' | 'cyclic';

export const disciplineOptions = [
  { id: 'general', name: '通用实验' },
  { id: 'materials', name: '材料科学' },
  { id: 'chemistry', name: '化学化工' },
  { id: 'energy', name: '能源与电化学' },
  { id: 'mechanics', name: '力学' },
  { id: 'electrical', name: '电子电气' },
  { id: 'optics', name: '光学' },
  { id: 'environment', name: '环境科学' },
  { id: 'earth', name: '地球科学' },
  { id: 'simulation', name: '数值模拟' },
];

export type PaletteDefinition = {
  id: string;
  name: string;
  kind: PaletteKind;
  collection: 'classic' | 'original';
  version: string;
  disciplines: readonly string[];
  source: string;
  sourceUrl: string;
  attribution: string;
  license: string;
  description: string;
  maxColors?: number;
  colors?: readonly string[];
  interpolate?: (position: number) => string;
  discreteSchemes?: ReadonlyArray<readonly string[]>;
};

const colorBrewerCredit = 'ColorBrewer 2.0; © 2002 Cynthia Brewer, Mark Harrower and The Pennsylvania State University';
const d3ColorBrewerLicense = 'ColorBrewer: Apache-2.0; d3-scale-chromatic 3.1.1: ISC';
const d3Version = 'd3-scale-chromatic 3.1.1';
const d3License = `${d3Version} · ISC`;
const matplotlibUrl = 'https://matplotlib.org/stable/users/explain/colors/colormaps.html';
type Credit = Pick<PaletteDefinition, 'source' | 'sourceUrl' | 'attribution' | 'license' | 'version'>;

const brewer: Credit = {
  source: 'ColorBrewer 2.0', sourceUrl: 'https://colorbrewer2.org/', attribution: colorBrewerCredit,
  license: d3ColorBrewerLicense, version: d3Version,
};
const mpl: Credit = {
  source: 'Matplotlib', sourceUrl: matplotlibUrl, attribution: 'Matplotlib Development Team',
  license: 'Matplotlib License (1.3.0+)', version: 'Matplotlib 3.10.9',
};
const crameri: Credit = {
  source: 'Scientific colour maps', sourceUrl: 'https://www.fabiocrameri.ch/colourmaps/',
  attribution: 'Fabio Crameri · cmcrameri distribution by Callum Rollo', license: 'MIT (cmcrameri)', version: 'cmcrameri 2.0.2',
};
const tol: Credit = {
  source: 'Paul Tol', sourceUrl: 'https://tol-colors.readthedocs.io/', attribution: 'Paul Tol, Clément Haëck',
  license: 'BSD-3-Clause (tol_colors)', version: 'tol_colors 2.2.0',
};
const seaborn: Credit = {
  source: 'Seaborn', sourceUrl: 'https://seaborn.pydata.org/tutorial/color_palettes.html', attribution: 'Michael L. Waskom',
  license: 'BSD-3-Clause', version: 'Seaborn 0.13.2',
};
const original: Credit = {
  source: '工作台原创', sourceUrl: '/palette-sources.txt', attribution: 'Scientific Palette Studio',
  license: '项目原创配色，未单独指定许可', version: 'Studio 2.0',
};

function categories(credit: Credit, id: string, name: string, colors: readonly string[], description: string): CatalogEntry {
  // Keep the entire published table even when the editor can only display its first 12 entries.
  return { ...credit, id, name, kind: 'qualitative', maxColors: Math.min(12, colors.length), colors, description };
}

// Published tables are loaded locally, with one sRGB triplet per six hexadecimal digits.
function unpack(table: string): string[] {
  return Array.from({ length: table.length / 6 }, (_, i) => `#${table.slice(6 * i, 6 * i + 6)}`);
}

function listedMap(credit: Credit, name: keyof typeof tables, kind: Exclude<PaletteKind, 'qualitative'>, description: string): CatalogEntry {
  const packed = tables[name];
  const count = packed.length / 6;
  return {
    ...credit, id: name, name, kind, description,
    interpolate(t) {
      const i = kind === 'cyclic' && t === 1 ? 0 : Math.min(count - 1, Math.floor(t * count));
      return `#${packed.slice(i * 6, i * 6 + 6)}`;
    },
  };
}

function studioRamp(id: string, name: string, kind: 'sequential' | 'diverging', anchors: string[], description: string): CatalogEntry {
  const ramp = mix(anchors, 'oklab');
  return { ...original, id, name, kind, description, interpolate: t => formatHex(ramp(t))! };
}

type CatalogEntry = Omit<PaletteDefinition, 'collection' | 'disciplines' | 'version'> & { version?: string };

const entries: CatalogEntry[] = [
  {
    id: 'okabe-ito',
    name: 'Okabe–Ito CUD',
    version: 'CUD · 8 色表',
    kind: 'qualitative',
    source: 'Color Universal Design',
    sourceUrl: 'https://jfly.uni-koeln.de/color/',
    attribution: 'Masataka Okabe and Kei Ito; eight-color CUD palette',
    license: 'Source attribution included; upstream page does not state a separate data license',
    description: '色觉友好类别色；黄色在白底细线图中偏浅，建议搭配标记形状。',
    maxColors: 8,
    colors: ['#E69F00', '#56B4E9', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7', '#000000'],
  },
  {
    id: 'set2',
    name: 'ColorBrewer Set2',
    kind: 'qualitative',
    source: 'ColorBrewer 2.0',
    sourceUrl: 'https://colorbrewer2.org/',
    attribution: colorBrewerCredit,
    license: d3ColorBrewerLicense,
    description: '柔和类别色，适合填充区域；细线图上需要检查对比度。',
    maxColors: 8,
    colors: schemeSet2,
  },
  {
    id: 'dark2',
    name: 'ColorBrewer Dark2',
    kind: 'qualitative',
    source: 'ColorBrewer 2.0',
    sourceUrl: 'https://colorbrewer2.org/',
    attribution: colorBrewerCredit,
    license: d3ColorBrewerLicense,
    description: '较深的类别色，适合白底折线和散点预览。',
    maxColors: 8,
    colors: schemeDark2,
  },
  {
    id: 'paired',
    name: 'ColorBrewer Paired',
    kind: 'qualitative',
    source: 'ColorBrewer 2.0',
    sourceUrl: 'https://colorbrewer2.org/',
    attribution: colorBrewerCredit,
    license: d3ColorBrewerLicense,
    description: '成对的浅深类别色；颜色顺序保留原始成对关系。',
    maxColors: 12,
    colors: schemePaired,
  },
  {
    id: 'set3',
    name: 'ColorBrewer Set3',
    kind: 'qualitative',
    source: 'ColorBrewer 2.0',
    sourceUrl: 'https://colorbrewer2.org/',
    attribution: colorBrewerCredit,
    license: d3ColorBrewerLicense,
    description: '最多 12 类的浅色填充方案；用于细线或白底标记时需检查。',
    maxColors: 12,
    colors: schemeSet3,
  },
  {
    id: 'viridis',
    name: 'viridis',
    kind: 'sequential',
    source: 'Matplotlib / d3-scale-chromatic',
    sourceUrl: 'https://matplotlib.org/stable/users/explain/colors/colormaps.html',
    attribution: 'Matplotlib viridis colormap, distributed through d3-scale-chromatic',
    license: 'd3-scale-chromatic 3.1.1: ISC; original Matplotlib colormap attribution retained',
    description: '通用连续色阶，适用于有顺序的数值。',
    interpolate: interpolateViridis,
  },
  {
    id: 'cividis',
    name: 'cividis',
    kind: 'sequential',
    source: 'Nuñez et al. / d3-scale-chromatic',
    sourceUrl: 'https://doi.org/10.1371/journal.pone.0199239',
    attribution: 'Nuñez, Anderton and Renslow (2018); cividis colormap, distributed through d3-scale-chromatic',
    license: 'd3-scale-chromatic 3.1.1: ISC; original colormap attribution retained',
    description: '为色觉缺陷读者优化的连续色阶；仍建议检查实际图形。',
    interpolate: interpolateCividis,
  },
  {
    id: 'blues',
    name: 'ColorBrewer Blues',
    kind: 'sequential',
    source: 'ColorBrewer 2.0',
    sourceUrl: 'https://colorbrewer2.org/',
    attribution: colorBrewerCredit,
    license: d3ColorBrewerLicense,
    description: '单色顺序渐变，适用于高低值不需要不同色相的场景。',
    interpolate: interpolateBlues,
  },
  {
    id: 'bu-gn',
    name: 'ColorBrewer BuGn',
    kind: 'sequential',
    source: 'ColorBrewer 2.0',
    sourceUrl: 'https://colorbrewer2.org/',
    attribution: colorBrewerCredit,
    license: d3ColorBrewerLicense,
    description: '蓝绿多色顺序渐变，适用于有序数值。',
    interpolate: interpolateBuGn,
  },
  {
    id: 'yl-gn-bu',
    name: 'ColorBrewer YlGnBu',
    kind: 'sequential',
    source: 'ColorBrewer 2.0',
    sourceUrl: 'https://colorbrewer2.org/',
    attribution: colorBrewerCredit,
    license: d3ColorBrewerLicense,
    description: '黄绿蓝多色顺序渐变；低值端在白底上较浅。',
    interpolate: interpolateYlGnBu,
  },
  {
    id: 'rd-bu',
    name: 'ColorBrewer RdBu',
    kind: 'diverging',
    source: 'ColorBrewer 2.0',
    sourceUrl: 'https://colorbrewer2.org/',
    attribution: colorBrewerCredit,
    license: d3ColorBrewerLicense,
    description: '红蓝两侧围绕浅色中心，需设置有意义的基准值。',
    interpolate: interpolateRdBu,
    discreteSchemes: schemeRdBu,
  },
  {
    id: 'br-bg',
    name: 'ColorBrewer BrBG',
    kind: 'diverging',
    source: 'ColorBrewer 2.0',
    sourceUrl: 'https://colorbrewer2.org/',
    attribution: colorBrewerCredit,
    license: d3ColorBrewerLicense,
    description: '棕绿两侧围绕浅色中心，适用于有正负方向的量。',
    interpolate: interpolateBrBG,
    discreteSchemes: schemeBrBG,
  },
  {
    id: 'pu-or',
    name: 'ColorBrewer PuOr',
    kind: 'diverging',
    source: 'ColorBrewer 2.0',
    sourceUrl: 'https://colorbrewer2.org/',
    attribution: colorBrewerCredit,
    license: d3ColorBrewerLicense,
    description: '紫橙两侧围绕浅色中心，适用于有正负方向的量。',
    interpolate: interpolatePuOr,
    discreteSchemes: schemePuOr,
  },
  categories(brewer, 'set1', 'ColorBrewer Set1', schemeSet1, '高彩度组色，适合点、线与小面积标记。'),
  categories(brewer, 'accent', 'ColorBrewer Accent', schemeAccent, '浅色填充中穿插深色，适合有优先级的分类。'),
  { ...brewer, id: 'spectral', name: 'ColorBrewer Spectral', kind: 'diverging', interpolate: interpolateSpectral, discreteSchemes: schemeSpectral, description: '浅黄中心，两端分色，适合带符号的空间分布。' },
  { ...brewer, id: 'rd-yl-bu', name: 'ColorBrewer RdYlBu', kind: 'diverging', interpolate: interpolateRdYlBu, discreteSchemes: schemeRdYlBu, description: '红、浅黄、蓝三段映射，适合围绕基准的偏差。' },
  { ...brewer, id: 'pu-bu-gn', name: 'ColorBrewer PuBuGn', kind: 'sequential', interpolate: interpolatePuBuGn, description: '浅紫至深蓝绿，用深度表达浓度或累积量。' },
  ...([
    ['plasma', interpolatePlasma, '紫蓝至明黄，适用于光谱强度图。'],
    ['inferno', interpolateInferno, '从近黑到淡黄，适用于辐照度与温度场。'],
    ['magma', interpolateMagma, '暗紫至暖白，适用于显微强度图。'],
  ] as const).map(([name, interpolate, description]): CatalogEntry => ({
    ...mpl, id: name, name, kind: 'sequential', interpolate, description,
    source: 'Matplotlib / d3-scale-chromatic', version: d3Version, license: d3License,
    attribution: `Matplotlib ${name} · Nathaniel J. Smith, Stefan van der Walt · D3`,
  })),
  listedMap({ ...mpl, attribution: 'Kenneth Moreland · Matplotlib Development Team' }, 'coolwarm', 'diverging', '冷蓝至暖红，以浅灰标记参考值。'),
  listedMap(mpl, 'twilight', 'cyclic', '周期相位色图，适合角度与相位差。'),
  listedMap(crameri, 'batlow', 'sequential', '按明度呈现有序数据，适合连续场与地形。'),
  listedMap(crameri, 'lajolla', 'sequential', '暗褐至浅黄，适用于热场与强度分布。'),
  listedMap(crameri, 'vik', 'diverging', '深蓝至深红，适合显示正负残差。'),
  listedMap(crameri, 'roma', 'diverging', '红褐与蓝绿分居两侧，保留浅绿中心。'),
  listedMap(crameri, 'broc', 'diverging', '棕色与蓝绿色，适用于相对变化场。'),
  listedMap(crameri, 'romaO', 'cyclic', '周期型 romaO，适用于方位角。'),
  listedMap(crameri, 'brocO', 'cyclic', '周期型 brocO，适用于取向角。'),
  listedMap(crameri, 'batlowO', 'cyclic', '周期型 batlowO，适用于相位与方向。'),
  categories(tol, 'tol-bright', 'Paul Tol Bright', unpack(tables.tol_bright), '七色分类，适合多组曲线。'),
  categories(tol, 'tol-vibrant', 'Paul Tol Vibrant', unpack(tables.tol_vibrant), '高彩度，适合小型标记和细线。'),
  categories(tol, 'tol-muted', 'Paul Tol Muted', unpack(tables.tol_muted), '柔和组色，适用于多组填充。'),
  categories(tol, 'tol-light', 'Paul Tol Light', unpack(tables.tol_light), '浅亮填充，建议加深边界线。'),
  categories(tol, 'tol-high-contrast', 'Paul Tol High Contrast', unpack(tables.tol_high_contrast), '原表含黑白两色。使用第 5 色时，建议给白底标记加深色轮廓。'),
  categories(seaborn, 'seaborn-deep', 'Seaborn Deep', unpack(tables.seaborn_deep), '中等彩度，适合多变量统计图。'),
  categories(seaborn, 'seaborn-dark', 'Seaborn Dark', unpack(tables.seaborn_dark), '深色十组，适合白底的谱线与小型标记。'),
  categories(seaborn, 'seaborn-muted', 'Seaborn Muted', unpack(tables.seaborn_muted), '适合多面板统计图。'),
  categories(seaborn, 'seaborn-colorblind', 'Seaborn Colorblind', unpack(tables.seaborn_colorblind), '多组数据的色觉适应方案，使用前可检查近色对。'),
  categories(seaborn, 'seaborn-pastel', 'Seaborn Pastel', unpack(tables.seaborn_pastel), '低彩度大面积填充，建议配深色描边。'),
  categories({
    source: 'Tableau / D3', sourceUrl: 'https://d3js.org/d3-scale-chromatic/categorical#schemeTableau10',
    attribution: 'Tableau 10 · D3 distribution, Mike Bostock', version: d3Version, license: d3License,
  }, 'tableau10', 'Tableau 10', schemeTableau10, '十种类别色，适合组间比较。'),
  categories({
    ...mpl, source: 'Matplotlib · tab20',
    sourceUrl: 'https://github.com/matplotlib/matplotlib/blob/v3.10.9/lib/matplotlib/_cm.py#L1299-L1320',
    attribution: 'Matplotlib Development Team · tab20 (_tab20_data)',
  }, 'tableau20', 'Tableau 20 · tab20', unpack(tables.tab20), 'Matplotlib 的 20 色表。工作台按原序取前 2 至 12 色，适合深浅配对。'),
  {
    source: 'Cubehelix / D3', sourceUrl: 'https://arxiv.org/abs/1108.5083',
    attribution: 'D. A. Green (2011) · D3 implementation', version: d3Version, license: d3License,
    id: 'cubehelix', name: 'Cubehelix', kind: 'sequential', interpolate: interpolateCubehelixDefault,
    description: '从黑到白的螺旋色图，用亮度传达数值变化。',
  },
  categories(original, 'studio-blue-orange', '经典蓝橙', ['#205687', '#CB5A28', '#398B90', '#775A9F', '#B18B35', '#9B4764', '#586674', '#88A459'], '蓝色对照与橙色处理，后续组以相近视觉权重补充。'),
  categories(original, 'studio-cool', '低饱和冷色', ['#355A78', '#4F9286', '#736491', '#869FB5', '#2E707C', '#9E98BA'], '适合冷色调的多图组合，细线建议分配不同标记。'),
  categories(original, 'studio-morandi', '莫兰迪填充', ['#7999B5', '#D59D86', '#94B29E', '#AA98B6', '#D0B677', '#8CBABB', '#BF8996', '#99A4AE'], '用于箱线、分组柱等填充面积较大的图形。'),
  categories(original, 'studio-ink', '深色实验组', ['#1B467C', '#A33734', '#19735B', '#64448D', '#976119', '#155F79', '#862F64', '#515C68'], '白底深色，适合谱线、伏安曲线和细线输出。'),
  studioRamp('studio-blue-green', '蓝绿渐进', 'sequential', ['#EDF8F3', '#9EDAC7', '#47A7AD', '#297090', '#153958'], '由浅至深，适合浓度、位移或强度。'),
  studioRamp('studio-anomaly', '冷暖对照', 'diverging', ['#1F4C80', '#76B5CA', '#F5F5F5', '#E8A372', '#963832'], '以中性灰表示基准，冷暖两端分别表示负向和正向。'),
  categories(original, 'studio-focus', '中性重点', ['#B34723', '#43566B', '#738294', '#A5AEB9', '#536D73', '#889592'], '首组高彩度强调，其余组形成低彩度参照。'),
  categories(original, 'studio-distinct', '高辨识分组', ['#17508F', '#CA5821', '#168066', '#91498B', '#B59222', '#328DB8', '#962E3C', '#637D29', '#555077', '#BC7758', '#378E89', '#4D5258'], '最多十二组，组数较多时搭配线型与点形。'),
  categories(original, 'studio-print', '打印友好', ['#172435', '#BC6325', '#265986', '#8AB598', '#874669', '#DCC665'], '明暗交替，适合灰度校样。浅色填充建议加深轮廓。'),
];

// Curated subject tags only affect discovery, never the underlying color data.
const subjectPicks: Record<string, string[]> = {
  materials: ['studio-ink', 'dark2', 'tol-bright', 'studio-cool', 'seaborn-dark', 'magma', 'viridis', 'coolwarm', 'vik', 'brocO'],
  chemistry: ['studio-blue-orange', 'seaborn-deep', 'set2', 'tol-muted', 'studio-morandi', 'plasma', 'studio-blue-green', 'rd-bu', 'spectral', 'twilight'],
  energy: ['studio-blue-orange', 'tol-vibrant', 'studio-ink', 'seaborn-colorblind', 'paired', 'inferno', 'batlow', 'vik', 'studio-anomaly', 'twilight'],
  mechanics: ['studio-ink', 'studio-print', 'dark2', 'tol-bright', 'tol-high-contrast', 'studio-focus', 'batlow', 'cividis', 'coolwarm', 'rd-bu', 'brocO'],
  electrical: ['studio-distinct', 'tol-vibrant', 'tableau10', 'tableau20', 'set1', 'studio-focus', 'inferno', 'blues', 'pu-or', 'vik', 'twilight'],
  optics: ['tol-bright', 'studio-cool', 'okabe-ito', 'seaborn-muted', 'plasma', 'magma', 'cubehelix', 'roma', 'coolwarm', 'twilight', 'batlowO'],
  environment: ['studio-morandi', 'tol-light', 'accent', 'set3', 'seaborn-pastel', 'pu-bu-gn', 'studio-blue-green', 'yl-gn-bu', 'br-bg', 'broc', 'romaO'],
  earth: ['paired', 'tol-muted', 'set3', 'studio-cool', 'batlow', 'lajolla', 'bu-gn', 'broc', 'roma', 'rd-yl-bu', 'romaO', 'batlowO'],
  simulation: ['tableau10', 'tableau20', 'studio-distinct', 'studio-print', 'seaborn-deep', 'viridis', 'cividis', 'lajolla', 'cubehelix', 'studio-anomaly', 'vik', 'batlowO', 'brocO'],
};

const definitions: PaletteDefinition[] = entries.map(entry => ({
  ...entry, version: entry.version ?? d3Version,
  collection: entry.source === original.source ? 'original' : 'classic',
  disciplines: ['general', ...Object.keys(subjectPicks).filter(key => subjectPicks[key].includes(entry.id))],
}));
const definitionById = new Map(definitions.map((definition) => [definition.id, definition]));

export function recommendPalettes(kind: PaletteKind, discipline: string, chartKind: string, count?: number): PaletteDefinition[] {
  const allowed = listPalettes(kind).filter(p => count === undefined || (p.maxColors ?? 12) >= count);
  const subjects = allowed.filter(p => p.disciplines.includes(discipline));
  const chartPicks = kind === 'qualitative'
    ? ['bar', 'errorbar', 'boxplot', 'violin'].includes(chartKind)
      ? ['studio-morandi', 'seaborn-deep', 'tol-muted', 'set2', 'studio-print', 'paired']
      : ['xrd', 'raman', 'ftir', 'xps', 'uvvis', 'pl'].includes(chartKind)
        ? ['studio-ink', 'tol-bright', 'studio-cool', 'dark2']
        : ['studio-blue-orange', 'dark2', 'tol-vibrant', 'okabe-ito', 'studio-distinct']
    : kind === 'diverging' ? ['correlation', 'residual'].includes(chartKind) ? ['rd-bu', 'vik', 'studio-anomaly'] : ['vik', 'coolwarm', 'broc']
      : kind === 'cyclic' ? ['twilight', 'romaO', 'brocO']
        : chartKind === 'temperature' ? ['inferno', 'lajolla', 'magma'] : ['viridis', 'batlow', 'cividis', 'studio-blue-green'];
  const rank = (p: PaletteDefinition) => {
    const priority = chartPicks.indexOf(p.id);
    return priority < 0 ? chartPicks.length : priority;
  };
  return (subjects.length ? subjects : allowed).sort((a, b) => rank(a) - rank(b));
}

function normalizeHex(color: string): string {
  return (formatHex(color) ?? color).toUpperCase();
}

export const minColors = (kind: PaletteKind) => kind === 'diverging' || kind === 'cyclic' ? 3 : 2;

function validCount(count: number): boolean {
  return Number.isInteger(count) && count >= 2 && count <= 12;
}

export function listPalettes(kind?: PaletteKind): PaletteDefinition[] {
  return definitions.filter((definition) => !kind || definition.kind === kind);
}

export function getPaletteDefinition(paletteId: string): PaletteDefinition | undefined {
  return definitionById.get(paletteId);
}

export function getPaletteColors(paletteId: string, count: number): string[] | null {
  const definition = getPaletteDefinition(paletteId);
  if (!definition || !validCount(count) || count < minColors(definition.kind)) return null;

  if (definition.kind === 'qualitative') {
    if (!definition.colors || count > (definition.maxColors ?? 0)) return null;
    return definition.colors.slice(0, count).map(normalizeHex);
  }

  if (definition.kind === 'diverging') {
    const exactScheme = definition.discreteSchemes?.[count];
    if (exactScheme) return exactScheme.map(normalizeHex);
    if (!definition.interpolate) return null;
    return sampleInterpolator(definition.interpolate, count);
  }

  if (!definition.interpolate) return null;
  if (definition.kind === 'cyclic') {
    const sample = definition.interpolate;
    return Array.from({ length: count }, (_, i) => normalizeHex(sample(i / count)));
  }
  return sampleInterpolator(definition.interpolate, count);
}

export function getContinuousColor(paletteId: string, position: number): string | null {
  const definition = getPaletteDefinition(paletteId);
  if (!definition?.interpolate || !Number.isFinite(position)) return null;
  const clampedPosition = Math.max(0, Math.min(1, position));
  return normalizeHex(definition.interpolate(clampedPosition));
}

export function sampleInterpolator(interpolator: (position: number) => string, count: number): string[] {
  if (!validCount(count)) return [];
  return Array.from({ length: count }, (_, index) => {
    const position = index / (count - 1);
    return normalizeHex(interpolator(position));
  });
}
