import { useEffect, useMemo, useState } from 'react';
import { getPaletteProofs, rampStatistics, rampStepStatistics, simulateColor, type VisionMode } from './accessibility';
import { figureRamp } from './scale';
import { Figure, VisionSelect } from './Preview';
import { getPaletteColors, recommendPalettes, listPalettes } from './palette-library';
import { groupAlignment, namedAlignment, inputFor, protectedCandidate, updatedRecipe, type Recipe } from './studio-model';
import { optimizeAsync, type OptimizeGoal, type OptimizationResult } from './studio-engine';
import { MiniStrip } from './ui';
import { familyLabels, libraryRecipe, type SavedPalette } from './saved-palettes';
import { LibraryStatus } from './PaletteLibrary';
import { sameSource, type LibraryState } from './use-palette-library';
import type { Studio } from './use-studio';
import { pairIds, pairIndices, trackedPair, type PairFocus, type PairIndices } from './pair-analysis';
import './pair-proof.css';

type Props = { studio: Studio; mode: VisionMode; close: () => void; focus?: PairFocus };
const goals: Record<OptimizeGoal,string> = { paper: '综合论文绘图', distinction: '提高辨识', vision: '色觉适应', print: '黑白打印' };

function useTrace(r: Recipe, view: VisionMode, focus?: PairFocus) {
  return useMemo(() => {
    if (r.kind !== 'qualitative') return undefined;
    const proof = getPaletteProofs(r.colors, r.settings.background, inputFor(r).fillModel).find(p => p.mode === view)!;
    const indices = pairIndices(r.groups, focus) ?? proof.closestPair!;
    const ids = pairIds(r.groups, indices);
    return { ids, before: trackedPair(proof, r.groups, ids).delta };
  }, [r, view, focus]);
}

function Proof({ r, mode, trace, reference }: { r: Recipe; mode: VisionMode; trace: ReturnType<typeof useTrace>; reference?: Recipe }) {
  const fillModel = inputFor(r).fillModel;
  const proofs = useMemo(() => getPaletteProofs(r.colors, r.settings.background, fillModel), [r.colors, r.settings.background, r.chartKind, r.settings.barFill, r.settings.texture]);
  const proof = proofs.find(p => p.mode === mode)!;
  const stats = rampStatistics(r.colors, r.kind, mode, r.scale.continuous);
  const samples = figureRamp(r.chartKind, r.colors, r.kind, r.scale);
  const ramp = samples && rampStepStatistics(samples.map(color => simulateColor(color, mode)), r.kind);
  const name = (indices: PairIndices) => indices.map(i => r.groups[i].name).join(' / ');
  const current = trace && trackedPair(proof, r.groups, trace.ids);
  const delta = current && trace ? current.delta - trace.before : 0;
  const change = Math.abs(delta) < 0.005 ? '基本不变' : delta > 0 ? `增加 ${delta.toFixed(2)}` : `减小 ${(-delta).toFixed(2)}`;
  const count = r.colors.filter((c, i) => c !== reference?.colors[i]).length;
  const contrast = proof.contrast;
  const visionContrast = Math.min(...proofs.slice(2).map(p => p.contrast));
  const sampleLabel = r.kind === 'qualitative' ? '组色' : '控制点';
  return <><MiniStrip colors={proof.colors}/><Figure recipe={r} mode={mode}/>
    {current && proof.closestPair && <div className="duo-proof">
      <div><span>跟踪 ΔE₀₀</span><b>{name(current.indices)}</b><strong>{current.delta.toFixed(2)}</strong></div>
      <div><span>最近 ΔE₀₀</span><b>{name(proof.closestPair)}</b><strong>{proof.minimumDifference.toFixed(2)}</strong></div>
      <div className={`duo-change${delta < -0.005 ? ' weaker' : ''}`}>
        <span>{reference ? `改动 ${count} 组` : `共 ${r.colors.length} 组`}</span><span/><span>{reference ? `跟踪色差${change}` : `${proof.shortLabel} · 对照`}</span>
      </div>
    </div>}
    <dl className="proof-data">
      <dt>原色{sampleLabel}最小 ΔE₀₀</dt><dd>{proofs[0].minimumDifference.toFixed(2)}</dd>
      <dt>三类色觉最低 ΔE₀₀</dt><dd>{Math.min(...proofs.slice(2).map(p => p.minimumDifference)).toFixed(2)}</dd>
      <dt>灰度最小 ΔE₀₀</dt><dd>{proofs[1].minimumDifference.toFixed(2)}</dd>
      <dt>{proof.shortLabel}{sampleLabel}最低背景对比</dt><dd>{contrast.toFixed(2)} : 1</dd>
      <dt>三类色觉最低背景对比</dt><dd>{visionContrast.toFixed(2)} : 1</dd>
      {fillModel && <>
        <dt>{proof.shortLabel}填充主体对比</dt><dd>{(proof.fillContrast ?? 1).toFixed(2)} : 1</dd>
        <dt>三类色觉最低填充对比</dt><dd>{Math.min(...proofs.slice(2).map(p => p.fillContrast ?? 1)).toFixed(2)} : 1</dd>
      </>}
      {!current && reference && <><dt>改动色阶</dt><dd>{count} / {r.colors.length}</dd></>}
      {r.kind !== 'qualitative' && <><dt>{proof.shortLabel}相邻色差 CV · 控制点</dt><dd>{(stats.uniformity*100).toFixed(1)}%</dd></>}
      {ramp && <>
        <dt>{proof.shortLabel}实际色标 ΔE₀₀ 中位数</dt><dd>{ramp.median.toFixed(2)}</dd>
        <dt>实际色标相邻色差 P95</dt><dd>{ramp.p95.toFixed(2)}</dd>
        <dt>实际色标相邻色差 CV</dt><dd>{(ramp.uniformity*100).toFixed(1)}%</dd>
        <dt>实际色标重复步数 / 最长平台</dt><dd>{ramp.repeated} / {ramp.longest}</dd>
      </>}
      {r.kind === 'diverging' && <><dt>{proof.shortLabel}两侧偏差</dt><dd>{(stats.balance*100).toFixed(1)}%</dd></>}
    </dl></>;
}

