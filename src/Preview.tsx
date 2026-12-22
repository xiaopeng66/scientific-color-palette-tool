import { createContext, lazy, Suspense, useContext, type ComponentType, type Ref } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { visionModes, type VisionMode } from './accessibility';
import type { ChartPreviewHandle, ChartPreviewProps } from './ChartPreview';
import { bars, seriesStyle } from './chart-encoding';
import { chartOptions, isFieldChart, type ChartKind } from './chart-settings';
import { Icon } from './Icon';
import { MiniStrip } from './ui';
import { PaletteDiagnostics } from './PaletteDiagnostics';
import type { Recipe } from './studio-model';
import type { Studio } from './use-studio';
import type { XYSession } from './xy-data';
import type { PairFocus } from './pair-analysis';

const loadChart = () => import('./ChartPreview');
const ChartPreview = lazy<ComponentType<ChartPreviewProps>>(() => loadChart().then(m => ({ default: m.ChartPreview })).catch(() => ({
  default: () => <p role="alert">图表未能加载。可继续调色和导出色值。请先保存配色，再刷新页面。</p>,
})));
export const FigureData = createContext<XYSession | undefined>(undefined);

function figureProps(r: Recipe, mode: VisionMode, xy?: XYSession, showXYCounts?: boolean) {
  return { chartKind:r.chartKind, colors:r.colors, visionMode:mode, paletteKind:r.kind, xy,
    showXYCounts: showXYCounts ?? xy?.showXYCounts ?? false,
    settings:r.settings, groups:r.groups, scale:r.scale, centerValue:r.scale.center, redundantEncoding:r.redundantEncoding };
}

// A package may need several views of the same immutable snapshot. Mount off-screen
// so it never changes the user's active simulation, focus or measurement table.
export async function renderFigure(recipe: Recipe, mode: VisionMode, xy?: XYSession, showXYCounts?: boolean) {
  const { ChartPreview: Chart } = await loadChart().catch(() => {
    throw new Error('图表未能加载。请取消勾选图表后重新打包，或先下载单项文件。');
  });
  const mount = document.createElement('div');
  const root = createRoot(mount);
  const ref = { current: null } as { current: ChartPreviewHandle | null };
  try {
    flushSync(() => root.render(<Chart {...figureProps(recipe,mode,xy,showXYCounts)} ref={ref}/>));
    const svg = ref.current?.getSvg();
    if (!svg) throw new Error('图表尚未生成，请重新导出。');
    return svg;
  } finally { root.unmount(); }
}

export function Figure({ recipe: r, mode, compact, chartRef, showXYCounts }: {
  recipe: Recipe; mode: VisionMode; compact?: boolean; chartRef?: Ref<ChartPreviewHandle>; showXYCounts?: boolean;
}) {
  const xy = useContext(FigureData);
  return <Suspense fallback={<div className="chart-preview">加载预览…</div>}>
    <ChartPreview ref={chartRef} {...figureProps(r,mode,xy,showXYCounts)} compact={compact}/>
  </Suspense>;
}

export function VisionSelect({ value, change }: { value: VisionMode; change: (mode: VisionMode) => void }) {
  return <select aria-label="视觉模式" value={value} onChange={e => change(e.target.value as VisionMode)}>
    {visionModes.map(v => <option value={v.id} key={v.id}>{v.label}</option>)}
  </select>;
}

