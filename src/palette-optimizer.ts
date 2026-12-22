import { converter, differenceCiede2000 } from 'culori';
import { compositeSrgb, contrastRatio, getLuminanceStructure, rampStatistics, relativeLuminance, simulateColor, visionModes } from './accessibility';
import { defaultChartSettings } from './chart-settings';
import { asHex, perceptual } from './palette-linking';
import { groupRoles, roleLeader } from './palette-roles';
import type { EditResult, EngineInput } from './studio-engine';
import { studioMetrics, type StudioMetrics } from './studio-metrics';

export type OptimizeGoal = 'distinction' | 'vision' | 'print' | 'paper';
export type OptimizationResult = EditResult & { before: StudioMetrics; after: StudioMetrics };
type Numbers = Omit<StudioMetrics, 'warnings'>;

const difference = differenceCiede2000();
const lab = converter('oklab');
const lch = converter('oklch');
const weights = {
  distinction: [0.72, 0.13, 0.07, 0.08],
  vision: [0.13, 0.72, 0.07, 0.08],
  print: [0.10, 0.10, 0.72, 0.08],
  paper: [0.30, 0.33, 0.15, 0.22],
};

/** Each value approaches saturation smoothly instead of imposing a pass/fail.
 * The normalizing scales and chart-specific priorities are documented in docs. */
function utility(m: Numbers, input: EngineInput, goal: OptimizeGoal) {
  const norm = (v: number, scale: number) => v / (v + scale);
  const [color, cvd, gray, contrast] = weights[goal];
  const fill = ['bar', 'errorbar', 'boxplot', 'violin'].includes(input.chartKind ?? '');
  const field = ['heatmap', 'correlation', 'contour', 'temperature', 'stress', 'displacement'].includes(input.chartKind ?? '');
  const line = !fill && (!field || input.chartKind === 'contour') && !['scatter', 'prediction', 'residual'].includes(input.chartKind ?? '');
  const width = input.lineWidth;
  // Thin strokes cover less of a rasterized pixel. Increase the relative weight
  // of background contrast, but keep the reported colour measurements exact.
  const thin = line && width && width > 0 ? Math.max(1, Math.min(2, Math.sqrt(defaultChartSettings.lineWidth / width))) : 1;
  const contrastMetric = goal === 'vision'
    ? Math.min(m.contrast, m.visionContrast, m.fillContrast ?? Infinity, m.visionFillContrast ?? Infinity)
    : Math.min(m.contrast, m.fillContrast ?? Infinity);
  const w = contrast * (field ? 0.15 : fill ? 0.65 : 1.2) * thin;
  const structure = input.kind === 'qualitative' ? 0 : goal === 'paper' ? 0.26 : 0.09;
  return (1 - structure) * (color * norm(m.normal, 15) + cvd * norm(m.vision, 10) + gray * norm(m.gray, 8)
    + w * norm(contrastMetric - 1, 2)) / (color + cvd + gray + w)
    + structure / (1 + m.uniformity + m.balance);
}