export function Improve({ studio, close, mode, focus }: Props) {
  const [goal, choose] = useState<OptimizeGoal>('paper');
  const [view, setView] = useState(mode);
  const [result, setResult] = useState<OptimizationResult>();
  const [error, setError] = useState('');
  const r = studio.r;
  const trace = useTrace(r, view, focus);
  useEffect(() => {
    const controller = new AbortController();
    setResult(undefined); setError('');
    optimizeAsync(inputFor(r), goal, controller.signal).then(res => {
      if (!controller.signal.aborted) setResult(res);
    }).catch(() => { if (!controller.signal.aborted) setError('计算未完成，请更换目标或重新打开。'); });
    return () => controller.abort();
  }, [goal, r]);
  return <div className="stack">
    <div className="filters"><select aria-label="改善目标" value={goal} onChange={e => choose(e.target.value as OptimizeGoal)}>{Object.entries(goals).map(([id,name]) => <option value={id} key={id}>{name}</option>)}</select><VisionSelect value={view} change={setView}/></div>
    {trace && <p>优化目标作用于整套配色。跟踪色对为{focus ? '已聚焦的两组' : '当前配色在所选视图下最近的两组'}，调整后的最近色对可能不同。</p>}
    <div className="compare-grid"><article><h3>当前配色</h3><Proof r={r} mode={view} trace={trace}/></article>
      <article><h3>{goals[goal]}</h3>{result ? <Proof r={{ ...r, colors: result.colors }} mode={view} trace={trace} reference={r}/> : <p role="status">{error || '正在比较候选颜色…'}</p>}</article>
    </div>
    <p role="status">{result?.notice || '保留基准色和锁定色，结合图型、色差、背景与原色偏移选择候选。'}</p>
    <div className="actions"><button className="outlined" onClick={close}>取消</button><button disabled={!result?.applied} className="primary" onClick={() => { if (result?.applied) { studio.update({ colors: result.colors }); close(); } }}>应用改善</button></div>
  </div>;
}

type Choice = ReturnType<typeof protectedCandidate> & {
  key: string; name: string; version: number; label: string; paletteId: string; source?: SavedPalette;
  ramp: Recipe['scale']['ramp'];
};

