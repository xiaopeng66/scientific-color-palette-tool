export const chartOptions = [
  { id: 'line', name: '多组折线', category: '实验与统计' },
  { id: 'bar', name: '分组柱状', category: '实验与统计' },
  { id: 'errorbar', name: '误差柱状', category: '实验与统计' },
  { id: 'scatter', name: '散点图', category: '实验与统计' },
  { id: 'boxplot', name: '箱线图', category: '实验与统计' },
  { id: 'violin', name: '小提琴图', category: '实验与统计' },
  { id: 'multipanel', name: '多面板组图', category: '实验与统计' },
  { id: 'heatmap', name: '连续热图', category: '矩阵与数值场' },
  { id: 'correlation', name: '相关矩阵', category: '矩阵与数值场' },
  { id: 'contour', name: '等高线', category: '矩阵与数值场' },
  { id: 'temperature', name: '温度场', category: '矩阵与数值场' },
  { id: 'stress', name: '应力场', category: '矩阵与数值场' },
  { id: 'displacement', name: '位移场', category: '矩阵与数值场' },
  { id: 'xrd', name: 'XRD 衍射谱', category: '材料与光谱' },
  { id: 'raman', name: 'Raman 光谱', category: '材料与光谱' },
  { id: 'ftir', name: 'FTIR 红外谱', category: '材料与光谱' },
  { id: 'xps', name: 'XPS 能谱', category: '材料与光谱' },
  { id: 'uvvis', name: 'UV–Vis 吸收谱', category: '材料与光谱' },
  { id: 'pl', name: 'PL 发射谱', category: '材料与光谱' },
  { id: 'cv', name: 'CV 循环伏安', category: '电化学与循环' },
  { id: 'gcd', name: 'GCD 恒流充放电', category: '电化学与循环' },
  { id: 'nyquist', name: 'Nyquist 阻抗谱', category: '电化学与循环' },
  { id: 'cycling', name: '循环响应', category: '电化学与循环' },
  { id: 'tga', name: 'TGA 热重', category: '热分析与力学' },
  { id: 'dsc', name: 'DSC 差示扫描量热', category: '热分析与力学' },
  { id: 'stress-strain', name: '应力–应变', category: '热分析与力学' },
  { id: 'prediction', name: '预测与实测', category: '模型检验' },
  { id: 'residual', name: '预测残差', category: '模型检验' },
] as const;

export type ChartKind = typeof chartOptions[number]['id'];
export const isChartKind = (value: unknown): value is ChartKind => chartOptions.some(option => option.id === value);
export const isFieldChart = (kind: ChartKind) => chartOptions.some(option => option.id === kind && option.category === '矩阵与数值场');

export const chartFonts = ['Arial', 'Times New Roman', 'Segoe UI', 'Microsoft YaHei'] as const;
export type ChartSettings = {
  widthMm: number;
  background: string;
  fontFamily: typeof chartFonts[number];
  fontSize: number;
  axisWidth: number;
  lineWidth: number;
  pointSize: number;
  legend: 'top' | 'bottom' | 'none';
  lineStyle: 'auto' | 'solid' | 'dashed' | 'dotted' | 'dashdot';
  barFill: 'solid' | 'soft' | 'hollow';
  marker: 'auto' | 'circle' | 'square' | 'triangle' | 'diamond' | 'none';
  grid: boolean;
  outline: boolean;
  texture: boolean;
  showColorbar: boolean;
  colorbarPosition: 'top' | 'bottom';
  showTicks: boolean;
  error: 'sd' | 'sem';
};

// One SVG user unit represents one PostScript point at the exported paper size.
export const defaultChartSettings: ChartSettings = {
  widthMm: 85, background: '#FFFFFF', fontFamily: 'Arial', fontSize: 7,
  axisWidth: 0.55, lineWidth: 1.15, pointSize: 4, legend: 'top', lineStyle: 'auto', marker: 'auto',
  grid: true, barFill: 'solid', outline: false, texture: false,
  showColorbar: true, colorbarPosition: 'bottom', showTicks: true, error: 'sd',
};

export const chartLimits = {
  widthMm: [65, 240, 1], fontSize: [6, 12, 0.5], axisWidth: [0.25, 1.5, 0.05],
  lineWidth: [0.3, 3, 0.05], pointSize: [1, 8, 0.5],
} as const;

export function parseChartSettings(value: unknown): ChartSettings {
  const parsed = { ...defaultChartSettings };
  if (!value || typeof value !== 'object') return parsed;
  const data = value as Record<string, unknown>;
  for (const key of Object.keys(chartLimits) as (keyof typeof chartLimits)[]) {
    const [min, max] = chartLimits[key];
    const number = data[key];
    if (typeof number === 'number' && Number.isFinite(number)) parsed[key] = Math.max(min, Math.min(max, number));
  }
  for (const key of ['grid', 'outline', 'texture', 'showColorbar', 'showTicks'] as const) {
    if (typeof data[key] === 'boolean') parsed[key] = data[key];
  }
  if (typeof data.background === 'string' && /^#[a-f0-9]{6}$/i.test(data.background)) parsed.background = data.background.toUpperCase();
  parsed.fontFamily = chartFonts.find(font => data.fontFamily === font) ?? parsed.fontFamily;
  const option = <T extends string>(input: unknown, choices: T[], fallback: T) => choices.find(choice => choice === input) ?? fallback;
  parsed.legend = option(data.legend, ['top', 'bottom', 'none'], parsed.legend);
  parsed.lineStyle = option(data.lineStyle, ['auto', 'solid', 'dashed', 'dotted', 'dashdot'], parsed.lineStyle);
  parsed.barFill = option(data.barFill, ['solid', 'soft', 'hollow'], parsed.barFill);
  parsed.colorbarPosition = option(data.colorbarPosition, ['top', 'bottom'], parsed.colorbarPosition);
  parsed.marker = option(data.marker, ['auto', 'circle', 'square', 'triangle', 'diamond', 'none'], parsed.marker);
  parsed.error = option(data.error, ['sd', 'sem'], parsed.error);
  return parsed;
}