/** Per-search cache. Two neighbouring candidates usually differ at one index. */
function createEvaluator(input: EngineInput, goal: OptimizeGoal) {
  const { kind, colors, background = '#FFFFFF', fillModel } = input;
  const original = colors.map(perceptual);
  const relation = input.relation ?? 'equal';
  const leader = roleLeader(input.groups, relation, input.anchorIndex);
  const fallback = groupRoles(relation, colors.length, input.anchorIndex);
  const role = (i: number) => input.groups?.[i]?.role || fallback[i];
  const orderedPairs = original.flatMap((_, i) => original.flatMap((__, j) => {
    if (i <= j) return [];
    if (relation === 'layered' || (relation === 'paired' && role(i).slice(0, -1) === role(j).slice(0, -1))) return [[i, j]];
    return [];
  }));
  const order = getLuminanceStructure(colors.map(relativeLuminance), kind);
  const backgrounds = visionModes.map(mode => simulateColor(background, mode.id));
  const pairFloors = colors.map((color, index) => colors.slice(0, index).map(previous => 0.8 * Math.min(difference(color, previous), 7)));
  const samples = new Map<string, { views: string[]; y: number; contrasts: number[]; fillContrasts?: number[] }>();
  const pairs = new Map<string, number[]>();
  const sample = (color: string) => {
    let s = samples.get(color);
    if (!s) {
      const views = visionModes.map(mode => simulateColor(color, mode.id));
      s = {
        views,
        y: relativeLuminance(color),
        contrasts: views.map((visible, index) => contrastRatio(visible, backgrounds[index])),
        ...(fillModel && {
          fillContrasts: views.map((visible, index) => contrastRatio(
            compositeSrgb(visible, backgrounds[index], fillModel.opacity), backgrounds[index],
          )),
        }),
      };
      samples.set(color, s);
    }
    return s;
  };
  return (proposal: string[]) => {
    const points = proposal.map(sample);
    if (kind === 'sequential' || kind === 'diverging') {
      const direction = getLuminanceStructure(points.map(p => p.y), kind);
      if (direction === 'mixed' || (order !== 'mixed' && direction !== order)) return null;
    }
    for (const [i, j] of orderedPairs) {
      const originalGap = sample(colors[i]).y - sample(colors[j]).y;
      if ((points[i].y - points[j].y) * Math.sign(originalGap) < Math.abs(originalGap) * 0.5) return null;
    }
    if (relation === 'focus' || relation === 'primary') {
      const c = perceptual(proposal[leader]).c;
      for (let i = 0; i < proposal.length; i++) {
        if (i === leader || proposal[i] === colors[i]) continue;
        const gap = original[leader].c - original[i].c;
        // If an existing supporting colour is more vivid than the primary one,
        // do not widen that gap. Otherwise preserve at least half the emphasis.
        if (c - perceptual(proposal[i]).c < Math.min(gap, gap / 2)) return null;
      }
    }
    const minima = visionModes.map(() => Infinity);
    let movement = 0;
    let hueDeviation = 0;
    const contrastMinima = visionModes.map(() => Infinity);
    const fillContrastMinima = fillModel ? visionModes.map(() => Infinity) : undefined;
    for (let i = 0; i < proposal.length; i++) {
      const p = points[i];
      const color = proposal[i];
      for (let view = 0; view < contrastMinima.length; view++) {
        contrastMinima[view] = Math.min(contrastMinima[view], p.contrasts[view]);
        if (fillContrastMinima && p.fillContrasts) fillContrastMinima[view] = Math.min(fillContrastMinima[view], p.fillContrasts[view]);
      }
      if (colors[i] !== color) {
        movement += difference(color, colors[i]);
        const v = perceptual(color);
        const dev = Math.abs(((v.h! - original[i].h! + 540) % 360) - 180);
        if (strictHue(input)) {
          // Hue is ill-defined at the neutral axis. Preserve a neutral source,
          // and do not lose a chromatic series by collapsing it onto that axis.
          if (original[i].c < 0.006 ? v.c >= 0.006 : v.c < Math.min(0.012, original[i].c / 2)) return null;
          if (Math.min(v.c, original[i].c) > 0.03 && dev > 3) return null;
        }
        hueDeviation += dev * Math.min(v.c, original[i].c, 0.12) / 0.12;
      }
      for (let j = 0; j < i; j++) {
        const key = color + proposal[j];
        let distances = pairs.get(key);
        if (!distances) {
          distances = p.views.map((hex, k) => difference(hex, points[j].views[k]));
          pairs.set(key, distances);
        }
        if (distances[0] < pairFloors[i][j]) return null;
        for (let k = 0; k < distances.length; k++) minima[k] = Math.min(minima[k], distances[k]);
      }
    }
    const m = {
      normal: minima[0], gray: minima[1], vision: Math.min(...minima.slice(2)),
      contrast: contrastMinima[0], visionContrast: Math.min(...contrastMinima.slice(2)),
      ...(fillContrastMinima && {
        fillContrast: fillContrastMinima[0],
        visionFillContrast: Math.min(...fillContrastMinima.slice(2)),
      }),
      ...rampStatistics(proposal, kind, 'normal', input.continuous),
    };
    const deviation = input.rule === 'distinct' ? 0.00016 : 0.0009;
    const penalty = (0.0025 * movement + deviation * hueDeviation) / colors.length;
    return { score: utility(m, input, goal) - penalty, m };
  };
}

