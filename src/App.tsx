import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import studioLogo from './assets/studio.svg?inline';
import { visionModes, type VisionMode } from './accessibility';
import type { ChartPreviewHandle } from './ChartPreview';
import type { ChartSettings } from './chart-settings';
import { exportOptions, type ExportFormat } from './exporters';
import { ExportPanel } from './ExportPanel';
import { Icon } from './Icon';
import { MappingPanel } from './MappingPanel';
import { PaletteEditor } from './PaletteEditor';
import { ImportPanel, PaletteLibrary, SavePanel, type LibraryProps } from './PaletteLibrary';
import { disciplineOptions } from './palette-library';
import { Figure, FigureData, Preview, renderFigure, VisionSelect } from './Preview';
import { presetWithNotice, type Recipe } from './studio-model';
import { openWorkspace, useWorkspacePreferences } from './use-workspace-preferences';
import { FigureProof } from './FigureProof';
import { usePaletteLibrary } from './use-palette-library';
import { Resources, Sidebar, Sources } from './StudioResources';
import { Swatches } from './Swatches';
import { download, Modal } from './ui';
import { useStudio } from './use-studio';
import type { PairFocus } from './pair-analysis';
import { pairIndices } from './pair-analysis';
import { fitsXY, type XYSession } from './xy-data';
import { DataPanel } from './DataPanel';
import { disableVisits, isOnlineStudio, privacyRequested, visitsDisabled } from './visits';

function VisitPrivacy() {
  const [disabled, setDisabled] = useState(visitsDisabled);
  const [saved, setSaved] = useState(true);
  return <details className="visit-privacy">
    <summary>隐私与访问统计</summary>
    <p>实验数据、配色和导出文件仅在本机处理。在线版通过 Cloudflare 统计访问时间、来源域名、国家或地区、设备与浏览器类别，使用本站随机 ID 区分回访。统计库不保存 IP，记录保留 90 天。</p>
    {privacyRequested() ? <p>已按浏览器的隐私设置关闭统计。</p> : <label>
      <input type="checkbox" checked={disabled} onChange={event => {
        setSaved(disableVisits(event.target.checked));
        setDisabled(visitsDisabled());
      }}/>此浏览器不再参与统计（不影响已记录的访问）
    </label>}
    {!saved && <p role="status">无法保存偏好，仅本次打开有效。</p>}
  </details>;
}

function unavailablePanel() {
  return { default: () => <p role="alert">面板未能加载。请关闭面板，保存配色后刷新页面。</p> };
}
const Compare = lazy(() => import('./Compare').then(m => ({ default: m.Compare })).catch(unavailablePanel));
const Improve = lazy(() => import('./Compare').then(m => ({ default: m.Improve })).catch(unavailablePanel));
const PaperSettings = lazy(() => import('./ChartSettingsPanel').then(m => ({ default: m.ChartSettingsPanel })).catch(unavailablePanel));
const titles = { browse: '色板资源', library: '我的配色', save: '保存配色', import: '导入配色', paper: '论文版式', source: '来源与方法', mapping: '数值映射', compare: '方案对比', improve: '智能改善', data: '实验数据', figure: '图表放大', proof: '同图校样' };
type Panel = keyof typeof titles;
const tabs = [['config','layers','配置'],['edit','adjust','调色'],['chart','line','图表'],['export','code','导出']] as const;
type Tab = typeof tabs[number][0];

function PaperPanel({ recipe, apply }: { recipe: Recipe; apply: (settings: ChartSettings) => void }) {
  const [settings, setSettings] = useState(recipe.settings);
  return <div className="paper-form"><div><Figure recipe={{ ...recipe, settings }} mode="normal"/></div>
    <div className="stack"><PaperSettings settings={settings} chartKind={recipe.chartKind} onChange={setSettings}/>
    <div className="actions"><button className="primary" onClick={() => apply(settings)}>应用版式</button></div></div>
  </div>;
}