export function Compare({ studio, close, mode, focus, library, discipline, prefer }: Props & { library: LibraryState; discipline: string; prefer?: string }) {
  const [view, setView] = useState(mode);
  const r = studio.r;
  const n = r.colors.length;
  const trace = useTrace(r, view, focus);
  const choices = useMemo<Choice[]>(() => {
    const familyLabel = familyLabels(library.entries);
    const eligible = library.entries.filter(p => p.kind === r.kind && (r.kind === 'qualitative' || p.colors.length === n));
    const history = eligible.map(p => {
      const saved = libraryRecipe(p);
      const aligned = r.kind === 'qualitative' ? namedAlignment(r, saved) : null;
      const colors = aligned ? aligned.map((j, i) => j < 0 ? r.colors[i] : saved.colors[j]) : saved.colors;
      const ambiguous = aligned && saved.groups.some(g => g.nameNeedsConfirmation);
      const matched = aligned ? ` · 同名 ${aligned.filter(i => i >= 0).length}/${n}${ambiguous ? ' · 跳过重名组' : ''}` : '';
      return { key: `saved-${p.id}`, source: p, name: p.name, version: saved.version, label: `${p.name} · v${saved.version}${familyLabel(p)}${matched}`, colors, paletteId: saved.paletteId, ramp: saved.scale.ramp };
    });
    const ordered = new Set([...recommendPalettes(r.kind, discipline, r.chartKind, n), ...listPalettes(r.kind)]);
    const presets = Array.from(ordered).flatMap(p => {
      const colors = getPaletteColors(p.id,n);
      return colors ? [{ key: p.id, name: p.name, version: 1, label: p.name, colors, paletteId: p.id, ramp: 'multi' as const }] : [];
    });
    const original = studio.work.origin;
    const alignment = groupAlignment(r, original);
    const opening = r.kind === 'qualitative' ? alignment.map(i => original.colors[i]) : original.colors;
    const sameGroups = r.kind !== 'qualitative' || (!studio.work.originDetached && alignment.every(i => i >= 0));
    const start = r.kind === original.kind && n === original.colors.length && sameGroups && (r.colors.join() !== opening.join() || r.scale.ramp !== original.scale.ramp)
      ? [{ key: 'start', name: original.name, version: original.version, label: '调整前 · 打开时的配色', paletteId: original.paletteId,
          colors: opening, ramp: original.scale.ramp }]
      : [];
    return [...start, ...history, ...presets].map(p => ({ ...p, ...protectedCandidate(p.colors, r, p.key === 'start' || 'source' in p ? 'exact' : 'preset') }));
  }, [r, n, library.entries, discipline, studio.work.origin, studio.work.originDetached]);
  const [picks, setPicks] = useState<(Choice | undefined)[]>(() => {
    const usable = choices.filter(p => p.colors);
    const different = usable.filter(p => p.colors?.join() !== r.colors.join() || p.ramp !== r.scale.ramp);
    const first = prefer !== undefined ? choices.find(p => p.key === `saved-${prefer}`) : different[0] ?? usable[0] ?? choices[0];
    const second = different.find(p => p.colors?.join() !== first?.colors?.join()) ?? usable.find(p => p.key !== first?.key) ?? usable[0] ?? choices[1];
    return [first, second];
  });
  return <div className="stack"><div className="filters"><p>{r.kind === 'qualitative' ? '内置色板按色序试用，已保存方案按唯一同名组匹配。锁定组与未匹配组保留原色。' : `同类型、同范围、同版式的 ${n} 色方案。锁定色保持不变。`}</p><VisionSelect value={view} change={setView}/></div>
    {r.kind === 'qualitative' && r.groups.some(g => g.nameNeedsConfirmation) && <p>已跳过导入时的重名组。可在实验组设置中确认名称。</p>}
    <LibraryStatus {...library}/>
    <div className="compare-grid">{['A','B','C'].map((letter,i) => {
      const selected = picks[i-1];
      const latest = choices.find(p => p.key === selected?.key);
      const pick = selected?.source && (library.stale || !sameSource(selected.source, latest?.source)) ? undefined : latest;
      const candidate = !i ? r : pick?.colors ? updatedRecipe(r, { name: pick.name, version: pick.version, paletteId: pick.paletteId,
        colors: pick.colors, linkRule: 'preserve', scale: { ...r.scale, ramp: pick.ramp } }) : undefined;
      return <article key={letter}><div className="row"><b>{letter}</b>{i ? <select aria-label={`方案 ${letter}`} value={pick?.key ?? ''} onChange={e => {
        const next = choices.find(p => p.key === e.target.value);
        setPicks(picks.map((v,j) => j === i-1 ? next : v));
      }}>
        {!pick && <option disabled value="">请重新选择方案</option>}
        {choices.map(p => <option key={p.key} value={p.key} disabled={!p.colors || !!p.source && library.stale}>{p.label}{!p.colors && ` · ${p.notice}`}</option>)}
      </select> : <strong>当前配色</strong>}</div>
        {!!i && !pick && <p role="alert">{library.stale ? '请刷新配色库后核对来源。' : '来源方案已更改或移除，请重新选择。'}</p>}
        {pick?.notice && <p role={candidate ? 'status' : 'alert'}>{pick.notice}</p>}
        {candidate && <Proof r={candidate} mode={view} trace={trace} reference={i ? r : undefined}/>}
        <button className={i ? 'outlined' : 'primary'} disabled={!candidate || !!i && candidate.scale.ramp === r.scale.ramp && candidate.colors.every((c,j) => c === r.colors[j])} onClick={() => {
          if (!candidate || (pick?.source && !library.canUseSource())) return;
          if (i) studio.update(candidate);
          close();
        }}>{i ? `采用方案 ${letter}` : '保留当前配色'}</button>
      </article>;
    })}</div>
  </div>;
}