function strictHue({ kind, rule = 'preserve', relation = 'equal', ramp }: EngineInput) {
  return !['preserve', 'distinct'].includes(rule) || ['paired', 'layered', 'control'].includes(relation) || (kind === 'sequential' && ramp !== 'multi');
}

function variants(input: EngineInput, current: string, index: number, step: number) {
  const { kind, colors, rule = 'preserve' } = input;
  const base = perceptual(current);
  const original = perceptual(colors[index]);
  const center = kind === 'diverging' && index === (colors.length - 1) / 2;
  const fixedHue = strictHue(input);
  const angle = fixedHue ? 0 : rule === 'distinct' ? 40 : 9;
  const choices = new Set<string>();
  const add = (dl: number, dc: number, dh: number) => {
    const l = base.l + dl * step;
    const c = center ? 0 : Math.max(0, base.c + dc * step);
    if (l < 0.08 || l > 0.99 || Math.abs(l - original.l) > 0.24) return;
    const h = fixedHue ? original.h : base.h! + dh * step;
    if (kind === 'diverging' && !center && Math.abs(index - (colors.length - 1) / 2) < 1 && c > Math.max(0.04, original.c)) return;
    choices.add(asHex({ ...base, h, l, c }));
  };
  for (const sign of [1, -1]) {
    for (const dl of [0.035, 0.085, 0.145]) add(sign * dl, 0, 0);
    if (center) continue;
    add(0, sign * 0.035, 0);
    add(sign * 0.065, -sign * 0.035, 0);
    if (angle) {
      add(0, 0, sign * angle);
      add(-0.055, 0.02, sign * angle);
      add(0.055, 0, sign * angle);
    }
  }
  return choices;
}

/** Move on the OKLab chord from the current colour toward the unrestricted
 * proposal. The anchor and locks never undergo a colour-space round trip. */
function retain(source: string, candidate: string, fraction: number) {
  if (source === candidate || fraction >= 1) return source;
  const a = lab(source)!;
  const b = lab(candidate)!;
  const mix = (start: number, end: number) => start + (end - start) * (1 - fraction);
  return asHex(lch({ mode: 'oklab', l: mix(a.l, b.l), a: mix(a.a, b.a), b: mix(a.b, b.b) })!);
}

function primary(m: Numbers, input: EngineInput, goal: OptimizeGoal) {
  if (goal === 'print') return m.gray;
  if (goal === 'vision') return m.vision;
  if (goal === 'distinction') return m.normal;
  return utility(m, input, goal);
}

/** Deterministic block and coordinate search. No asynchronous step has a reference
 * to live application state. The caller previews the candidate before applying it. */
