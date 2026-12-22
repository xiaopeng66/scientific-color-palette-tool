import { useState } from 'react';
import { ColorWheel } from './ColorWheel';
import { Icon } from './Icon';
import { chartScale, pointLabel } from './scale';
import { hasFixedSpan, linkRuleOptions, type LinkRule } from './palette-linking';
import { relations } from './studio-model';
import type { Adjustments } from './studio-engine';
import type { Relation, ScaleSettings } from './studio-types';
import type { Studio } from './use-studio';
import './palette-editor.css';

const adjustmentLabels: Record<keyof Adjustments, string> = {
  hue: '整体色相', chroma: '彩度', lightness: '明度', span: '色相跨度',
  lightnessSpan: '明度跨度', warmth: '冷暖', emphasis: '强调程度', retention: '原色保留',
};

function Sliders({ studio, advanced }: { studio: Studio; advanced: boolean }) {
  const { r, begin, end, adjust } = studio;
  return <div className="sliders">{(Object.keys(adjustmentLabels) as (keyof Adjustments)[]).slice(advanced ? 4 : 0, advanced ? 8 : 4).map(key => {
    const max = key === 'hue' ? 180 : 100;
    const value = r.adjustments[key];
    const fixed = key === 'span' && hasFixedSpan(r.kind, r.linkRule);
    const reason = fixed ? '搭配规则固定色相间隔，可通过整体色相旋转配色。' : undefined;
    return <label key={key} title={reason}>
      <span>{adjustmentLabels[key]}</span>
      <input aria-label={adjustmentLabels[key]} aria-description={reason} type="range" value={value} min={key === 'retention' ? 0 : -max} max={max} disabled={fixed || r.locks.every(Boolean)}
        onPointerDown={begin} onPointerUp={end} onPointerCancel={end} onKeyDown={begin} onKeyUp={end} onBlur={end} onChange={e => adjust(key, e.target.valueAsNumber)}/>
      <output>{fixed ? '固定' : `${value > 0 ? '+' : ''}${value}${key === 'hue' ? '°' : '%'}`}</output>
    </label>;
  })}</div>;
}

export function PaletteEditor({ studio, mapping }: { studio: Studio; mapping: () => void }) {
  const { r, update, rebuild } = studio;
  const [ok, setOk] = useState(false);
  const linked = r.editMode === 'linked';
  const locked = r.locks.filter(Boolean).length;
  const available = r.colors.length - locked;
  const categorical = r.kind === 'qualitative';
  const scale = chartScale(r.chartKind, r.scale);
  const center = r.kind === 'diverging' && (r.colors.length-1)/2 === r.anchorIndex;
  const help = studio.notice || (r.locks[r.anchorIndex] ? '当前色已锁定，拖动其他编号可调整其余颜色。' : !linked ? '仅调整选中颜色，色阶明暗顺序请在图中复核。' : center ? '发散中心保持中性。调整色相请选择两侧颜色。' : '拖动任意编号联动整套颜色，向外拖动提高彩度。');
  return <section className="editor-panel panel" id="palette-editor">
    <div className="panel-head row"><h2>配色调节</h2><div className="segmented" role="group" aria-label="调色模式">
      <button aria-pressed={linked} onClick={() => update({ editMode: 'linked' })}><Icon name="link"/>整套联动</button>
      <button aria-pressed={!linked} onClick={() => update({ editMode: 'single' })}>单色微调</button>
    </div></div>
    {linked && <div className="rule-grid">
      {categorical ? <>
        <label>搭配规则<select value={r.linkRule} aria-label="联动搭配规则" title={linkRuleOptions.find(o => o.id === r.linkRule)?.description} onChange={e => rebuild({ linkRule: e.target.value as LinkRule })}>
          {linkRuleOptions.map(o => <option value={o.id} key={o.id}>{o.name}</option>)}
        </select></label>
        <label>实验关系<select value={r.relation} aria-label="实验关系" onChange={e => rebuild({ relation: e.target.value as Relation })}>
          {Object.entries(relations).map(([value, text]) => <option value={value} key={value}>{text}</option>)}
        </select></label>
      </> : <>
        {r.kind === 'sequential' ? <label>色阶结构<select value={r.scale.ramp} onChange={e => rebuild({ scale: { ...r.scale, ramp: e.target.value as ScaleSettings['ramp'] } })}><option value="mono">单色渐进</option><option value="duo">双色渐进</option><option value="multi">多色渐进</option></select></label>
        : <label>{r.kind === 'cyclic' ? '周期范围' : '中心基准'}<button className="outlined" onClick={mapping}>{r.kind === 'cyclic' ? `${scale.min}° – ${scale.max}°` : `${scale.min} / ${scale.center} / ${scale.max}`}</button></label>}
        {r.kind === 'cyclic' ? <label>首尾闭合<button className="outlined" onClick={mapping}>{r.scale.continuous ? '连续色标' : '离散色标'}</button></label> : <div className="endpoints">{(['start','end'] as const).map((side,i) => {
          const index = i ? r.colors.length-1 : 0;
          return <label key={side}>{r.kind === 'diverging' ? i ? '正侧' : '负侧' : i ? '结束色' : '起始色'}<input type="color" value={r.colors[index]} disabled={r.locks[index]} onFocus={studio.begin} onBlur={studio.end} onChange={e => studio.endpoint(side,e.target.value.toUpperCase())}/></label>;
        })}</div>}
      </>}
    </div>}
    {linked && <div className="adjust-section"><div className="row"><h3>整体调整</h3><span className="adjust-scope">{available} 色可调{locked > 0 && ` · ${locked} 锁定`}</span><span className="grow"/>
      {([['柔和','chroma',-12],['鲜明','chroma',12],['提亮','lightness',10],['加深','lightness',-10]] as const).map(([name,key,delta]) => <button key={name} disabled={!available || r.adjustments[key] === Math.sign(delta) * 100} onClick={() => studio.adjust(key, Math.min(100, Math.max(-100, r.adjustments[key] + delta)))}>{name}</button>)}
    </div><Sliders studio={studio} advanced={false}/>
    {hasFixedSpan(r.kind, r.linkRule) && <p className="span-note">未锁定颜色保持当前色相间隔，可整体旋转。</p>}
    <div className="adjust-more"><details><summary>高级调整<Icon name="chevron"/></summary><Sliders studio={studio} advanced/><p>原色保留限制整体调整和智能改善的幅度。修改基准色或搭配规则后，以当前配色重新开始。</p></details>
      <button disabled={!available || !Object.values(r.adjustments).some(Boolean)} onClick={studio.clearAdjustments} title="恢复本轮整体调整前的色值" aria-label="整体调整归零"><Icon name="reset"/>归零</button>
    </div></div>}
    <div className="wheel-title row"><h3>{linked ? '基准色' : '当前色'}</h3><span>{categorical ? r.groups[r.anchorIndex].name : `${scale.continuous ? '控制点' : '区间中点'} ${pointLabel(r.anchorIndex, r.colors.length, r.kind,scale)}`}</span><span className="grow"/><div className="mode-links"><button aria-pressed={!ok} onClick={() => setOk(false)}>HSB</button><button aria-pressed={ok} onClick={() => setOk(true)}>OKLCH</button></div></div>
    <ColorWheel studio={studio} ok={ok}/>
    <p className={`link-feedback ${studio.notice ? 'notice' : ''}`} role="status">{help}</p>
  </section>;
}
