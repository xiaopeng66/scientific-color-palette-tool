import { useEffect, useMemo, useState } from 'react';
import { exportIssue, exportOptions, exportPalette, exportPaletteBlob, exportTable, packageIssue, type ExportFormat } from './exporters';
import { Icon } from './Icon';
import { pointValues, scaleFraction } from './scale';
import { createScaleLookup } from './scale-lookup';
import { exportMetadata, type Work } from './studio-model';
import { download } from './ui';
import type { PaperPacket, Software } from './paper-package';

type Props = { open: boolean; work: Work; format: ExportFormat; change: (value: ExportFormat) => void; notify: (message: string) => void; select: (index: number) => void; packet?: PaperPacket };
const softwareOptions: { id: Software; label: string }[] = [
  { id: 'all', label: '全部绘图代码' }, { id: 'python', label: 'Python / Matplotlib' }, { id: 'r', label: 'R / ggplot2' },
  { id: 'matlab', label: 'MATLAB' }, { id: 'origin', label: 'Origin' }, { id: 'prism', label: 'GraphPad Prism' },
];
const formatGroups: [string, ExportFormat[]][] = [
  ['色值与方案', ['hex', 'rgb', 'json', 'csv']],
  ['实验数据表与 Origin', ['excel', 'prism', 'origin', 'jasc']],
  ['Python 绘图', ['python', 'matplotlib', 'listed', 'colormap', 'seaborn']],
  ['MATLAB 与 R', ['matlab', 'matlab-map', 'r', 'ggplot']],
  ['图例与排版', ['svg', 'legend', 'ase', 'latex', 'css']],
];
type LookupProps = { kind: Parameters<typeof createScaleLookup>[1]; scale: Work['recipe']['scale']; colors: string[]; copy: (hex: string) => void };

function ScaleLookup({ kind, scale, colors, copy }: LookupProps) {
  const [raw, setRaw] = useState(() => String(kind === 'cyclic' ? scale.min : scaleFraction(1, 2, kind, scale)));
  const lookup = useMemo(() => createScaleLookup(colors, kind, scale), [colors, kind, scale]);
  const result = lookup.read(raw);
  const unit = kind === 'cyclic' ? '°' : '';
  const mode = kind === 'cyclic' ? '周期角度' : kind === 'diverging' ? `中心 ${scale.center}` : scale.scale === 'log' ? '对数' : '线性';
  return <section className="scale-lookup" aria-label="按数值查色">
    <div className="lookup-input">
      <label htmlFor="scale-reading">按数值查色</label>
      <input id="scale-reading" value={raw} autoComplete="off" spellCheck={false} maxLength={64} placeholder="输入实测值"
        aria-invalid={'error' in result} aria-describedby="scale-feedback" onChange={e => setRaw(e.target.value)}/>
      <button className="outlined" disabled={'error' in result} aria-label="复制查色结果 HEX" onClick={() => { if ('color' in result) copy(result.color); }}>
        {'color' in result && <i style={{ background: result.color }}/>}
        <code>{'color' in result ? result.color : '—'}</code><Icon name="copy"/>
      </button>
      <output id="scale-feedback" htmlFor="scale-reading" aria-live="polite">{'error' in result ? result.error : result.detail}</output>
    </div>
    <div className="lookup-scale">
      <div className="lookup-ramp" aria-hidden="true">
        {lookup.samples.map((color, i) => <i key={i} style={{ background: color }}/>) }
        {'position' in result && <b style={{ left: `${result.position * 100}%` }}/>}
      </div>
      <div><span>{scale.min}{unit}</span><span>{mode} · 原色</span><span>{scale.max}{unit}</span></div>
    </div>
  </section>;
}

function goToExport(id: string) {
  const target = document.getElementById(id);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: 'start' });
}