export async function optimizePalette(input: EngineInput, goal: OptimizeGoal, signal?: AbortSignal): Promise<OptimizationResult> {
  const { colors, kind, anchorIndex, locks, background } = input;
  const before = studioMetrics(colors, kind, background, input.fillModel, input.continuous);
  const unchanged = (notice: string): OptimizationResult => ({ colors: [...colors], notice, applied: false, before, after: before });
  const retention = Number.isFinite(input.retention) ? Math.max(0, Math.min(1, input.retention! / 100)) : 0;
  if (retention === 1) return unchanged('原色保留为 100%，已保留全部现色。如需生成建议，请降低原色保留比例。');
  const relation = input.relation ?? 'equal';
  const leader = roleLeader(input.groups, relation, anchorIndex);
  const free = colors.flatMap((_, i) => locks[i] || i === anchorIndex || i === leader ? [] : [i]);
  if (!free.length) return unchanged('基准色、实验主组和锁定色已占满全部位置。可解锁其他组，或用点形、线型区分。');
  const evaluate = createEvaluator(input, goal);
  let best = [...colors];
  let score = utility(before, input, goal);
  const threshold = primary(before, input, goal);
  const contrastFloor = Math.min(before.contrast, 3);
  const visionContrastFloor = Math.min(before.visionContrast, 3);
  const fillContrastFloor = before.fillContrast === undefined ? undefined : Math.min(before.fillContrast, 3);
  const visionFillContrastFloor = before.visionFillContrast === undefined ? undefined : Math.min(before.visionFillContrast, 3);
  const consider = (proposal: string[]) => {
    const result = evaluate(proposal);
    if (!result || result.score <= score + 0.00001 || primary(result.m, input, goal) < threshold) return;
    // Avoid destroying a previously visible pair in pursuit of monochrome contrast.
    if (result.m.normal < Math.min(before.normal, 7) * 0.8) return;
    if (kind === 'qualitative' && result.m.contrast < contrastFloor - 0.001) return;
    if (goal === 'vision' && kind === 'qualitative' && result.m.visionContrast < visionContrastFloor - 0.001) return;
    if (fillContrastFloor !== undefined && result.m.fillContrast! < fillContrastFloor - 0.001) return;
    if (goal === 'vision' && visionFillContrastFloor !== undefined && result.m.visionFillContrast! < visionFillContrastFloor - 0.001) return;
    if (kind === 'diverging' && result.m.balance > Math.max(before.balance, 0.15)) return;
    best = proposal;
    score = result.score;
  };
  if (kind === 'qualitative') {
    // A simultaneous move breaks ties when several groups share the same colour.
    const sorted = [...colors.keys()].sort((a, b) => relativeLuminance(colors[a]) - relativeLuminance(colors[b]));
    for (const amount of [0.3, 0.65, 1]) {
      const proposal = [...colors];
      for (const i of free) {
        const base = perceptual(colors[i]);
        const target = 0.25 + 0.6 * sorted.indexOf(i) / (colors.length - 1);
        proposal[i] = asHex({ ...base, l: base.l + amount * (target - base.l) });
      }
      consider(proposal);
    }
  }
  for (const step of [1, 0.5, 0.25]) {
    for (const i of free) {
      if (signal?.aborted) throw new DOMException('已取消配色检验。', 'AbortError');
      const current = best;
      for (const color of variants(input, current[i], i, step)) {
        if (color === current[i]) continue;
        const proposal = [...current];
        proposal[i] = color;
        consider(proposal);
      }
      if (typeof document !== 'undefined') await new Promise(resolve => setTimeout(resolve, 0));
    }
  }
  if (retention > 0) {
    const partial = best.map((candidate, i) => retain(colors[i], candidate, retention));
    // Always evaluate the actual quantized, partially retained colours. The
    // original optimum's contrast or arm balance need not survive interpolation.
    score = utility(before, input, goal);
    best = [...colors];
    consider(partial);
  }
  const after = studioMetrics(best, kind, background, input.fillModel, input.continuous);
  if (primary(after, input, goal) - threshold < (goal === 'paper' ? 0.001 : 0.05)) {
    return unchanged(retention > 0 ? '在当前原色保留比例和搭配约束下未找到明显改善。可降低保留比例，或使用不同线型。' : '在当前锁定、基准和搭配约束下未找到明显改善。可尝试不同线型、标记或数值标签。');
  }
  return { colors: best, applied: true, before, after, notice: '已保留基准和锁定色，请对照图表与各项指标后应用。' };
}
