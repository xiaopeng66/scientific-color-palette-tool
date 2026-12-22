import { useMemo, useState, type ReactNode } from 'react';
import { disciplineOptions, getPaletteColors, getPaletteDefinition, listPalettes, recommendPalettes, type PaletteDefinition, type PaletteKind } from './palette-library';
import { type ChartKind } from './chart-settings';
import { kinds, presetCandidate, previewColors, type Recipe } from './studio-model';
import { Icon } from './Icon';
import { paletteSourcesText } from './palette-sources';
import { download, MiniStrip } from './ui';

function SourceLink({ sourceUrl, children }: { sourceUrl: string; children: ReactNode }) {
  const embedded = import.meta.env.MODE === 'standalone' && sourceUrl === '/palette-sources.txt';
  const href = sourceUrl === '/palette-sources.txt' ? `${import.meta.env.BASE_URL}palette-sources.txt` : sourceUrl;
  return <a href={embedded ? `data:text/plain;charset=utf-8,${encodeURIComponent(paletteSourcesText)}` : href}
    download={embedded ? 'palette-sources.txt' : undefined} target={embedded ? undefined : '_blank'} rel="noreferrer"
    title={embedded ? '下载来源与许可' : undefined} onClick={embedded ? event => {
      event.preventDefault();
      download(new Blob([paletteSourcesText], { type: 'text/plain;charset=utf-8' }), 'palette-sources.txt');
    } : undefined}>{children}</a>;
}

const scenarios: [string, string, string, ChartKind][] = [
  ['time','时序响应曲线','dark2','line'], ['groups','实验分组对比','okabe-ito','errorbar'], ['stats','分布与离散程度','studio-morandi','violin'],
  ['xrd','材料表征 · XRD','studio-ink','xrd'], ['cv','循环伏安 · CV','studio-blue-orange','cv'], ['raman','拉曼光谱','tol-bright','raman'],
  ['strain','应力–应变','studio-ink','stress-strain'], ['field','连续数值场','viridis','heatmap'], ['difference','相对基准的差值','rd-bu','heatmap'],
  ['correlation','相关系数矩阵','vik','correlation'], ['phase','相位角与取向','twilight','heatmap'], ['predict','实测与模型预测','studio-distinct','prediction'],
];
const preview = (p: PaletteDefinition) => getPaletteColors(p.id, Math.min(6, p.maxColors ?? 6)) ?? [];
type Props = { recipe: Recipe; discipline: string; setDiscipline: (id: string) => void; choose: (id: string, chart?: ChartKind) => void };
function Discipline({ discipline, setDiscipline }: Pick<Props, 'discipline'|'setDiscipline'>) {
  return <select aria-label="学科方向" value={discipline} onChange={e => setDiscipline(e.target.value)}>{disciplineOptions.map(d => <option value={d.id} key={d.id}>{d.name}</option>)}</select>;
}

export function Sidebar({ recipe: r, discipline, setDiscipline, choose, browse, importFile }: Props & { browse: () => void; importFile: () => void }) {
  const [filter, setFilter] = useState('推荐');
  // Cache on the actual constraints, including role order after reversing a layered scheme.
  const protectedValues = r.colors.map((c, i) => r.locks[i] ? c : '').join(',');
  const layers = r.relation === 'layered' ? JSON.stringify(r.groups.map(g => g.role)) : '';
  const pairs = r.relation === 'paired' ? JSON.stringify(r.groups.map((group, index) => [group.role, r.colors[index]])) : '';
  const duplicates = new Set(r.colors).size < r.colors.length ? r.colors.join() : '';
  const candidates = useMemo(() => {
    const ids = new Set([...listPalettes(r.kind).map(p => p.id), ...scenarios.map(s => s[2])]);
    return new Map([...ids].map(id => [id, presetCandidate(id, r)]));
  }, [r.kind, protectedValues, layers, pairs, duplicates]);
  const options = useMemo(() => {
    const compatible = listPalettes(r.kind).filter(p => r.colors.length <= (p.maxColors ?? 12));
    if (filter !== '推荐') return compatible.filter(p => p.collection === (filter === '经典' ? 'classic' : 'original'));
    const picks = recommendPalettes(r.kind, discipline, r.chartKind, r.colors.length).filter(p => compatible.includes(p));
    const current = compatible.find(p => p.id === r.paletteId);
    return current && !picks.slice(0,6).includes(current) ? [current, ...picks.filter(p => p !== current)] : picks;
  }, [r.kind, r.chartKind, r.paletteId, r.colors.length, discipline, filter]);
  const scenario = scenarios.find(s => s[2] === r.paletteId && s[3] === r.chartKind && candidates.get(s[2])?.colors);
  return <aside className="sidebar panel" aria-label="实验配置">
    <div className="row"><h2>实验配置</h2><button className="text-blue" onClick={importFile}><Icon name="upload"/>导入</button></div>
    <label>学科方向<Discipline discipline={discipline} setDiscipline={id => { setDiscipline(id); setFilter('推荐'); }}/></label>
    <label>实验场景<select value={scenario?.[0] ?? ''} aria-label="常用实验场景" onChange={e => {
      const s = scenarios.find(row => row[0] === e.target.value);
      if (s) choose(s[2], s[3]);
    }}><option disabled value="">选择实验场景</option>{scenarios.map(([id,label,palette]) => {
      const limit = getPaletteDefinition(palette)?.maxColors ?? 12;
      const { colors, notice } = candidates.get(palette)!;
      return <option key={id} value={id} disabled={!colors} title={notice || undefined}>{label}{!colors && (r.colors.length > limit ? ` · 最多 ${limit} 色` : ' · 锁色冲突')}</option>;
    })}</select></label>
    <h3>数据类型</h3>
    <div className="kind-grid">{kinds.map(k => <button key={k.id} aria-pressed={r.kind === k.id} title={k.detail} onClick={() => {
      setFilter('推荐');
      if (k.id === r.kind) return;
      const chart = k.id === 'qualitative' ? 'line' : 'heatmap';
      const palette = previewColors(k.palette, r) ? k.palette : recommendPalettes(k.id, discipline, chart, r.colors.length)[0]?.id;
      if (palette) choose(palette, chart);
    }}><span className={`glyph ${k.id}`}><i/><i/><i/></span>{k.label}</button>)}</div>
    <div className="palette-title row"><h2>色板资源</h2><button className="text-blue" onClick={browse}>全部<Icon name="arrowRight"/></button></div>
    <div className="segmented" aria-label="资源分类">{['推荐','经典','原创'].map(t => <button key={t} aria-pressed={filter === t} onClick={() => setFilter(t)}>{t}</button>)}</div>
    <div className="palette-list" aria-label="推荐色板">{options.map(p => {
      const { colors, notice } = candidates.get(p.id)!;
      return <button key={p.id} disabled={!colors} aria-pressed={!!colors && r.paletteId === p.id} title={notice || p.description} onClick={() => choose(p.id)}>
        <span>{p.name.replace('ColorBrewer ','')}</span>{!colors ? <small>锁色冲突</small> : p.id === r.paletteId && <Icon name="check"/>}
        {colors && <MiniStrip colors={colors}/>}
      </button>;
    })}{!options.length && <p>该类型暂无此分类色板。</p>}</div>
  </aside>;
}

