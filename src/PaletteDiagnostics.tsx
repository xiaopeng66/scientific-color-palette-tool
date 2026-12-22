import { useMemo, useState } from 'react';
import { getLuminanceStructure, getPaletteProofs, getPaletteWarnings, rampStatistics, rampStepStatistics, relativeLuminance, simulateColor, visionModes, type PaletteProof, type VisionMode } from './accessibility';
import { figureRamp } from './scale';
import { inputFor } from './studio-model';
import type { ScaleSettings } from './studio-types';
import type { PaletteKind } from './palette-library';
import { Icon } from './Icon';
import { analyzePairs, describeEncoding, pairIds, pairIndices, trackedPair, type PairFocus, type PairIndices } from './pair-analysis';
import type { Studio } from './use-studio';
import './pair-proof.css';

type PaletteDiagnosticsProps = {
  colors: readonly string[];
  kind: PaletteKind;
  mode: VisionMode;
  selectedIndex: number;
  background: string;
  scale: ScaleSettings;
  studio: Studio;
  focus?: PairFocus;
  onFocusPair: (focus: PairFocus | undefined) => void;
  improve: () => void;
  onSelect: (index: number) => void;
  onModeChange: (mode: VisionMode) => void;
};

const indexLabel = (index: number) => String(index + 1).padStart(2, '0');
const differenceLabel = (value: number) => Number.isFinite(value) ? value.toFixed(2) : '—';

function LuminanceProfile({ proof, kind, selectedIndex, profile }: { proof: PaletteProof; kind: PaletteKind; selectedIndex: number; profile: number[] }) {
  const values = proof.luminances;
  const structure = getLuminanceStructure(profile, kind);
  const points = values.map((value, index) => ({ x: 32 + index * 304 / (kind === 'cyclic' && profile.length > values.length ? values.length : values.length - 1), y: 79 - value * 62 }));
  const plateaus = profile.slice(1).filter((v,i) => v === profile[i]).length;
  return <figure className="luminance-profile">
    <figcaption><strong>相对亮度曲线 <span>Y</span></strong><span>{structure === 'cyclic' ? '首尾闭合' : structure === 'increasing' ? '逐阶递增' : structure === 'decreasing' ? '逐阶递减' : structure === 'diverging' ? '两侧向中心变亮' : '明暗结构待复核'}</span></figcaption>
    <svg viewBox="0 0 352 104" role="img" aria-label={`${proof.label}相对亮度曲线，${values.map((value, index) => `色 ${indexLabel(index)}：${value.toFixed(3)}`).join('，')}`}>
      {[0, .5, 1].map(value => <g key={value} className="luminance-grid"><line x1="32" x2="336" y1={79 - value * 62} y2={79 - value * 62} /><text x="22" y={83 - value * 62} textAnchor="end">{value === .5 ? '0.5' : value}</text></g>)}
      {kind === 'diverging' && <g className="luminance-center"><line x1="184" x2="184" y1="12" y2="83" /><text x="184" y="8" textAnchor="middle">中心</text></g>}
      <polyline className="luminance-line" points={profile.map((v,i) => `${32 + i * 304 / (profile.length-1)},${79 - v * 62}`).join(' ')} />
      {points.map((point, index) => <g key={index}>
        <title>{`色 ${indexLabel(index)} · Y ${values[index].toFixed(3)}`}</title>
        {selectedIndex === index && <circle className="luminance-selected" cx={point.x} cy={point.y} r="7" />}
        <circle cx={point.x} cy={point.y} r="4" fill={proof.colors[index]} className="luminance-point" />
        <text x={point.x} y="98" textAnchor="middle" className={selectedIndex === index ? 'is-selected' : ''}>{indexLabel(index)}</text>
      </g>)}
    </svg>
    <p className={structure === 'mixed' ? 'profile-warning' : ''}>{structure === 'mixed'
      ? kind === 'diverging' ? '当前视图中，两侧未同时向中心变亮。请复核基准位置和明暗反转。' : '当前视图中有明暗反转或层次不足，可能影响数值大小的读取。'
      : '横轴为色板位置，纵轴为当前视图的线性 sRGB 相对亮度。'}</p>
    <p>{profile.length > values.length ? `沿连续色标检查 ${profile.length} 个采样点` : `检查 ${values.length} 个离散色阶`}，{plateaus ? `${plateaus} 处相邻采样亮度相同。` : '相邻采样亮度均有变化。'}</p>
  </figure>;
}

