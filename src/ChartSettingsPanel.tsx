import { useContext, useState } from 'react';
import { FigureData } from './Preview';
import { showsMarkers } from './chart-encoding';
import { chartFonts, chartLimits, defaultChartSettings, isFieldChart, type ChartKind, type ChartSettings } from './chart-settings';
import './chart-studio.css';

type PanelProps = {
  settings: ChartSettings;
  onChange: (next: ChartSettings) => void;
  chartKind?: ChartKind;
};

function PaperWidth({ value, onChange }: { value: number; onChange: (width: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [min, max] = chartLimits.widthMm;
  return <div className="paper-width">
    <span>图宽</span>
    {[85, 180].map(width => <button type="button" key={width} aria-pressed={value === width}
      onClick={() => onChange(width)}>{width === 85 ? '单栏' : '双栏'} {width}</button>)}
    <label><input type="number" min={min} max={max} step="any" aria-label="自定义图宽 (mm)" value={draft ?? value}
      onChange={event => {
        const { value, valueAsNumber } = event.currentTarget;
        setDraft(value);
        if (valueAsNumber >= min && valueAsNumber <= max) onChange(valueAsNumber);
      }}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
      onBlur={() => {
        if (draft && Number.isFinite(+draft)) onChange(Math.max(min, Math.min(max, +draft)));
        setDraft(null);
      }} /> mm</label>
  </div>;
}

export function ChartSettingsPanel({ settings, onChange, chartKind }: PanelProps) {
  const change = (patch: Partial<ChartSettings>) => onChange({ ...settings, ...patch });
  const slider = (key: keyof typeof chartLimits, label: string) => {
    const [min, max, step] = chartLimits[key];
    return <label className="paper-slider" data-for-isolated={key === 'pointSize' && isolated || undefined}><span>{label}</span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={settings[key]}
        onChange={event => change({ [key]: event.currentTarget.valueAsNumber })} />
      <output>{settings[key]} pt</output>
    </label>;
  };
  const select = (key: 'fontFamily' | 'marker' | 'legend' | 'lineStyle' | 'error' | 'barFill' | 'colorbarPosition', label: string, values: Record<string, string>) => (
    <label>{label}<select aria-label={label} value={settings[key]} disabled={key === 'colorbarPosition' && !settings.showColorbar}
      onChange={event => change({ [key]: event.currentTarget.value })}>
      {Object.entries(values).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select></label>
  );
  const check = (key: 'grid' | 'outline' | 'texture' | 'showColorbar' | 'showTicks', label: string) => (
    <label data-for-isolated={key === 'outline' && isolated || undefined}><input type="checkbox" checked={settings[key]} disabled={key === 'showTicks' && !settings.showColorbar}
      onChange={event => change({ [key]: event.currentTarget.checked })} />{label}</label>
  );
  const field = chartKind && isFieldChart(chartKind);
  const scatter = chartKind && ['scatter', 'prediction', 'residual'].includes(chartKind);
  const filled = chartKind && ['bar', 'errorbar', 'boxplot', 'violin'].includes(chartKind);
  const curve = !field && !scatter && !filled;
  const showTexture = !chartKind || filled || chartKind === 'multipanel';
  const bars = !chartKind || ['bar', 'errorbar', 'multipanel'].includes(chartKind);
  const xy = useContext(FigureData);
  const markers = !chartKind || (!field && showsMarkers(chartKind, settings.marker));
  // A measured line still draws a mark for any run with no visible length.
  const isolated = chartKind === 'line' && !markers && !!xy;
  const points = markers || isolated || chartKind === 'boxplot' || chartKind === 'violin';
  const fillOutline = showTexture && (!bars || settings.barFill !== 'hollow');
  return <div className="paper-controls">
    <PaperWidth value={settings.widthMm} onChange={widthMm => change({ widthMm })} />
    <div className="paper-background"><span>纸面</span>
      {[['#FFFFFF', '白色'], ['#F1F4F8', '浅灰']].map(([color, name]) => <button key={color} type="button"
        aria-pressed={settings.background === color} onClick={() => change({ background: color })}>
        <i style={{ background: color }} />{name}</button>)}
      <label><input type="color" aria-label="自定义背景" value={settings.background}
        onChange={event => change({ background: event.currentTarget.value.toUpperCase() })} />{settings.background}</label>
    </div>
    <div className="paper-pairs">
      {select('fontFamily', '字体', Object.fromEntries(chartFonts.map(font => [font, font])))}
      {!field && select('legend', '图例', { top: '顶部', bottom: '底部', none: '隐藏' })}
      {curve && select('lineStyle', '线型', { auto: '自动', solid: '实线', dashed: '虚线', dotted: '点线', dashdot: '点划线' })}
      {bars && select('barFill', '柱填充', { solid: '实心', soft: '半透明', hollow: '空心' })}
      {(!chartKind || field) && select('colorbarPosition', '色标位置', { top: '上方', bottom: '下方' })}
      {!field && !filled && select('marker', '点形', { auto: '自动', circle: '圆形', square: '方形', triangle: '三角形', diamond: '菱形', none: scatter ? '沿用散点' : '隐藏曲线标记' })}
      {(!chartKind || chartKind === 'errorbar' || chartKind === 'multipanel') && select('error', '误差', { sd: '标准差 SD', sem: '标准误 SEM' })}
    </div>
    {slider('fontSize', '字号')}
    {slider('axisWidth', '轴线宽')}
    {(curve || chartKind === 'contour') && slider('lineWidth', '曲线宽')}
    {points && slider('pointSize', isolated ? '孤立点' : '点大小')}
    <div className="paper-checks">
      {!field && check('grid', '网格线')}
      {(markers || isolated || fillOutline) && check('outline', isolated ? '孤立点描边' : '填充描边')}
      {showTexture && check('texture', '填充纹理')}
      {(!chartKind || field) && check('showColorbar', '色标')}
      {(!chartKind || field) && check('showTicks', '色标刻度')}
    </div>
    <div className="paper-reset"><small>{chartKind === 'correlation' ? 'Pearson r 的色标固定为 −1 至 1。' : '图宽按 SVG 导出的实际尺寸计算。'}</small>
      <button type="button" onClick={() => onChange({ ...defaultChartSettings })}>恢复默认</button>
    </div>
  </div>;
}