type PreviewProps = {
  studio: Studio; mode: VisionMode; change: (mode: VisionMode) => void; settings: () => void;
  improve: () => void; chartRef: Ref<ChartPreviewHandle>; download: (mode:VisionMode) => void; select: (i: number) => void;
  focus?: PairFocus; onFocusPair: (pair?: PairFocus) => void; openData: () => void; enlarge: () => void;
  before?: string[]; toggleBefore: () => void; proof: () => void;
};
export function Preview({ studio, mode, change, settings, improve, chartRef, download, select, focus, onFocusPair, openData, enlarge, proof, before, toggleBefore }: PreviewProps) {
  const { r, update } = studio;
  const xy = useContext(FigureData);
  const fills = bars(r.chartKind);
  const style = seriesStyle({ settings: r.settings, redundant: r.redundantEncoding }, r.chartKind, 0);
  const canVary = (style.line && r.settings.lineStyle === 'auto')
    || (style.showPoints && (r.settings.marker === 'auto' || r.settings.marker === 'none'));
  const distinguish = (enabled: boolean) => {
    if (!enabled || canVary) return update({ redundantEncoding: enabled });
    // Restore one visible channel and the switch in the same history entry.
    const next = { ...r.settings };
    if (style.line) next.lineStyle = 'auto';
    else next.marker = 'auto';
    update({ redundantEncoding: true, settings: next });
  };
  return <section className="preview-panel panel" aria-label="科研图表预览">
    <div className="row panel-head"><h2>图表预览</h2><span className="grow"/>
      <button onClick={openData} className={`data-launch${xy ? ' active' : ''}`} aria-label={xy ? '管理实验数据' : '导入实验数据'} title={xy ? `${xy.rowCount} 行，${xy.pointCount} 个有效点，点击查看或移除` : '粘贴表格或导入 CSV、TSV'}><Icon name="table"/>{xy ? `本机 ${xy.rowCount} 行` : '实验数据'}</button>
      <button onClick={settings} className="paper-options"><Icon name="adjust"/>论文版式<span>{r.settings.widthMm} mm</span></button>
      <button onClick={() => download('normal')} className="outlined" title="下载原色 SVG"><Icon name="download"/>{mode === 'normal' ? 'SVG' : '原色 SVG'}</button>
      <button onClick={enlarge} className="enlarge" aria-label="放大图表" title="放大图表"><Icon name="expand"/></button>
    </div>
    <div className="chart-tools row">
      <select aria-label="预览图型" value={r.chartKind} onChange={e => update({ chartKind: e.target.value as ChartKind })}>{[...new Set(chartOptions.map(c => c.category))].map(category =>
        <optgroup key={category} label={category}>{chartOptions.filter(c => c.category === category).map(c => <option key={c.id} value={c.id} disabled={(isFieldChart(c.id) && r.kind === 'qualitative') || (c.id === 'correlation' && r.kind !== 'diverging')}>{c.name}{c.id === 'correlation' ? ' · 发散型' : ''}</option>)}</optgroup>)}</select>
      <VisionSelect value={mode} change={change}/>
      {!isFieldChart(r.chartKind) && (fills
        ? <label><input type="checkbox" checked={r.settings.texture} onChange={e => update({ settings: { ...r.settings, texture:e.target.checked } })}/>区分纹理</label>
        : <label title={canVary ? undefined : `勾选后将${style.line ? '线型' : '点形'}改为自动`}>
          <input type="checkbox" checked={r.redundantEncoding && canVary} onChange={e => distinguish(e.target.checked)}/>{style.line ? '点形与线型' : '区分点形'}</label>)}
      <button className="proof-launch" onClick={proof} title="并排查看原色与灰度或色觉模拟"><Icon name="compare"/>同图校样</button>
    </div>
    <div className="chart-paper"><Figure recipe={before ? { ...r, colors:before } : r} mode={mode} chartRef={chartRef}/></div>
    {mode !== 'normal' && <div className="simulation-tools"><span>正在预览{visionModes.find(v => v.id === mode)?.label}</span><button onClick={() => download(mode)}><Icon name="download"/>模拟 SVG</button></div>}
    {studio.previousColors && <div className="before-tools">
      <button aria-pressed={!!before} onClick={toggleBefore}><Icon name="history"/>{before ? '查看当前方案' : '查看调整前'}</button>
      <div className={before ? 'shown' : ''}><span>调整前</span><MiniStrip colors={studio.previousColors}/></div>
      <div className={!before ? 'shown' : ''}><span>当前</span><MiniStrip colors={r.colors}/></div>
      {before && <small>图中为调整前颜色，检验与论文包使用当前方案。</small>}
    </div>}
    <PaletteDiagnostics key={studio.batch} colors={r.colors} mode={mode} onModeChange={change} kind={r.kind} scale={r.scale} background={r.settings.background} improve={improve} onSelect={select} selectedIndex={r.anchorIndex} studio={studio} focus={focus} onFocusPair={onFocusPair}/>
  </section>;
}