function PairName({ studio, proof, indices }: { studio: Studio; proof: PaletteProof; indices: PairIndices }) {
  return <span className="duo-names">{indices.map(i => {
    const group = studio.r.groups[i];
    return <span key={group.id} title={group.name}><i style={{ background: proof.colors[i] }}/><span>{group.name}</span></span>;
  })}</span>;
}

type PairProps = Pick<PaletteDiagnosticsProps, 'studio' | 'focus' | 'onFocusPair' | 'onSelect'> & { proof: PaletteProof };

function PairInspection({ studio, focus, onFocusPair, onSelect, proof }: PairProps) {
  const { r } = studio;
  const selected = pairIndices(r.groups, focus);
  const nearest = proof.closestPair!;
  const atNearest = selected && nearest.every(i => selected.includes(i));
  const current = trackedPair(proof, r.groups, focus);
  const info = describeEncoding(r, current.indices);
  const [open, setOpen] = useState(false);
  const rows = useMemo(() => open ? analyzePairs(proof) : [], [proof, open]);
  const activate = (pair: PairIndices) => onFocusPair(pairIds(r.groups, pair));
  return <>
    <div className="duo-nearest" aria-label="当前视图最近色对">
      <span>最近色对</span>
      <PairName studio={studio} proof={proof} indices={nearest}/>
      <button onClick={() => atNearest ? onFocusPair(undefined) : activate(nearest)}>
        <Icon name={atNearest ? 'close' : 'pin'}/>{atNearest ? '取消聚焦' : '聚焦色对'}
      </button>
    </div>
    {selected && <div className="duo-inspection">
      <div className="row"><strong>跟踪色对</strong><span className="grow"/><span>{proof.shortLabel} ΔE₀₀ {differenceLabel(current.delta)}</span>
        {!atNearest && <button onClick={() => onFocusPair(undefined)}>取消聚焦</button>}
      </div>
      <div className="pair-actions">{current.indices.map((i, j) => <div key={r.groups[i].id}>
        <i style={{ background: proof.colors[i] }}/><span><b>{r.groups[i].name}</b><small>{info.labels[j]}</small></span>
        <button data-index={i} aria-label={`设为基准 ${r.groups[i].name}`} aria-pressed={i === r.anchorIndex} onClick={() => onSelect(i)}>
          {i === r.anchorIndex ? '当前基准' : '设为基准'}
        </button>
      </div>)}</div>
      <div className="duo-note"><p>{info.reason}</p>{info.patch && <button className="outlined" title="仅调整图表样式，保留全部颜色" onClick={() => studio.update(info.patch!, '已更新图表样式，所有色值保持不变。')}>{info.action}</button>}</div>
    </div>}
    <details className="duo-table" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary><span>全部色对 · {r.colors.length * (r.colors.length - 1) / 2} 对</span><Icon name="chevron"/></summary>
      {open && <><div className="proof-table-head"><span>{proof.shortLabel} · 选择两组进行跟踪</span><span>ΔE₀₀ ↑</span></div>
        <div className="duo-list" role="group" aria-label={`${proof.shortLabel}全部色对`}>
          {rows.map(({ indices, delta }) => <button key={indices.join('-')} aria-pressed={!!selected && indices.every(i => selected.includes(i))}
            aria-label={`跟踪 ${indices.map(i => r.groups[i].name).join(' 与 ')}，色差 ${differenceLabel(delta)}`} onClick={() => activate(indices)}>
            <PairName studio={studio} proof={proof} indices={indices}/><span>{differenceLabel(delta)}</span>
          </button>)}
        </div></>}
    </details>
  </>;
}