function FigureZoom({ recipe, mode, change, before }: { recipe:Recipe; mode:VisionMode; change:(mode:VisionMode)=>void; before?:string[] }) {
  const [zoom, setZoom] = useState(1);
  return <div className="figure-modal">
    <div className="row">
      <VisionSelect value={mode} change={change}/>
      <div className="row zoom-controls" role="group" aria-label="图表缩放">
        <button aria-label="缩小" disabled={zoom === 1} onClick={() => setZoom(zoom - .5)}><Icon name="minus"/></button>
        <button aria-label="适应窗口" title="适应窗口" onClick={() => setZoom(1)}>{zoom === 1 ? '适应' : `${zoom * 100}%`}</button>
        <button aria-label="放大" disabled={zoom === 3} onClick={() => setZoom(zoom + .5)}><Icon name="plus"/></button>
      </div>
    </div>
    {before && <p>正在查看调整前的配色</p>}
    <div className="figure-viewport" tabIndex={0} role="region" aria-label="放大图，使用方向键滚动">
      <div style={{ width:`${zoom * 100}%`, height:`${zoom * 100}%` }}><Figure recipe={before ? {...recipe, colors:before} : recipe} mode={mode}/></div>
    </div>
  </div>;
}

export default function App() {
  const [{ raw, initial }] = useState(openWorkspace);
  const studio = useStudio(initial);
  const { r, work } = studio;
  const [mode, setMode] = useState<VisionMode>(() => visionModes.find(v => v.id === initial.visionMode)?.id ?? 'normal');
  const [format, setFormat] = useState<ExportFormat>(() => exportOptions.find(o => o.id === initial.exportFormat)?.id ?? 'python');
  const [discipline, setDiscipline] = useState<string>(() => disciplineOptions.find(d => d.id === initial.discipline)?.id ?? 'general');
  const [recent, setRecent] = useState<string[]>(() => Array.isArray(initial.recent) ? initial.recent.filter(id => typeof id === 'string').slice(0,20) : []);
  const remember = (id: string) => setRecent(ids => [id, ...ids.filter(other => other !== id)].slice(0,20));
  const [panel, setActivePanel] = useState<Panel>();
  const [preferred, setPreferred] = useState<string>();
  const [notice, notify] = useState('');
  const library = usePaletteLibrary(panel === 'save' || panel === 'library' || panel === 'compare', notify);
  const warning = useWorkspacePreferences(raw, work, mode, format, discipline, recent);
  const [tab, setTab] = useState<Tab>('edit');
  const [exportOpen, setExportOpen] = useState(false);
  const [dock, setDock] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [focus, setFocus] = useState<PairFocus>();
  const [showBefore, setShowBefore] = useState(false);
  const [xyBinding, setXyBinding] = useState<{ batch:number; session:XYSession }>();
  const chartRef = useRef<ChartPreviewHandle>(null);
  const exportsRef = useRef<HTMLDetailsElement>(null);
  const xy = xyBinding?.batch === studio.batch && fitsXY(xyBinding.session,r) ? xyBinding.session : undefined;
  const packet = { source:xy ? 'xy' as const : 'demo' as const, batch:studio.batch, mode,
    render: (view: VisionMode) => renderFigure(r,view,xy) };
  useEffect(() => {
    if (!xyBinding || xy) return;
    setXyBinding(undefined); setFocus(undefined);
    notify('工作图或组别已更换，已切回演示数据。请重新绑定本机数据。');
  }, [xyBinding,xy]);
  // Group IDs only identify a group within one working figure.
  useEffect(() => { setFocus(undefined); }, [studio.batch]);
  useEffect(() => { setShowBefore(false); }, [r]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => notify(''), 2400);
    return () => clearTimeout(timer);
  }, [notice]);
  function navigate(next: Tab) {
    setTab(next);
    if (next !== 'edit') setDock(false);
    if (next === 'export' && exportsRef.current) {
      exportsRef.current.open = true;
      setExportOpen(true);
      requestAnimationFrame(() => exportsRef.current?.scrollIntoView?.({ block: 'start' }));
    } else document.querySelector('.topbar')?.scrollIntoView?.({ block: 'start' });
  }
  function setPanel(next: Panel) {
    notify('');
    setActivePanel(next);
  }
  function close() { setActivePanel(undefined); }
  async function copyPalette() {
    try {
      await navigator.clipboard.writeText(r.colors.join(', '));
      notify(`已复制当前方案的 ${r.colors.length} 个 HEX 色值`);
    } catch {
      setFormat('hex');
      navigate('export');
      notify('请在导出区选中整套 HEX 色值并复制。');
    }
  }
  const before = showBefore ? studio.previousColors : undefined;
  async function downloadFigure(view: VisionMode) {
    try {
      const svg = view === mode ? chartRef.current?.getSvg() : await renderFigure(before ? { ...r, colors:before } : r, view, xy);
      if (!svg) return notify('图表加载中，请稍后重试');
      download(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${r.name}-${r.chartKind}${before ? '-before' : ''}-${view}.svg`);
    } catch { notify('图表下载失败，请重试。'); }
  }
  const compare = (id?: string) => { setPreferred(id); setPanel('compare'); };
  const resourceProps = { recipe: r, discipline, setDiscipline, choose: (id: string, chart?: Recipe['chartKind']) => {
    const { recipe: next, notice } = presetWithNotice(id, r, chart);
    if (!next) { notify(notice); return; }
    studio.update(next, notice || `${next.name} 已应用`);
    setShowBefore(false);
    if (panel) { close(); navigate('edit'); }
  } };
  const libraryProps: LibraryProps = { ...library, studio, close, compare, notify, recent, remember };
  const mapping = () => setPanel('mapping');
  const select = (i: number) => { studio.select(i); navigate('edit'); };
  const applyXY = (recipe:Recipe,session:XYSession,sameBinding:boolean) => {
    if (sameBinding) {
      if (recipe !== r) studio.update({ chartKind:recipe.chartKind, groups:recipe.groups });
      setXyBinding({ batch:studio.batch, session });
    } else {
      setXyBinding({ batch:studio.load(recipe), session });
      setFocus(undefined);
    }
    setShowBefore(false); close(); notify(`已应用 ${session.rowCount} 行、${session.pointCount} 个有效测量点`);
  };
  const removeXY = () => { setXyBinding(undefined); setFocus(undefined); setShowBefore(false); close(); notify('本机数据已移除，当前图切回演示数据'); };
  const pair = focus ? pairIndices(r.groups,focus) : undefined;
  const pairRule = pair ? `.workspace.pair-focused .editor-color:not([data-group-index="${pair[0]}"]):not([data-group-index="${pair[1]}"]){opacity:.3;filter:saturate(.45)}.workspace.pair-focused .editor-color[data-group-index="${pair[0]}"],.workspace.pair-focused .editor-color[data-group-index="${pair[1]}"]{box-shadow:inset 0 -4px rgb(20 46 70/.78)}.workspace.pair-focused .chart-preview [data-group-index]:not([data-group-index="${pair[0]}"]):not([data-group-index="${pair[1]}"]){opacity:.15}.workspace.pair-focused .chart-preview [data-group-index="${pair[0]}"],.workspace.pair-focused .chart-preview [data-group-index="${pair[1]}"]{filter:drop-shadow(0 0 1.25px #132c44)}` : '';
  return <>
    <header className="topbar"><div className="row app-width">
      <div className="brand"><img src={studioLogo} alt="科研配色器标志" width="36" height="36"/>
        <div><h1>科研配色器</h1><span>Scientific Palette Studio</span></div></div>
      <nav><button aria-current="page" onClick={() => navigate('edit')}>配色工作台</button><button onClick={() => setPanel('browse')}>色板资源</button><button disabled={library.busy} onClick={() => setPanel('library')}>我的配色</button></nav>
      <span className="grow"/><button className="mobile-library" aria-label="我的配色" disabled={library.busy} onClick={() => setPanel('library')}><Icon name="book"/></button>
      <button className="outlined" disabled={library.busy} onClick={() => setPanel('save')}><Icon name="save"/>保存</button>
      <button className="primary" onClick={() => navigate('export')}><Icon name="download"/>导出</button>
    </div></header>
    {warning && <p className="storage-alert" role="alert">{warning}</p>}
    <FigureData.Provider value={xy}>
    {pairRule && <style>{pairRule}</style>}
    <main className={`app-width workspace tab-${tab}${sidebarCollapsed ? ' sidebar-collapsed' : ''}${pair ? ' pair-focused' : ''}`}>
      <Sidebar {...resourceProps} browse={() => setPanel('browse')} importFile={() => setPanel('import')}/>
      <Swatches studio={studio} copy={copyPalette} compare={() => compare()} source={() => setPanel('source')} groups={mapping} collapsed={sidebarCollapsed} toggleSidebar={() => setSidebarCollapsed(v => !v)}/>
      <PaletteEditor studio={studio} mapping={mapping}/>
      <Preview studio={studio} mode={mode} change={setMode} select={select} chartRef={chartRef} settings={() => setPanel('paper')} improve={() => { setShowBefore(false); setPanel('improve'); }} download={downloadFigure} focus={focus} onFocusPair={setFocus} openData={() => setPanel('data')} enlarge={() => setPanel('figure')} proof={() => setPanel('proof')} before={before} toggleBefore={() => setShowBefore(v => !v)}/>
      <details className="result-panel panel" ref={exportsRef} onToggle={e => setExportOpen(e.currentTarget.open)}>
        <summary><Icon name="code"/><h2>色值与导出</h2><span className="grow"/><span>{exportOptions.find(o => o.id === format)?.label} · sRGB</span><Icon name="chevron"/></summary>
        <ExportPanel open={exportOpen} work={work} format={format} change={setFormat} notify={notify} select={select} packet={packet}/>
      </details>
      {import.meta.env.MODE === 'production' && isOnlineStudio() && <VisitPrivacy/>}
    </main>
    <div className="mobile-tabs">{tabs.map(([id,icon,label]) => <button aria-pressed={tab === id} key={id} onClick={() => navigate(id)}><Icon name={icon}/>{label}</button>)}
      <button aria-pressed={dock} aria-label="悬浮预览" onClick={() => { if (tab !== 'edit') navigate('edit'); setDock(!dock); }}><Icon name="pin"/>悬浮图</button>
    </div>
    {dock && <aside className="preview-dock panel"><button aria-label="关闭悬浮预览" onClick={() => setDock(false)}><Icon name="close"/></button>
      {before && <small>调整前</small>}
      <Figure compact recipe={before ? { ...r, colors: before } : r} mode={mode}/></aside>}
    {panel && <Modal key={panel} notice={notice} title={panel === 'mapping' && r.kind === 'qualitative' ? '实验组设置' : titles[panel]} close={close} canClose={!library.busy}
      size={['compare','browse','figure','proof'].includes(panel) ? 'wide' : ['paper','improve','data'].includes(panel) ? 'large' : panel === 'library' ? 'medium' : ''}>
      <Suspense fallback={<p>正在加载…</p>}>
        {panel === 'browse' && <Resources {...resourceProps}/>}
        {panel === 'source' && <Sources recipe={r}/>}
        {panel === 'import' && <ImportPanel studio={studio} close={close}/>}
        {panel === 'save' && <SavePanel {...libraryProps}/>}
        {panel === 'library' && <PaletteLibrary {...libraryProps}/>}
        {panel === 'mapping' && <MappingPanel studio={studio} close={close}/>}
        {panel === 'compare' && <Compare studio={studio} mode={mode} focus={focus} close={close} library={library} discipline={discipline} prefer={preferred}/>}
        {panel === 'improve' && <Improve studio={studio} mode={mode} focus={focus} close={close}/>}
        {panel === 'paper' && <PaperPanel recipe={r} apply={settings => { studio.update({ settings }); close(); }}/>}
        {panel === 'data' && <DataPanel recipe={r} current={xy} apply={applyXY} remove={removeXY} close={close}/>}
        {panel === 'figure' && <FigureZoom recipe={r} mode={mode} change={setMode} before={before}/>}
        {panel === 'proof' && <FigureProof recipe={r} mode={mode} before={before} focus={focus}/>}
      </Suspense>
    </Modal>}
    {!panel && notice && <div className="toast" role="status">{notice}</div>}
    </FigureData.Provider>
  </>;
}
