import { differenceCiede2000 } from 'culori';
import type { PaletteProof } from './accessibility';
import { assignSamples, bars, seriesStyle, textureStyle } from './chart-encoding';
import type { Recipe } from './studio-model';
import type { Group } from './studio-types';

export type PairFocus = readonly [string, string];
export type PairIndices = readonly [number, number];
export type PairMeasurement = { indices: PairIndices; delta: number };
const difference = differenceCiede2000();

export function pairIds(groups: readonly Group[], [i, j]: PairIndices): PairFocus {
  return [groups[i].id, groups[j].id];
}

export function pairIndices(groups: readonly Group[], focus?: PairFocus): PairIndices | undefined {
  if (!focus) return;
  const [a, b] = focus.map(id => groups.findIndex(group => group.id === id));
  if (a >= 0 && b >= 0 && a !== b) return [a, b];
}

function measure(proof: PaletteProof, indices: PairIndices): PairMeasurement {
  return { indices, delta: difference(proof.colors[indices[0]], proof.colors[indices[1]]) };
}

export function trackedPair(proof: PaletteProof, groups: readonly Group[], focus?: PairFocus): PairMeasurement {
  const indices = pairIndices(groups, focus);
  return indices ? measure(proof, indices) : { indices: proof.closestPair!, delta: proof.minimumDifference };
}

/** Preserve all unordered pairs, including ties. Round only when formatting a cell. */
export function analyzePairs(proof: PaletteProof): PairMeasurement[] {
  const rows: PairMeasurement[] = [];
  for (let i = 0; i < proof.colors.length; i++) {
    for (let j = i + 1; j < proof.colors.length; j++) rows.push(measure(proof, [i, j]));
  }
  return rows.sort((a, b) => a.delta - b.delta);
}

const pointNames = { circle: '圆形', square: '方形', triangle: '三角', diamond: '菱形', inverted: '倒三角', cross: '十字' };
type EncodingPatch = Partial<Pick<Recipe, 'redundantEncoding' | 'settings'>>;
type EncodingAdvice = { labels: string[]; different: boolean; patch?: EncodingPatch; action?: string; reason: string };

/** Evaluate only the channels actually visible in this chart. An enabled switch
 * can be overridden by a fixed marker, a uniform line style or a hidden layer. */
export function describeEncoding(r: Recipe, indices: PairIndices): EncodingAdvice {
  const { settings, chartKind, redundantEncoding } = r;
  const samples = assignSamples(r.groups);
  const filled = bars(chartKind);
  const multi = chartKind === 'multipanel';
  const signatures = indices.map(index => {
    const sample = samples.get(r.groups[index].id) ?? index;
    const style = seriesStyle({ settings, redundant: redundantEncoding }, chartKind, sample);
    const hatch = textureStyle(sample);
    const marker = style.showPoints && !filled ? `${style.hollow ? '空心' : '实心'}${pointNames[style.shape]}` : '';
    const line = style.line ? style.strokeDasharray ?? '实线' : '';
    const texture = (filled || multi) && settings.texture ? `${hatch.angle}° 纹理 · ${hatch.spacing} pt` : '';
    return { marker, line, texture };
  });
  const [a, b] = signatures;
  const labels = signatures.map(s => {
    const dash = s.line && s.line !== '实线' ? `虚线 ${s.line.replaceAll(' ', '/')} pt` : s.line;
    return [s.marker, dash, s.texture].filter(Boolean).join(' · ') || '无纹理';
  });
  const sameCurve = !filled && a.line === b.line && a.marker === b.marker;
  const sameFill = (filled || multi) && a.texture === b.texture;
  const different = !sameCurve && !sameFill;
  if (different) {
    const cue = [a.marker !== b.marker && '点形', a.line !== b.line && '线型', a.texture !== b.texture && '纹理'].filter(Boolean).join('和');
    return { labels, different, reason: `已有不同${cue}，请按论文图宽复核清晰度。` };
  }
  const next = { ...settings };
  const patch: EncodingPatch = { settings: next };
  const actions: string[] = [];
  if (sameCurve) {
    patch.redundantEncoding = true;
    if (a.line) {
      // With automatic markers a line plot can distinguish the two series by
      // shape alone, even when both lines are explicitly set to solid.
      if (a.marker && settings.marker === 'auto') actions.push('点形');
      else {
        next.lineStyle = 'auto';
        actions.push('线型');
      }
    } else {
      next.marker = 'auto';
      actions.push('点形');
    }
  }
  if (sameFill) {
    next.texture = true;
    actions.push('纹理');
  }
  const channel = actions.join('和');
  return { labels, different, patch, action: `区分${channel}`, reason: `${sameCurve && !a.line ? '两组点形相同' : sameCurve ? '两组曲线样式相同' : '两组填充均无纹理'}，可用${channel}辅助辨识。` };
}