export function ExportPanel({ open, work, format, change, notify, select, packet }: Props) {
  const { recipe: r } = work;
  const selected = exportOptions.find(o => o.id === format)!;
  const filename = format === 'matlab' ? 'studio_colororder.m' : format === 'matlab-map' ? 'studio_colormap.m' : `${r.name}-${format}.${selected.extension}`;
  const metadata = useMemo(() => exportMetadata(work), [work]);
  const values = useMemo(() => r.kind === 'qualitative' ? [] : pointValues(r.colors.length, r.kind, metadata.scale), [r, metadata]);
  const [raw, setRaw] = useState(false);
  const { code, rows, error } = useMemo<{code: string; rows?: string[][]; error: string}>(() => {
    if (!open) return { code: '', error: '' };
    try {
      if (format === 'excel' || format === 'prism') return { ...exportTable(r.colors,format,metadata), error: '' };
      return { code: exportPalette(r.colors,format,metadata), error: '' };
    }
    catch (reason) {
      return { code: '', error: reason instanceof Error ? reason.message : '无法生成此格式，请切换导出格式。' };
    }
  }, [open,r.colors,format,metadata]);
  const [software, setSoftware] = useState<Software>('all');
  const tableError = open ? exportIssue('prism', r.colors.length, r.kind, metadata.scale) : '';
  const zipError = open ? packageIssue(software, r.colors.length, r.kind, metadata.scale) : '';
  const [includeChart, setIncludeChart] = useState(packet?.source === 'demo');
  const [includeSimulation, setIncludeSimulation] = useState(false);
  const [packaging, setPackaging] = useState(false);
  useEffect(() => {
    setIncludeChart(packet?.source === 'demo');
    setIncludeSimulation(false);
  }, [packet?.source, packet?.batch]);
  useEffect(() => {
    if (!includeChart || packet?.mode === 'normal') setIncludeSimulation(false);
  }, [includeChart, packet?.mode]);
  async function copy(text: string, table = false) {
    try { await navigator.clipboard.writeText(text); notify(table ? '已复制整表，可直接粘贴到工作表' : '已复制'); }
    catch {
      if (table) change('prism');
      if (table || rows) setRaw(true);
      notify(table ? '已切换到制表符对照表，请在预览中手动复制。' : '请选中原始色值或代码手动复制');
    }
  }
  return <div className="export-body">
    <nav className="export-jump" aria-label="快速定位导出内容">
      <button onClick={() => goToExport(r.kind === 'qualitative' ? 'export-values' : 'scale-reading')}><Icon name="table"/>{r.kind === 'qualitative' ? '色值表' : '查色与色表'}</button>
      <button onClick={() => goToExport('export-format')}><Icon name="code"/>单项格式</button>
      <button onClick={() => goToExport('export-paper')}><Icon name="download"/>论文配色包</button>
    </nav>
    {open && r.kind !== 'qualitative' && <ScaleLookup key={[r.kind, metadata.scale.min, metadata.scale.max, metadata.scale.center, metadata.scale.scale].join(':')}
      kind={r.kind} scale={metadata.scale} colors={r.colors} copy={copy}/>}
    <div className="color-values" id="export-values" tabIndex={-1}>
      <div className="row"><h3>{r.kind === 'qualitative' ? '实验组对照表' : '色阶对照表'}</h3><span className="grow"/>
        <button className="text-blue" disabled={!!tableError} onClick={() => void copy(exportPalette(r.colors, 'prism', metadata), true)}><Icon name="table"/>复制整表</button>
      </div>
      {tableError && <p className="export-error">{tableError}</p>}
      <div className="value-row value-heading"><span>{r.kind === 'qualitative' ? '实验组' : r.scale.continuous ? '控制点' : '区间中点'}</span><span>HEX</span><span>RGB</span></div>
      {r.colors.map((c,i) => {
        const label = r.kind === 'qualitative' ? r.groups[i].name : `${values[i]}${r.kind === 'cyclic' ? '°' : ''}`;
        return <div className="value-row" key={i}>
          <button aria-label={`编辑第 ${i+1} 色 · ${label}`} onClick={() => select(i)}><i style={{ background: c }}/><span>{label}</span></button>
          <code>{c}</code><code>{[1,3,5].map(n => parseInt(c.slice(n,n+2),16)).join(', ')}</code>
          <button title="复制 HEX" aria-label={`复制 ${label} 的 HEX ${c}`} onClick={() => void copy(c)}><Icon name="copy"/></button>
        </div>;
      })}
      <p>点击名称可回到调色区。整表包含{r.kind === 'qualitative' ? '组名、角色' : '实际坐标、色阶类型'}、HEX 和 RGB。</p>
    </div>
    <div className="export-block">
      <div className="row"><label htmlFor="export-format">单项格式</label><span className="grow"/>
        <select id="export-format" value={format} onChange={e => { setRaw(false); change(e.target.value as ExportFormat); }}>{formatGroups.map(([label, ids]) =>
          <optgroup key={label} label={label}>{ids.map(id => <option key={id} value={id}>{exportOptions.find(o => o.id === id)!.label}</option>)}</optgroup>)}</select>
      </div>
      {error ? <p className="export-error" role="alert">{error} 仍可导出 HEX 和 JSON 配方。</p>
        : <>{rows && !raw ? <div className="export-preview export-grid" tabIndex={0}>
          <table aria-label={selected.label}><thead><tr>{rows[0].map(cell => <th key={cell} scope="col">{cell}</th>)}</tr></thead>
            <tbody>{rows.slice(1).map(row => <tr key={row[0]}>{row.map((cell,i) => <td key={i}>{cell}</td>)}</tr>)}</tbody>
          </table>
        </div> : <pre className="export-preview" tabIndex={0}><code>{code}</code></pre>}<p>{selected.hint}</p></>}
      <div className="actions">{rows && <button className="text-blue" onClick={() => setRaw(!raw)}>{raw ? '表格' : '原文'}</button>}
        {format !== 'ase' && <button className="outlined" disabled={!code} onClick={() => void copy(code)}><Icon name="copy"/>复制内容</button>}
        <button className="primary" disabled={!code} onClick={() => download(exportPaletteBlob(r.colors,format,metadata), filename)}><Icon name="download"/>下载 .{selected.extension}</button></div>
      </div>
    <section className="paper-package" aria-label="论文配色包" id="export-paper" tabIndex={-1}>
      <div className="row"><div><h3>论文配色包</h3><p>一次下载当前方案、色卡、图例、许可和复现清单。</p></div><span className="grow"/>
        <select aria-label="配色包软件" value={software} onChange={e => setSoftware(e.target.value as Software)}>{softwareOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select>
      </div>
      <div className="paper-package-options">
        <label><input type="checkbox" checked={includeChart} onChange={e => setIncludeChart(e.target.checked)} disabled={!packet}/>{packet?.source === 'xy' ? '包含本机数据图' : '包含示例图'}</label>
        <label><input type="checkbox" checked={includeSimulation} onChange={e => setIncludeSimulation(e.target.checked)} disabled={!packet || packet.mode === 'normal' || !includeChart}/>包含{packet?.mode === 'normal' ? '模拟图（先切换视觉模式）' : '模拟图'}</label>
      </div>
      <p>{packet?.source === 'xy' ? '本机数据图仅在勾选后写入。包内不含原始表，仍可从图形和坐标估读数据。' : '示例图使用演示数据。色表与绘图代码始终使用原始 sRGB 配色。'}</p>
      {zipError && <p className="export-error" role="alert">{zipError} 仍可单独保存 HEX 或完整方案 JSON。</p>}
      <button className="primary" disabled={!packet || packaging || !!zipError} onClick={() => {
        if (!packet || zipError) return;
        setPackaging(true);
        const snapshotRecipe = structuredClone(r);
        const snapshotPacket = { ...packet };
        void import('./paper-package').catch(() => { throw new Error('打包工具未能加载。可先下载单项文件，保存配色后再刷新。'); })
          .then(({ createPaperPackage }) => createPaperPackage(snapshotRecipe, snapshotPacket, { software, includeChart, includeSimulation }))
          .then(blob => { download(blob, `${r.name}-paper-package.zip`); notify('论文配色包已下载'); })
          .catch(error => notify(error instanceof Error ? error.message : '论文配色包生成失败'))
          .finally(() => setPackaging(false));
      }}><Icon name="download"/>{packaging ? '正在生成…' : '下载论文配色包 ZIP'}</button>
    </section>
  </div>;
}
