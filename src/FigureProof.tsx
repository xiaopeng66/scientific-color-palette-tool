import { useContext, useMemo, useState } from 'react';
import { getLuminanceStructure, getPaletteProofs, relativeLuminance, simulateColor, visionModes, type VisionMode } from './accessibility';
import { bars } from './chart-encoding';
import { pairIds, pairIndices, trackedPair, type PairFocus } from './pair-analysis';
import { Figure, FigureData } from './Preview';
import { figureRamp } from './scale';
import type { Recipe } from './studio-model';
import { MiniStrip } from './ui';
import './figure-proof.css';

const structureLabels = {
  increasing: '亮度递增', decreasing: '亮度递减', mixed: '明暗顺序待复核',
  diverging: '两侧向中心变亮', cyclic: '周期色标', unordered: '分类色板',
};

export function FigureProof({ recipe, mode, before, focus }: {
  recipe: Recipe; mode: VisionMode; before?: string[]; focus?: PairFocus;
}) {
  const xy = useContext(FigureData);
  const [simulation, setSimulation] = useState<VisionMode>(mode === 'normal' ? 'grayscale' : mode);
  const r = before ? { ...recipe, colors: before } : recipe;
  const { colors, groups, settings, kind, scale } = r;
  const proofs = useMemo(() => getPaletteProofs(colors, settings.background), [colors, settings.background]);
  const ramp = useMemo(() => figureRamp(r.chartKind, colors, kind, scale), [colors, kind, scale, r.chartKind]);
  const comparison = proofs.find(p => p.mode === simulation)!;
  // Compare the same experimental groups on both sides, even if the nearest pair changes.
  const pinned = pairIndices(groups, focus);
  const pair = kind === 'qualitative' ? pairIds(groups, pinned ?? comparison.closestPair!) : undefined;
  return <div className="figure-proof">
    <div className="proof-bar">
      <div className="proof-meta"><strong>{before ? '调整前配色' : '当前配色'}</strong>
        <span>{xy ? `本机数据 · ${xy.rowCount} 行` : '演示数据'}</span><span>{settings.widthMm} mm</span>
      </div>
      <div className="segmented" role="group" aria-label="校样模拟模式">
        {visionModes.filter(v => v.id !== 'normal').map(v => <button key={v.id} aria-pressed={simulation === v.id}
          title={v.label} onClick={() => setSimulation(v.id)}>{v.shortLabel}</button>)}
      </div>
    </div>
    <div className="proof-sheets">{[proofs[0], comparison].map((view, position) => {
      const strip = ramp ? ramp.map(c => simulateColor(c, view.mode)) : view.colors;
      const measure = pair && trackedPair(view, groups, pair);
      return <figure key={position}>
        <figcaption><span>{position ? 'B' : 'A'}</span><h3>{position ? view.label : '原色'}</h3><MiniStrip colors={strip}/></figcaption>
        <Figure recipe={r} mode={view.mode}/>
        <div className="proof-measure">{measure ? <>
          {measure.indices.map(i => <span key={groups[i].id} title={groups[i].name}><i style={{ background: view.colors[i] }}/><b>{groups[i].name}</b></span>)}
          <strong>ΔE₀₀ {measure.delta.toFixed(2)}</strong>
        </> : <><span>{ramp ? '连续色标' : `${strip.length} 阶`}</span><strong>{structureLabels[getLuminanceStructure(strip.map(relativeLuminance), kind)]}</strong></>}</div>
      </figure>;
    })}</div>
    <p>{pair ? <>{pinned ? '跟踪已聚焦的两组' : '按图 B 的组色选出最接近的两组'}。ΔE₀₀ 越小，组色越相近。
      {(bars(r.chartKind) || r.chartKind === 'multipanel') && '色差不计填充透明度和纹理。'}</>
      : `按${ramp ? '连续色标的采样色' : '图中各组用色'}检查相对亮度 Y。`}校样切换仅在此窗口生效。</p>
  </div>;
}
