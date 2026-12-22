import { useState } from 'react';
import { chartScale, scaleColors, scaleTicks, symmetricMinimum, validateScale } from './scale';
import { asText, confirmGroupName, groupNameKey, relations, twoDigits } from './studio-model';
import type { Studio } from './use-studio';
import type { ScaleSettings } from './studio-types';
import { MiniStrip } from './ui';

function decimal(raw: string) {
  const token = raw.trim().replaceAll('−', '-');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(token)) return NaN;
  const value = Number(token);
  return value === 0 && /[1-9]/.test(token.split(/[eE]/)[0]) ? NaN : value;
}

export function MappingPanel({ studio, close }: { studio: Studio; close: () => void }) {
  const { r, update } = studio;
  const [groups, setGroups] = useState(r.groups);
  const correlation = r.chartKind === 'correlation';
  const actual = chartScale(r.chartKind, r.scale);
  const [draft, setDraft] = useState({ ...actual, min: String(actual.min), max: String(actual.max), center: String(actual.center), ticks: actual.ticks.join(', ') });
  if (r.kind === 'qualitative') {
    const names = groups.map(g => asText(g.name, 24));
    const keys = names.map(groupNameKey);
    const error = keys.some(name => !name) || new Set(keys).size !== keys.length;
    const needsConfirmation = groups.some(group => group.nameNeedsConfirmation);
    return <form className="stack" onSubmit={e => {
      e.preventDefault(); if (error) return;
      update({ groups: groups.map((group, index) => confirmGroupName(group, names[index])) }); close();
    }}>
      <p>{relations[r.relation]} · 组名与颜色一起保存，可在同篇论文的图中复用。</p>
      {needsConfirmation && <p role="status">重复组名已自动编号。请核对标有“待确认”的组，点击“应用组名”后即可按同名匹配配色。</p>}
      {groups.map((g,i) => <label key={g.id} className="group-input"><i style={{ background: r.colors[i] }}/>{twoDigits(i+1)}
        <input maxLength={24} aria-label={`实验组 ${i+1} 名称`} value={g.name} onChange={e => setGroups(groups.map((entry,j) => i === j ? { ...entry, name: e.target.value } : entry))}/><span>{g.role}{g.nameNeedsConfirmation ? ' · 待确认' : ''}</span></label>)}
      {error && <p role="alert">每个实验组都需要一个不同的名称。</p>}
      <div className="actions"><button className="primary" disabled={error}>应用组名</button></div>
    </form>;
  }
  const divergent = r.kind === 'diverging';
  const center = decimal(draft.center);
  const max = decimal(draft.max);
  const lower = decimal(draft.min);
  const min = draft.symmetric ? symmetricMinimum(lower, center, max) : lower;
  const scale: ScaleSettings = { ...draft, min, max, center, ticks: draft.ticks.trim() ? draft.ticks.trim().split(/[,，\s]+/).map(decimal) : [] };
  const error = scale.ticks.some(tick => !Number.isFinite(tick)) ? '自定义刻度需使用可表示的十进制数或科学记数法。' : validateScale(r.kind, scale);
  return <form className="stack" onSubmit={e => {
    e.preventDefault();
    if (!error) { update({ scale: correlation ? { ...r.scale, continuous: scale.continuous } : scale }); close(); }
  }}>
    <div className="filters">
      {(['min','center','max'] as const).map(key => key !== 'center' || divergent ? <label key={key}>{({ min:'下限',center:'中心基准值',max:'上限' })[key]}
        <input type="number" step="any" required disabled={correlation || (key === 'min' && draft.symmetric)} value={key === 'min' && draft.symmetric ? Number.isFinite(min) ? min : '' : draft[key]}
          onChange={e => setDraft({ ...draft, [key]: e.target.value })}/></label> : null)}
    </div>
    {divergent && !correlation && <label><input type="checkbox" checked={draft.symmetric} onChange={e => setDraft({ ...draft, symmetric: e.target.checked })}/> 以中心为基准对称展开，按上限计算下限</label>}
    {correlation && <p>相关矩阵和数值色图导出均使用 Pearson r 的固定范围 −1 至 1。切换到其他图型可继续编辑原范围。</p>}
    <div className="filters">
      {r.kind === 'sequential' && <label>映射方式<select value={draft.scale} onChange={e => setDraft({ ...draft, scale: e.target.value as 'linear' | 'log' })}><option value="linear">线性</option><option value="log">对数（正值）</option></select></label>}
      <label>色标类型<select value={draft.continuous ? 'continuous' : 'discrete'} onChange={e => setDraft({ ...draft, continuous: e.target.value === 'continuous' })}><option value="continuous">连续色标</option><option value="discrete">离散色阶</option></select></label>
    </div>
    {!correlation && <label>自定义刻度<input value={draft.ticks} placeholder="留空自动计算，或输入逗号分隔的数值" onChange={e => setDraft({ ...draft, ticks: e.target.value })}/></label>}
    {error ? <p role="alert">{error}</p> : <><MiniStrip colors={scaleColors(r.colors, r.kind, scale, 129)}/><p>刻度　{scaleTicks(r.kind,scale).join(' · ')}</p></>}
    <div className="actions"><button className="primary" disabled={!!error}>应用映射</button></div>
  </form>;
}