export function PaletteDiagnostics({ colors, kind, scale, mode, selectedIndex, onSelect, onModeChange, background, improve, studio, focus, onFocusPair }: PaletteDiagnosticsProps) {
  const fillModel = useMemo(() => inputFor(studio.r).fillModel, [studio.r.chartKind, studio.r.settings.barFill, studio.r.settings.texture]);
  const proofs = useMemo(() => getPaletteProofs(colors, background, fillModel), [colors, background, fillModel]);
  const diagnostics = proofs.find(proof => proof.mode === mode)!;
  const rampSamples = useMemo(() => figureRamp(studio.r.chartKind, colors, kind, scale), [colors, kind, scale, studio.r.chartKind]);
  const rampViews = useMemo(() => rampSamples
    ? Object.fromEntries(visionModes.map(view => [view.id, rampSamples.map(color => simulateColor(color, view.id))])) as Partial<Record<VisionMode, readonly string[]>>
    : undefined, [rampSamples]);
  const warnings = useMemo(() => getPaletteWarnings(colors, kind, proofs, background, fillModel, rampViews, scale.continuous), [colors, kind, proofs, background, fillModel, rampViews, scale.continuous]);
  const contrast = diagnostics.contrast;
  const weakest = diagnostics.weakestContrastIndex;
  const rampStats = useMemo(() => rampViews ? rampStepStatistics(rampViews[mode]!, kind) : undefined, [rampViews, mode, kind]);
  const weakestFill = diagnostics.weakestFillIndex === undefined ? undefined : studio.r.groups[diagnostics.weakestFillIndex]?.name;
  const stats = rampStatistics(colors, kind, mode, scale.continuous);
  const profile = useMemo(() => rampViews ? rampViews[mode]!.map(relativeLuminance) : diagnostics.luminances, [rampViews, mode, diagnostics]);
  const structure = getLuminanceStructure(profile, kind);
  const categorical = kind === 'qualitative';
  const weakestVision = proofs.slice(2).reduce((a, b) => a.minimumDifference <= b.minimumDifference ? a : b);
  return <section className="palette-diagnostics" aria-labelledby="diagnostics-heading">
    <div className="diagnostics-title row"><h3 id="diagnostics-heading">配色检验</h3><span>{mode === 'normal' ? '原色计算' : mode === 'grayscale' ? '灰度计算' : diagnostics.shortLabel + '模拟'}</span><span className="grow"/><button className="improve" onClick={improve}><Icon name="optimize"/>智能改善</button></div>
    <div className="diagnostic-metrics">
      <div><span>{categorical ? '组色' : '控制点'}最小 ΔE₀₀</span><strong>{differenceLabel(diagnostics.minimumDifference)}</strong></div>
      <div><span>{categorical ? '组色' : '控制点'}最低背景对比</span><strong>{contrast.toFixed(2)}<em> : 1</em></strong></div>
      {categorical ? <div className="duo-weak"><span>对比最低组</span><strong title={studio.r.groups[weakest].name}><i style={{ background: diagnostics.colors[weakest] }}/><span>{studio.r.groups[weakest].name}</span></strong></div>
        : <div><span>{kind === 'diverging' ? '两侧偏差' : '相邻色差 CV'}</span><strong>{((kind === 'diverging' ? stats.balance : stats.uniformity) * 100).toFixed(1)}%</strong></div>}
    </div>
    {fillModel && <div className="diagnostic-fill-row">
      <span>半透明填充主体 · 相对背景</span>
      <strong>{(diagnostics.fillContrast ?? 1).toFixed(2)} : 1</strong>
      <span title={weakestFill}>{weakestFill}</span>
      <small>按 50% 不透明度计算最低对比，不含描边、网格与边缘抗锯齿。</small>
    </div>}

    {categorical && <PairInspection studio={studio} focus={focus} onFocusPair={onFocusPair} onSelect={onSelect} proof={diagnostics}/>}
    {!categorical && diagnostics.closestPair && <div className="closest-pair" aria-label="最近色对检查">
      <span>最近色对</span>
      <div>{diagnostics.closestPair.map(index => <button key={index} type="button" aria-label={`设为基准 色阶 ${index + 1} ${colors[index]}`} title="设为调色基准" aria-pressed={index === selectedIndex} onClick={() => onSelect(index)}><i style={{ background: diagnostics.colors[index] }} /><span>{indexLabel(index)}</span><Icon name="edit" /></button>)}</div>
    </div>}

    {kind !== 'qualitative' && <details><summary>相对亮度曲线 · {structure === 'mixed' ? '检查明暗顺序' : structure === 'cyclic' ? '首尾闭合' : structure === 'diverging' ? '双侧有序' : structure === 'increasing' ? '递增' : '递减'}<Icon name="chevron"/></summary><LuminanceProfile proof={diagnostics} kind={kind} selectedIndex={selectedIndex} profile={profile} /></details>}

    <details className="vision-proofing">
      <summary><span>色觉与灰度对照</span><span className="duo-summary">{weakestVision.shortLabel}最低 {differenceLabel(weakestVision.minimumDifference)}</span><Icon name="chevron" /></summary>
      <div className="proof-table-head" aria-hidden="true"><span>点击切换视图</span><span>{fillModel ? 'ΔE₀₀ / 填充对比' : '最小 ΔE₀₀'}</span></div>
      <div className="proof-rows" role="group" aria-label="配色多视图对照">
        {proofs.map(proof => <button key={proof.mode} type="button" className={`proof-row${mode === proof.mode ? ' is-active' : ''}`} aria-label={`查看${proof.label}`} aria-pressed={mode === proof.mode} onClick={() => onModeChange(proof.mode)}>
          <span className="proof-mode-name">{proof.shortLabel}{mode === proof.mode && <Icon name="check" />}</span>
          {categorical && proof.closestPair ? <PairName studio={studio} proof={proof} indices={proof.closestPair}/> : <span className="proof-color-strip" aria-hidden="true">{proof.colors.map((color, index) => <i key={index} style={{ background: color }} />)}</span>}
          <span className="proof-difference" title={`组色最小 ΔE₀₀ ${differenceLabel(proof.minimumDifference)}；名义背景对比 ${proof.contrast.toFixed(2)} : 1${proof.fillContrast === undefined ? '' : `；填充主体对比 ${proof.fillContrast.toFixed(2)} : 1`}`}>
            {differenceLabel(proof.minimumDifference)}{proof.fillContrast !== undefined && <small>{proof.fillContrast.toFixed(2)} : 1</small>}
          </span>
        </button>)}
      </div>
      <p className="proof-footnote">{categorical ? '每行列出该视图下最近的两组。切换视图会保留已聚焦的色对。' : '每行保留相同颜色顺序。'}配色代码保留原色。</p>
    </details>

    {rampStats && <div className="ramp-sample-stats" aria-label="连续色标采样色差统计">
      <strong>实际色标 · {rampSamples!.length} 点</strong>
      <span>ΔE₀₀ 中位数 {differenceLabel(rampStats.median)}</span>
      <span>P95 {differenceLabel(rampStats.p95)}</span>
      <span>相邻色差 CV {(rampStats.uniformity * 100).toFixed(1)}%</span>
      <span>重复步数 {rampStats.repeated}</span>
      <span>最长连续同色 {rampStats.longest} 步</span>
      <small>按当前视图相邻采样点计算。P95 是第 95 百分位数。</small>
    </div>}

    <details className="diagnostic-notes"><summary><span>计算方法与检查建议{warnings.length > 0 && <small>{warnings.length} 项建议</small>}</span><Icon name="chevron" /></summary>
      {warnings.length > 0 && <ul>{warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>}
      <p>ΔE₀₀ 为 CIEDE2000 色差，数值越小，颜色越接近。背景对比度取当前视图中各色样与背景的最小比值。{categorical ? '色觉模拟最低值取三种色觉缺失视图中的最小色差。组色仅指名义色值，未计入描边、纹理或其他图层。' : '相邻色差 CV 是变异系数，越低越均匀。连续色标还按实际 257 点输出计算相邻色差分布和 8 位量化产生的重复步数。'}</p>
      {kind === 'diverging' && <p>两侧偏差为两臂累计 ΔE₀₀ 之差的绝对值除以较大值。{colors.length % 2 === 0 && (scale.continuous ? '两臂均计入到中性过渡色的色差。' : '仅统计各臂内部的色差，跳过跨越中心的那一步。')}</p>}
      <p>色觉模拟使用 Machado 等人的全强度近似模型。指标用于辅助判断，不设论文图形的统一合格阈值。</p>
    </details>
  </section>;
}