export function Resources({ recipe, discipline, setDiscipline, choose }: Props) {
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<PaletteKind | ''>('');
  const [collection, setCollection] = useState('');
  const options = listPalettes(kind || undefined).filter(p => (!collection || p.collection === collection) && p.disciplines.includes(discipline) &&
    `${p.name} ${p.source} ${p.description} ${p.id}`.toLowerCase().includes(search.toLowerCase().trim()));
  return <div className="resource-page">
    <div className="filters"><input type="search" aria-label="搜索色板" placeholder="搜索色板或来源" value={search} onChange={e => setSearch(e.target.value)}/>
      <Discipline discipline={discipline} setDiscipline={setDiscipline}/>
      <select aria-label="色板类型" value={kind} onChange={e => setKind(e.target.value as PaletteKind | '')}><option value="">全部类型</option>{kinds.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
      <select aria-label="资源分类" value={collection} onChange={e => setCollection(e.target.value)}><option value="">全部来源</option><option value="classic">经典</option><option value="original">原创</option></select>
    </div>
    <p role="status">共 {options.length} 套，当前 {recipe.colors.length} 色。同类型预览保留锁定色。色数超过上限时，请先在工作台减少颜色。</p>
    {!options.length && <div className="resource-empty">
      <h3>没有找到符合条件的色板</h3>
      <p>可缩短搜索词，或清除学科、类型与来源筛选后重试。</p>
      <button className="outlined" onClick={() => { setSearch(''); setKind(''); setCollection(''); setDiscipline('general'); }}>清除筛选</button>
    </div>}
    <div className="resource-grid">{options.map(p => {
      const { colors, notice } = presetCandidate(p.id, recipe);
      return <article key={p.id}>
        <button onClick={() => choose(p.id)} disabled={!colors} aria-pressed={!!colors && recipe.paletteId === p.id}>
          <strong>{p.name}</strong><small>{kinds.find(k => k.id === p.kind)?.label} · 最多 {Math.min(12, p.maxColors ?? 12)} 色</small>
          <MiniStrip colors={colors ?? preview(p)}/><span>{notice || p.description}</span>
        </button><SourceLink sourceUrl={p.sourceUrl}>{p.source} <Icon name="external"/></SourceLink>
      </article>;
    })}</div>
  </div>;
}

export function Sources({ recipe: r }: { recipe: Recipe }) {
  const def = getPaletteDefinition(r.paletteId);
  const original = def && getPaletteColors(def.id, r.colors.length)?.join() === r.colors.join();
  return <div className="stack">
    <MiniStrip colors={r.colors}/><h3>{r.name}</h3>
    {def ? <><p>{original ? '当前色值与源色板一致。' : `当前为基于 ${def.name} 的自定义配色。`}{def.description}</p>
      <p>{def.attribution}</p><p>{def.version} · {def.license}</p><SourceLink sourceUrl={def.sourceUrl}>查看来源 <Icon name="external"/></SourceLink></> : <p>自定义或导入配色，按实际 sRGB 色值保存。</p>}
    <h3>计算方法</h3><p>按 OKLCH 调节色相、彩度与感知明度。连续区间在 OKLab 中插值，约束线性 sRGB 相对亮度。类别色按 CIEDE2000 色差比较，结合亮度、背景和三种色觉模拟评估。</p>
    <a href="https://doi.org/10.1109/TVCG.2009.113" target="_blank" rel="noreferrer">色觉模拟模型 · Machado et al., 2009 <Icon name="external"/></a>
  </div>;
}
